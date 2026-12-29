import { componentEmbed, componentNew } from '@bytecodealliance/jco-transpile/wasm-tools'
import { transpileBytes } from '@bytecodealliance/jco-transpile'
import { resolve, toNamespacedPath } from 'node:path'
import { ApheresisError } from './errors.js'
import { linkTable } from './link.js'
import { encodeModule, parseModule } from './wasm.js'
import { VERSION } from './version.js'

const show = (t) => (t ? `(${t.params.join(', ')}) -> (${t.results.join(', ')})` : 'not a function')
const same = (a, b) => show(a) === show(b)

/**
 * Rename Blood's C symbols to the names the component encoder looks for, and
 * refuse modules that don't match the world.
 */
export function relink(bytes, world) {
  const module = parseModule(bytes)
  const table = linkTable(world)
  const problems = []

  for (const imp of module.imports) {
    const at = `${imp.module}.${imp.name}`
    if (imp.module === 'wasi_snapshot_preview1') {
      problems.push(`it imports ${at}; build with --target wasm32-unknown-unknown, not wasm32-wasip1 or wasm32-wasip2`)
      continue
    }
    const want = imp.module === 'env' && imp.kind === 'func' ? table.imports.get(imp.name) : null
    if (!want) {
      problems.push(`it imports ${at}, which world \`${world.name}\` doesn't provide`)
      continue
    }
    if (!same(want, imp.type)) problems.push(`its import ${imp.name} is ${show(imp.type)}, the world needs ${show(want)}`)
    imp.module = want.module
    imp.name = want.name
  }

  const byName = new Map(module.exports.map((e) => [e.name, e]))
  for (const [symbol, want] of table.exports) {
    const exp = byName.get(symbol)
    if (!exp) problems.push(`it doesn't export ${symbol} (for \`${want.name}\`)`)
    else if (!same(want, exp.type)) problems.push(`its export ${symbol} is ${show(exp.type)}, the world needs ${show(want)}`)
    else exp.name = want.name
  }
  for (const exp of module.exports) {
    if (/^wit_(export|post)__/.test(exp.name) && !table.exports.has(exp.name)) problems.push(`it exports ${exp.name}, which world \`${world.name}\` doesn't have`)
  }
  for (const name of ['memory', 'cabi_realloc']) if (!byName.has(name)) problems.push(`it doesn't export ${name}`)

  if (problems.length) {
    throw new ApheresisError(
      `the module doesn't fit world ${world.id}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n` +
        'If the .wit changed, run `apheresis bindgen` again and rebuild.',
    )
  }
  // lld leaves constructors for the embedder to run; the encoder runs `_initialize`.
  const ctors = byName.get('__wasm_call_ctors')
  if (ctors && !byName.has('_initialize')) ctors.name = '_initialize'
  return encodeModule(module)
}

/** The path under which jco's tools find a host file. On Windows they only see `//?/C:/..` and `//?/UNC/server/..`. */
export const toolPath = (path) => (process.platform === 'win32' ? toNamespacedPath(path).replaceAll('\\', '/') : resolve(path))

/** Core module + world -> component bytes. `witPath` is the file or folder `world` came from. */
export async function componentize(bytes, { world, witPath }) {
  const core = relink(bytes, world)
  try {
    const embedded = await componentEmbed({
      binary: core,
      witPath: toolPath(witPath),
      world: world.name,
      stringEncoding: 'utf8',
      metadata: [['processed-by', [['apheresis', VERSION]]]],
    })
    return await componentNew(embedded)
  } catch (e) {
    throw new ApheresisError(`wasm-tools refused the component: ${e.payload ?? e.message}`)
  }
}

/** Component bytes -> `{ 'name.js': bytes, 'name.d.ts': bytes, .. }`. */
export async function toJs(component, { name, map = {}, instantiation } = {}) {
  const { files } = await transpileBytes(component, { name, map, instantiation, wasiShim: true, emitTypescriptDeclarations: true })
  return files
}
