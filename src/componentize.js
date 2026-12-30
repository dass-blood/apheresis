import { componentEmbed, componentNew } from '@bytecodealliance/jco-transpile/wasm-tools'
import { transpileBytes } from '@bytecodealliance/jco-transpile'
import { resolve, toNamespacedPath } from 'node:path'
import { ApheresisError } from './errors.js'
import { linkTable } from './link.js'
import { encodeModule, parseModule } from './wasm.js'
import { VERSION } from './version.js'

const show = (t) => (t ? `(${t.params.join(', ')}) -> (${t.results.join(', ')})` : 'not a function')
const same = (a, b) => show(a) === show(b)

// What the encoder expects next to the world's own exports.
const REALLOC = { params: ['i32', 'i32', 'i32', 'i32'], results: ['i32'] }
const START = { params: [], results: [] }

/**
 * Rename Blood's C symbols to the names the component encoder looks for, and
 * refuse modules that don't match the world.
 */
export function relink(bytes, world) {
  const module = parseModule(bytes)
  const table = linkTable(world)
  const problems = []

  // The encoder merges these into the world, so whatever they declare would end
  // up in the component without having been checked here.
  const typed = module.customs.find((name) => name.startsWith('component-type'))
  if (typed !== undefined) throw new ApheresisError(`the module already has a \`${typed}\` section; pass the core module as Blood linked it, without component metadata`)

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

  const byName = new Map()
  for (const exp of module.exports) {
    if (byName.has(exp.name)) problems.push(`it exports ${exp.name} twice`)
    byName.set(exp.name, exp)
  }
  const rename = (exp, name) => {
    if (byName.has(name)) problems.push(`it already exports ${name}, the name ${exp.name} has to get`)
    else exp.name = name
  }
  for (const [symbol, want] of table.exports) {
    const exp = byName.get(symbol)
    if (!exp) problems.push(`it doesn't export ${symbol} (for \`${want.name}\`)`)
    else if (!same(want, exp.type)) problems.push(`its export ${symbol} is ${show(exp.type)}, the world needs ${show(want)}`)
    else rename(exp, want.name)
  }
  for (const exp of module.exports) {
    if (/^wit_(export|post)__/.test(exp.name) && !table.exports.has(exp.name)) problems.push(`it exports ${exp.name}, which world \`${world.name}\` doesn't have`)
  }
  const memory = byName.get('memory')
  if (!memory) problems.push("it doesn't export memory")
  else if (memory.kind !== 'memory') problems.push(`its export memory is a ${memory.kind}, not a memory`)
  const helper = (name, want) => {
    const exp = byName.get(name)
    if (exp && !same(want, exp.type)) problems.push(`its export ${name} is ${show(exp.type)}, it has to be ${show(want)}`)
    return exp
  }
  if (!helper('cabi_realloc', REALLOC)) problems.push("it doesn't export cabi_realloc")
  // lld leaves constructors for the embedder to run; the encoder runs `_initialize`.
  const ctors = helper('__wasm_call_ctors', START)
  if (!helper('_initialize', START) && ctors) rename(ctors, '_initialize')

  if (problems.length) {
    throw new ApheresisError(
      `the module doesn't fit world ${world.id}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n` +
        'If the .wit changed, run `apheresis bindgen` again and rebuild.',
    )
  }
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
