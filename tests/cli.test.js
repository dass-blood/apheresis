import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { parse } from '@bytecodealliance/jco-transpile/wasm-tools'
import { linkerEnv } from '../src/linker.js'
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

for (const [name, edit, message] of [
  ['a missing export', (w) => w.replace('wit_export__add', 'wit_export__sub'), /doesn't export wit_export__add[^]*exports wit_export__sub, which world `w` doesn't have/],
  ['a changed signature', (w) => w.replace('(param i32 i32) (result i32) (i32.add (local.get 0) (local.get 1))', '(param i64)'), /wit_export__add is \(i64\) -> \(\), the world needs \(i32, i32\) -> \(i32\)/],
  ['an unknown import', (w) => w.replace('wit_import__tick', 'puts'), /imports env\.puts, which world `w` doesn't provide/],
  ['a WASI Preview 1 module', (w) => w.replace('"env" "wit_import__tick"', '"wasi_snapshot_preview1" "proc_exit"'), /build with --target wasm32-unknown-unknown/],
  ['no allocator', (w) => w.replace('cabi_realloc', 'other'), /doesn't export cabi_realloc/],
]) {
  test(`componentize refuses ${name}`, async (t) => {
    const { code, output } = await pack(await setup(t, edit(GOOD)))
    assert.equal(code, 1)
    assert.match(output, message)
    assert.doesNotMatch(output, /at .*\.js:/)
  })
}

test('bad input gets a plain message', async (t) => {
  const dir = await setup(t)
  for (const [args, message] of [
    [['frobnicate'], /unknown command `frobnicate`/],
    [['bindgen', 'w.wit'], /missing -o OUT\.blood/],
    [['bindgen', 'none.wit', '-o', 'x.blood'], /none\.wit: no such file/],
    [['bindgen', 'w.wit', '-o', 'x.blood', '--guest', 'Not-ok'], /is not a Blood namespace/],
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
