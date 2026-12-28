import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ApheresisError } from './errors.js'
import { VERSION } from './version.js'
import { generate } from './codegen.js'
import { loadWit } from './wit/resolve.js'

const USAGE = `apheresis ${VERSION}: WIT bindings and components for Blood

  apheresis bindgen WIT -o OUT.blood [--world NAME] [--namespace NS] [--guest NS]
      Write Blood bindings for a world. WIT is a .wit file or a wit/ folder.
      --namespace  where generated code goes (default: bindings)
      --guest      where your layers live (default: guest)

  apheresis componentize CORE.wasm --wit WIT -o OUT.wasm [--world NAME] [JS OPTIONS]
      Turn a wasm32 module built by Blood into a component.

  apheresis build [PACKAGE_DIR] --wit WIT -o OUT.wasm [--world NAME] [--dev] [JS OPTIONS]
      Run \`blood build\` for wasm32-unknown-unknown, then componentize.

JS options:
  --js DIR                 also write an ES module, .d.ts files and core wasm to DIR
  --name NAME              base name of the JS files (default: the world's name)
  --map SPEC=TARGET        import SPEC from TARGET in the JS (repeatable)
  --instantiation MODE     export instantiate(), with MODE async or sync
`

const JS_OPTIONS = {
  js: { type: 'string' },
  name: { type: 'string' },
  map: { type: 'string', multiple: true },
  instantiation: { type: 'string' },
}
const COMMON = {
  wit: { type: 'string' },
  world: { type: 'string' },
  output: { type: 'string', short: 'o' },
}

export async function main(argv) {
  const [command, ...rest] = argv
  if (!command || command === 'help' || command === '--help' || command === '-h') return void process.stdout.write(USAGE)
  if (command === '--version' || command === '-V') return void console.log(VERSION)
  const run = { bindgen, componentize: componentizeCommand, build }[command]
  if (!run) throw new ApheresisError(`unknown command \`${command}\`; see \`apheresis help\``)
  if (rest.includes('--help') || rest.includes('-h')) return void process.stdout.write(USAGE)
  await run(rest)
}

function parse(args, options, positionals) {
  let parsed
  try {
    parsed = parseArgs({ args, options, allowPositionals: true })
  } catch (e) {
    throw new ApheresisError(e.message)
  }
  const [min, max] = positionals
  if (parsed.positionals.length < min || parsed.positionals.length > max) throw new ApheresisError('wrong number of arguments; see `apheresis help`')
  return parsed
}

const need = (value, flag) => {
  if (!value) throw new ApheresisError(`missing ${flag}`)
  return value
}

function write(path, data) {
  mkdirSync(dirname(resolve(path)), { recursive: true })
  writeFileSync(path, data)
}

const NAMESPACE = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)*$/

function bindgen(args) {
  const { values, positionals } = parse(args, { ...COMMON, namespace: { type: 'string' }, guest: { type: 'string' } }, [1, 1])
  const out = need(values.output, '-o OUT.blood')
  for (const flag of ['namespace', 'guest']) {
    if (values[flag] && !NAMESPACE.test(values[flag])) throw new ApheresisError(`--${flag}: \`${values[flag]}\` is not a Blood namespace`)
  }
  const world = loadWit(positionals[0]).world(values.world)
  const { code, warnings, layers } = generate(world, {
    namespace: values.namespace,
    guest: values.guest,
    banner: `Blood bindings for ${world.id}, from ${basename(resolve(positionals[0]))}.\nOutput of \`apheresis bindgen\` ${VERSION}: edit the .wit and run it again instead.`,
  })
  write(out, code)
  for (const w of warnings) console.error(`warning: ${w}`)
  console.error(`wrote ${out}`)
  for (const { name, service } of layers) console.error(`  implement: pub layer ${name}: ${service}`)
}

async function componentizeCommand(args) {
  const { values, positionals } = parse(args, { ...COMMON, ...JS_OPTIONS }, [1, 1])
  await finish(readFileSync(positionals[0]), values)
}

async function build(args) {
  const { values, positionals } = parse(args, { ...COMMON, ...JS_OPTIONS, dev: { type: 'boolean' } }, [0, 1])
  need(values.wit, '--wit WIT')
  need(values.output, '-o OUT.wasm')
  const dir = positionals[0] ?? '.'
  const manifest = readFileSync(join(dir, 'package.blood'), 'utf8')
  const name = /\bname:\s*"([^"]+)"/.exec(manifest)?.[1]
  if (!name) throw new ApheresisError(`${join(dir, 'package.blood')} has no name`)
  const tmp = mkdtempSync(join(tmpdir(), 'apheresis-'))
  try {
    const core = join(tmp, 'core.wasm')
    const flags = ['build', name, '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '-o', core, ...(values.dev ? ['--dev'] : [])]
    const { status, error } = spawnSync('blood', flags, {
      cwd: dir,
      stdio: ['ignore', 2, 2],
      env: {
        ...process.env,
        BLOOD_WASM_LD: fileURLToPath(new URL('../bin/wasm-ld.js', import.meta.url)),
        APHERESIS_WASM_LD: process.env.BLOOD_WASM_LD ?? 'wasm-ld',
      },
    })
    if (error) throw new ApheresisError(error.code === 'ENOENT' ? '`blood` is not on PATH' : error.message)
    if (status !== 0) throw new ApheresisError('`blood build` failed')
    await finish(readFileSync(core), values)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

async function finish(core, values) {
  const witPath = need(values.wit, '--wit WIT')
  const out = need(values.output, '-o OUT.wasm')
  if (values.instantiation && !['async', 'sync'].includes(values.instantiation)) throw new ApheresisError('--instantiation takes `async` or `sync`')
  const map = Object.fromEntries((values.map ?? []).map((m) => {
    const at = m.indexOf('=')
    if (at < 1) throw new ApheresisError(`--map expects SPEC=TARGET, got \`${m}\``)
    return [m.slice(0, at), m.slice(at + 1)]
  }))
  const world = loadWit(witPath).world(values.world)
  // wasm-tools takes a while to compile, so bindgen never loads it.
  const { componentize, toJs } = await import('./componentize.js')
  const component = await componentize(core, { world, witPath })
  write(out, component)
  console.error(`wrote ${out} (${component.length} bytes)`)
  if (values.js) {
    const files = await toJs(component, { name: values.name ?? world.name, map, instantiation: values.instantiation })
    for (const [name, data] of Object.entries(files)) write(join(values.js, name), data)
    console.error(`wrote ${Object.keys(files).length} files to ${values.js}`)
  }
}
