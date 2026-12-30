import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { delimiter, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { componentEmbed, parse } from '@bytecodealliance/jco-transpile/wasm-tools'
import { outputPaths, packageName } from '../src/cli.js'
import { toolPath } from '../src/componentize.js'
import { compileWrapper, linkerEnv } from '../src/linker.js'
import { ROOT, apheresis, apheresisOk, exec, ok, tempDir } from './helpers.js'

const WIT = 'package a:b; world w { import tick: func(n: u32); export add: func(a: u32, b: u32) -> u32; }'
const GOOD = `(module
  (import "env" "wit_import__tick" (func (param i32)))
  (memory (export "memory") 1)
  (func (export "wit_export__add") (param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1)))
  (func (export "cabi_realloc") (param i32 i32 i32 i32) (result i32) (i32.const 0)))`

async function setup(t, wat = GOOD) {
  const dir = await tempDir(t)
  await writeFile(join(dir, 'w.wit'), WIT)
  await writeFile(join(dir, 'core.wasm'), await parse(wat))
  return dir
}
const pack = (dir, input = 'core.wasm') => apheresis(['componentize', input, '--wit', 'w.wit', '-o', 'out.wasm'], dir)

test('componentize writes a component', async (t) => {
  const dir = await setup(t)
  const { code, output } = await pack(dir)
  assert.equal(code, 0, output)
  assert.equal((await readFile(join(dir, 'out.wasm')))[4], 0x0d)
  const again = await pack(dir, 'out.wasm')
  assert.equal(again.code, 1)
  assert.match(again.output, /error: the input is already a component/)
})

test('constructors run before the first call', async (t) => {
  const dir = await setup(t, GOOD.replace('(memory', '(global $g (mut i32) (i32.const 0)) (memory')
    .replace('(i32.add (local.get 0) (local.get 1))', '(global.get $g)')
    .replace(/\)$/, '(func (export "__wasm_call_ctors") (global.set $g (i32.const 42))))'))
  await apheresisOk(['componentize', 'core.wasm', '--wit', 'w.wit', '-o', 'out.wasm', '--js', 'js', '--name', 'm', '--map', 'tick=./tick.js'], dir)
  await writeFile(join(dir, 'js/tick.js'), 'export default () => {}\n')
  await writeFile(join(dir, 'js/package.json'), '{"type":"module"}')
  const { add } = await import(pathToFileURL(join(dir, 'js/m.js')))
  assert.equal(add(1, 2), 42)
})

test('TypeScript reads the declarations', async (t) => {
  const dir = await setup(t)
  await apheresisOk(['componentize', 'core.wasm', '--wit', 'w.wit', '-o', 'out.wasm', '--js', 'js', '--name', 'm', '--map', 'tick=./tick.js'], dir)
  await writeFile(join(dir, 'package.json'), '{"type":"module"}')
  await writeFile(join(dir, 'use.ts'), `import { add } from './js/m.js'
export const sum: number = add(1, 2)
// @ts-expect-error b is a number
add(1, '2')
`)
  await ok(process.execPath, [join(ROOT, 'node_modules/typescript/bin/tsc'), '--strict', '--noEmit', '--module', 'nodenext', '--target', 'es2023', 'use.ts'], dir)
})

test('the linker wrapper adds --allow-undefined and keeps the exit code', async (t) => {
  // Node stands in for wasm-ld: it echoes the option it doesn't know and exits with 9.
  const saved = process.env.BLOOD_WASM_LD
  process.env.BLOOD_WASM_LD = process.execPath
  const env = linkerEnv(await tempDir(t))
  if (saved) process.env.BLOOD_WASM_LD = saved
  else delete process.env.BLOOD_WASM_LD
  const { code, output } = await exec(env.BLOOD_WASM_LD, ['-o', 'a b.wasm'], ROOT, { ...process.env, ...env })
  assert.equal(code, 9, output)
  assert.match(output, /bad option: --allow-undefined/)
})

test('the linker wrapper fails without a wasm-ld, and never runs itself', { timeout: 20_000 }, async (t) => {
  const saved = process.env.BLOOD_WASM_LD
  delete process.env.BLOOD_WASM_LD
  const env = { ...process.env, ...linkerEnv(await tempDir(t)) }
  if (saved) process.env.BLOOD_WASM_LD = saved
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key]
  const { code, output } = await exec(env.BLOOD_WASM_LD, ['--version'], ROOT, { ...env, PATH: await tempDir(t) })
  assert.equal(code, 127, output)
  assert.match(output, /wasm-ld/)
})

const withLinker = async (path, run) => {
  const saved = process.env.BLOOD_WASM_LD
  process.env.BLOOD_WASM_LD = path
  try {
    return await run()
  } finally {
    if (saved === undefined) delete process.env.BLOOD_WASM_LD
    else process.env.BLOOD_WASM_LD = saved
  }
}

test('BLOOD_WASM_LD cannot be the wrapper itself', async (t) => {
  const dir = await tempDir(t)
  const paths = [join(ROOT, 'bin/wasm-ld.sh'), join(dir, 'apheresis-ld.exe')]
  if (process.platform !== 'win32') {
    await symlink(paths[0], join(dir, 'ld'))
    paths.push(join(dir, 'ld'))
  }
  for (const path of paths) await withLinker(path, () => assert.throws(() => linkerEnv(dir), /the wrapper that apheresis puts in front of the linker/))
})

test('a copy of the wrapper notices that it would run itself', { skip: process.platform === 'win32' && 'the wrapper is a script elsewhere', timeout: 20_000 }, async (t) => {
  const copy = join(await tempDir(t), 'wasm-ld.sh')
  await writeFile(copy, await readFile(join(ROOT, 'bin/wasm-ld.sh')), { mode: 0o755 })
  const { code, output } = await exec(copy, ['-o', 'x'], ROOT, { ...process.env, APHERESIS_WASM_LD: copy })
  assert.equal(code, 127, output)
  assert.match(output, /points back at this script/)
})

test('a failing csc.exe shows both of its streams', { skip: process.platform === 'win32' && 'needs a fake csc.exe' }, async (t) => {
  const dir = await tempDir(t)
  const folder = join(dir, 'Microsoft.NET/Framework64/v4.0.30319')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'csc.exe'), '#!/bin/sh\necho from stdout\necho from stderr >&2\nexit 1\n', { mode: 0o755 })
  const saved = process.env.SystemRoot
  process.env.SystemRoot = dir
  try {
    assert.throws(() => compileWrapper(dir), /couldn't compile the linker wrapper: from stdout\nfrom stderr$/)
  } finally {
    if (saved === undefined) delete process.env.SystemRoot
    else process.env.SystemRoot = saved
  }
})

for (const [name, edit, message] of [
  ['a missing export', (w) => w.replace('wit_export__add', 'wit_export__sub'), /doesn't export wit_export__add[^]*exports wit_export__sub, which world `w` doesn't have/],
  ['a changed signature', (w) => w.replace('(param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1))', '(param i64)'), /wit_export__add is \(i64\) -> \(\), the world needs \(i32, i32\) -> \(i32\)/],
  ['an unknown import', (w) => w.replace('wit_import__tick', 'puts'), /imports env\.puts, which world `w` doesn't provide/],
  ['a WASI Preview 1 module', (w) => w.replace('"env" "wit_import__tick"', '"wasi_snapshot_preview1" "proc_exit"'), /build with --target wasm32-unknown-unknown/],
  ['a global in place of a function', (w) => w.replace('(func (export "wit_export__add") (param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1)))', '(global (export "wit_export__add") i32 (i32.const 0))'), /wit_export__add is not a function, the world needs/],
  ['no allocator', (w) => w.replace('cabi_realloc', 'other'), /doesn't export cabi_realloc/],
  ['a memory that is something else', (w) => w.replace('(memory (export "memory") 1)', '(memory 1) (global (export "memory") i32 (i32.const 0))'), /its export memory is a global, not a memory/],
  ['an allocator with another signature', (w) => w.replace('(param i32 i32 i32 i32) (result i32)', '(param i32 i32) (result i32)'), /cabi_realloc is \(i32, i32\) -> \(i32\), it has to be \(i32, i32, i32, i32\) -> \(i32\)/],
  ['an allocator that is not a function', (w) => w.replace(/\(func \(export "cabi_realloc"\).*\)\)$/, '(global (export "cabi_realloc") i32 (i32.const 0)))'), /cabi_realloc is not a function/],
  ['constructors that take arguments', (w) => w.replace(/\)$/, '(func (export "__wasm_call_ctors") (param i32)))'), /__wasm_call_ctors is \(i32\) -> \(\), it has to be \(\) -> \(\)/],
  ['an export under the name another one gets', (w) => w.replace(/\)$/, '(func (export "add") (param i32 i32) (result i32) (i32.const 0)))'), /already exports add, the name wit_export__add has to get/],
  ['component metadata of its own', (w) => w.replace(/\)$/, '(@custom "component-type:other" "x"))'), /already has a `component-type:other` section/],
]) {
  test(`componentize refuses ${name}`, async (t) => {
    const { code, output } = await pack(await setup(t, edit(GOOD)))
    assert.equal(code, 1)
    assert.match(output, message)
    assert.doesNotMatch(output, /at .*\.js:/)
  })
}

test('an embedded world cannot add imports or exports', async (t) => {
  const dir = await setup(t, GOOD.replace(/\)$/, '(func (export "extra")))'))
  await writeFile(join(dir, 'other.wit'), 'package c:d; world other { import tock: func(); export extra: func(); }')
  const embedded = await componentEmbed({ binary: await readFile(join(dir, 'core.wasm')), witPath: toolPath(join(dir, 'other.wit')), world: 'other', stringEncoding: 'utf8' })
  await writeFile(join(dir, 'embedded.wasm'), embedded)
  const { code, output } = await pack(dir, 'embedded.wasm')
  assert.equal(code, 1, output)
  assert.match(output, /already has a `component-type[^`]*` section/)
  assert.equal(existsSync(join(dir, 'out.wasm')), false)
})

test('a function called memory cannot take the place of the memory', async (t) => {
  const dir = await setup(t, GOOD.replaceAll('wit_export__add', 'wit_export__memory'))
  await writeFile(join(dir, 'w.wit'), WIT.replace('add', 'memory'))
  const { code, output } = await pack(dir)
  assert.equal(code, 1, output)
  assert.match(output, /already exports memory, the name wit_export__memory has to get/)
})

test('a changed signature is reported once', async (t) => {
  const { output } = await pack(await setup(t, GOOD.replace('(param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1))', '(param i64)')))
  assert.doesNotMatch(output, /doesn't have/)
})

test('damaged modules get a plain message', async (t) => {
  const dir = await setup(t)
  for (const [bytes, message] of [
    [[1, 0xff, 0xff, 0xff, 0xff, 0x0f], /truncated wasm module/],
    [[1, 0xff, 0xff, 0xff, 0xff, 0x7f], /malformed integer/],
    [[1, 0x80, 0x80, 0x80, 0x80, 0x10], /malformed integer/],
    [[0, 2, 1, 0xff], /malformed name/],
    [[2, 7, 1, 1, 97, 1, 98, 5, 0], /unknown import or export kind 5/],
    [[7, 5, 1, 1, 97, 5, 0], /unknown import or export kind 5/],
    [[7, 5, 1, 1, 97, 0, 3], /export `a` is function 3, which doesn't exist/],
    [[2, 7, 1, 2, 0xff, 0xfe, 0, 0, 0], /malformed name/],
    [[2, 6, 1, 1, 97, 0, 0, 9], /a function has no type/],
  ]) {
    await writeFile(join(dir, 'bad.wasm'), Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...bytes]))
    const { code, output } = await pack(dir, 'bad.wasm')
    assert.equal(code, 1)
    assert.match(output, message)
    assert.doesNotMatch(output, /at .*\.js:/)
  }
})

test('the package name comes from the package itself', () => {
  assert.equal(packageName('Package { name: "app" }'), 'app')
  assert.equal(packageName('// name: "old"\nPackage {\n    deps: [Dep { name: "csv", source: .Blood }]\n    name: "app"\n}\n'), 'app')
  assert.equal(packageName('Package { homepage: "https://x.y/{", name: "app" }'), 'app')
  assert.equal(packageName('Package { deps: [Dep { name: "csv" }] }'), null)
  assert.equal(packageName('/* Package { name: "old" } */ Package { /* name: "older"\n} */ name: "app" }'), 'app')
  assert.equal(packageName('Package { homepage: "https://x.y/*", name: "app", docs: "https://x.y/*/z" }'), 'app')
})

test('build checks its options before it runs Blood', async (t) => {
  const dir = await setup(t)
  await writeFile(join(dir, 'package.blood'), 'Package { name: "app" }')
  for (const [args, message] of [
    [['--wit', 'none.wit'], /none\.wit: no such file/],
    [['--wit', 'w.wit', '--world', 'v'], /has no world `v`/],
    [['--wit', 'w.wit', '--map', 'x'], /--map expects SPEC=TARGET/],
  ]) {
    // Without Blood on PATH, getting as far as running it would be another error.
    const { code, output } = await exec(process.execPath, [join(ROOT, 'bin/apheresis.js'), 'build', '-o', 'x.wasm', ...args], dir, { ...process.env, PATH: dir, Path: dir })
    assert.equal(code, 1)
    assert.match(output, message)
  }
})

// Ctrl-C reaches the whole process group. `kill` and CI runners only signal the process they know.
for (const [name, signal, target] of [
  ['Ctrl-C', 'SIGINT', (pid) => -pid],
  ['SIGTERM', 'SIGTERM', (pid) => pid],
]) test(`${name} during a build leaves nothing behind`, { skip: process.platform === 'win32' && 'needs POSIX signals', timeout: 20_000 }, async (t) => {
  const dir = await setup(t)
  await writeFile(join(dir, 'package.blood'), 'Package { name: "app" }')
  await writeFile(join(dir, 'blood'), '#!/bin/sh\necho $$ > pid\n: > started\nexec sleep 15\n', { mode: 0o755 })
  await mkdir(join(dir, 'tmp'))
  const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, TMPDIR: join(dir, 'tmp') }
  // Its own process group, so the signal reaches both processes as it would from a terminal.
  const child = spawn(process.execPath, [join(ROOT, 'bin/apheresis.js'), 'build', '--wit', 'w.wit', '-o', 'x.wasm'], { cwd: dir, env, detached: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let output = ''
  child.stderr.on('data', (d) => (output += d))
  const closed = new Promise((resolve) => child.on('close', resolve))
  while (!existsSync(join(dir, 'started'))) await sleep(20)
  process.kill(target(child.pid), signal)
  assert.equal(await closed, 1)
  assert.match(output, new RegExp(`\`blood build\` was stopped by ${signal}`))
  const compiler = Number(await readFile(join(dir, 'pid'), 'utf8'))
  assert.throws(() => process.kill(compiler, 0), { code: 'ESRCH' })
  assert.deepEqual(await readdir(join(dir, 'tmp')), [])
})

test('--name cannot lead out of the --js folder', async (t) => {
  const dir = await setup(t)
  await mkdir(join(dir, 'a'))
  const before = await readdir(dir)
  for (const name of ['../evil', '..\\evil', 'sub/evil', join(dir, 'evil'), '..', '.', '']) {
    const { code, output } = await apheresis(['componentize', 'core.wasm', '--wit', 'w.wit', '-o', 'out.wasm', '--js', 'a/js', `--name=${name}`], dir)
    assert.equal(code, 1, `${name}: ${output}`)
    assert.match(output, /--name: `.*` is not a file name/)
  }
  assert.deepEqual(await readdir(dir), before)
  assert.deepEqual(await readdir(join(dir, 'a')), [])
})

test('every output path stays inside the folder', () => {
  assert.deepEqual(outputPaths('js', ['m.js', 'interfaces/a.d.ts', '..m.js']), ['m.js', 'interfaces/a.d.ts', '..m.js'].map((f) => resolve('js', f)))
  for (const file of ['../m.js', '..', '.', '', 'a/../../m.js', '../js-other/m.js', resolve('/m.js')]) {
    assert.throws(() => outputPaths('js', ['ok.js', file]), /it would end up outside js/, file)
  }
})

test('bad input gets a plain message', async (t) => {
  const dir = await setup(t)
  for (const [args, message] of [
    [['frobnicate'], /unknown command `frobnicate`/],
    [['bindgen', 'w.wit'], /missing -o OUT\.blood/],
    [['bindgen', 'none.wit', '-o', 'x.blood'], /none\.wit: no such file/],
    [['bindgen', 'w.wit', '-o', '.'], /EISDIR/],
    [['bindgen', 'w.wit', '--wit', 'w.wit', '-o', 'x.blood'], /Unknown option '--wit'/],
    [['bindgen', 'w.wit', '-o', 'x.blood', '--guest', 'Not-ok'], /is not a Blood namespace/],
    [['bindgen', 'w.wit', '-o', 'x.blood', '--guest', 'app.match'], /is not a Blood namespace/],
    [['bindgen', 'w.wit', '-o', 'x.blood', '--world', 'v'], /has no world `v` \(found: w\)/],
    [['componentize', 'w.wit', '--wit', 'w.wit', '-o', 'x.wasm'], /not a core wasm module/],
    [['componentize', 'core.wasm', '--wit', 'w.wit', '-o', 'x.wasm', '--map', 'x'], /--map expects SPEC=TARGET/],
  ]) {
    const { code, output } = await apheresis(args, dir)
    assert.equal(code, 1, output)
    assert.match(output, message)
    assert.doesNotMatch(output, /at .*\.js:/)
  }
})
