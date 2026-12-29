// Installs apheresis the way a user would and tries it out, without Blood.
//
//   npm run smoke                            pack and install the npm package
//   npm run smoke -- --pack-destination dist  keep the tested npm tarball
//   npm run smoke -- dist/apheresis-*.tar.gz   unpack a release archive
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parse } from '@bytecodealliance/jco-transpile/wasm-tools'
import { ROOT, npm, tar } from './tools.js'
import { VERSION } from '../src/version.js'

const WIT = 'package a:b; world w { export add: func(a: u32, b: u32) -> u32; }'
const CORE = `(module
  (memory (export "memory") 1)
  (func (export "wit_export__add") (param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1)))
  (func (export "cabi_realloc") (param i32 i32 i32 i32) (result i32) (i32.const 0)))`

const windows = process.platform === 'win32'
const keepPackage = process.argv[2] === '--pack-destination'
const archive = !keepPackage && process.argv[2] && resolve(process.argv[2])
// A space in the path catches missing quotes.
const tmp = mkdtempSync(join(tmpdir(), 'apheresis smoke-'))
const env = { ...process.env }
let command

function run(...args) {
  const options = { cwd: tmp, env, encoding: 'utf8' }
  const { status, stdout, stderr, error } = windows
    ? spawnSync(`"${command}.cmd" ${args.join(' ')}`, { ...options, shell: true })
    : spawnSync(command, args, options)
  assert.equal(status, 0, `apheresis ${args.join(' ')}: ${error?.message ?? stderr}`)
  return stdout
}

try {
  if (archive) {
    tar(['-xf', archive], tmp)
    command = join(tmp, basename(archive).replace(/\.(tar\.gz|zip)$/, ''), 'bin/apheresis')
    // It has to work on a machine without Node.js.
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]
    env.PATH = windows ? join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin'
  } else {
    const app = join(tmp, 'app')
    mkdirSync(app)
    writeFileSync(join(app, 'package.json'), '{"private":true}')
    const dest = keepPackage ? resolve(process.argv[3]) : tmp
    mkdirSync(dest, { recursive: true })
    const [{ name, version, filename, files }] = JSON.parse(npm(['pack', '--json', '--pack-destination', dest], ROOT))
    assert.equal(name, '@dass-blood/apheresis')
    assert.equal(version, VERSION)
    const extra = files.map((f) => f.path).filter((f) => !/^(bin|src)\/|^(package\.json|README\.md|LICENSE)$/.test(f))
    assert.deepEqual(extra, [], 'files that should not be published')
    npm(['install', '--no-audit', '--no-fund', join(dest, filename)], app)
    const probe = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import { VERSION } from '@dass-blood/apheresis'; console.log(VERSION)"], { cwd: app, encoding: 'utf8' })
    assert.equal(probe.status, 0, probe.stderr)
    assert.equal(probe.stdout.trim(), VERSION)
    command = join(app, 'node_modules/.bin/apheresis')
  }

  assert.equal(run('--version').trim(), VERSION)
  assert.match(run('--help'), /apheresis bindgen WIT/)

  writeFileSync(join(tmp, 'w.wit'), WIT)
  writeFileSync(join(tmp, 'core.wasm'), await parse(CORE))
  run('bindgen', 'w.wit', '-o', 'bindings.blood')
  assert.match(readFileSync(join(tmp, 'bindings.blood'), 'utf8'), /fn add\(a: u32, b: u32\) -> u32/)
  run('componentize', 'core.wasm', '--wit', 'w.wit', '-o', 'w.wasm', '--js', 'js')
  for (const file of ['w.wasm', 'js/w.js', 'js/w.d.ts']) assert.ok(existsSync(join(tmp, file)), file)
  console.log(`ok: ${archive ? basename(archive) : 'npm package'}, apheresis ${VERSION}`)
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
