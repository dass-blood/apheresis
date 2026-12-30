// wasm-tools can produce the empty core module a world expects. Its imports,
// exports and signatures have to be exactly the ones apheresis links against.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { componentEmbed, componentNew, componentWit } from '@bytecodealliance/jco-transpile/wasm-tools'
import { generate, linkTable, loadWit, loadWitSource } from '../src/index.js'
import { align, discriminantSize, size } from '../src/abi.js'
import { toolPath } from '../src/componentize.js'
import { parseModule } from '../src/wasm.js'
import { ROOT, tempDir } from './helpers.js'

const type = (t) => `(${t.params}) -> (${t.results})`

/**
 * The reference module spells names in the newer `cm32p2` mangling, where
 * `a:b/c@0.2.8#f` is `cm32p2|a:b/c@0.2|f`. The encoder takes either.
 */
function mangled(name) {
  const post = name.startsWith('cabi_post_')
  const [module, func] = name.replace(/^cabi_post_/, '').replace(/^\$root#/, '#').split(/#(?=[^#]*$)/)
  const compatible = module.replace(/@(0\.0\.\d+|0\.[1-9]\d*|[1-9]\d*).*$/, '@$1')
  return func === undefined ? `cm32p2||${module}${post ? '_post' : ''}` : `cm32p2${compatible && `|${compatible}`}|${func}${post ? '_post' : ''}`
}

async function compare(witPath, world, { partial = false, empty = false } = {}) {
  const table = linkTable(loadWit(witPath).world(world))
  const module = parseModule(await componentEmbed({ dummy: true, witPath: toolPath(witPath), world }))
  const ours = {
    imports: new Map([...table.imports.values()].map((f) => [mangled(`${f.module}#${f.name}`), type(f)])),
    exports: new Map([...table.exports.values()].map((f) => [mangled(f.name), type(f)])),
  }
  const theirs = {
    imports: new Map(module.imports.filter((i) => i.kind === 'func').map((i) => [`${i.module}|${i.name}`, type(i.type)])),
    exports: new Map(module.exports.filter((e) => e.name.startsWith('cm32p2|')).map((e) => [e.name, type(e.type)])),
  }
  for (const side of ['imports', 'exports']) {
    // The reference has a post-return for everything; it's only useful after a result in memory.
    const extra = [...theirs[side].keys()].filter((name) => !ours[side].has(name) && !name.endsWith('_post'))
    if (!partial) assert.deepEqual(extra, [])
    for (const [name, t] of ours[side]) assert.equal(theirs[side].get(name), t, name)
  }
  assert.ok(empty || ours.imports.size > 0)
}

test('round-trip world', () => compare(join(ROOT, 'tests/roundtrip/wit'), 'roundtrip'))
test('inventory world', () => compare(join(ROOT, 'examples/inventory/wit'), 'inventory'))
test('wasi:http imports that avoid resources', () => compare(join(ROOT, 'tests/fixtures/wasi-http'), 'imports', { partial: true }))

test('exactly 16 flat parameters stay flat, 17 spill', async (t) => {
  const wit = join(await tempDir(t), 'w.wit')
  const params = (n) => Array.from({ length: n }, (_, i) => `p${i}: u32`).join(', ')
  await writeFile(wit, `package a:b; world w { import f: func(${params(16)}) -> string; import g: func(${params(17)}) -> string; export h: func(${params(16)}); export i: func(${params(17)}); }`)
  await compare(wit, 'w')
})

test('a world made of included ones', async (t) => {
  const wit = join(await tempDir(t), 'w.wit')
  await writeFile(wit, `package a:b;
    world base { record point { x: u32, y: f64 } import f: func(p: point) -> point; export g: func(p: point); }
    world w { include base with { point as dot, f as h } record extra { s: string } import i: func(e: extra); }`)
  await compare(wit, 'w')
})

const USES = `package a:b;
  interface t { record r { x: u32 } f: func(a: r); }
  interface m { use t.{r}; g: func(a: r); }
  interface k { use m.{r}; h: func(a: r); }
  interface empty { use t.{}; f: func(); }
  world exports-m { export m; }
  world exports-t { export t; }
  world uses-t { use t.{r}; }`

for (const body of [
  'use t.{r}; export run: func(a: r);',
  'import m;',
  'import k;',
  'import empty;',
  'import i: interface { use t.{r}; q: func(a: r); }',
  'export m;',
  'export k;',
  'export t; export m;',
  'export m; export k;',
  'export k; export m; export t;',
  'import t; export t; export m;',
  'import m; export t;',
  'use t.{r}; export t; export run: func(a: r);',
  'export t; export i: interface { use t.{r}; q: func(a: r); }',
  'include exports-m;',
  'include exports-m; export t;',
  'include exports-t; export m;',
  'include uses-t; export t;',
  'include exports-m; import t; export t;',
]) {
  test(`used interfaces: ${body}`, async (t) => {
    const wit = join(await tempDir(t), 'w.wit')
    const text = `${USES} world w { ${body} }`
    await writeFile(wit, text)
    const reference = await componentWit(await componentNew(await componentEmbed({ dummy: true, witPath: toolPath(wit), world: 'w' })))
    const side = (word) => [...reference.matchAll(new RegExp(`^  ${word} (a:b/\\w+);`, 'gm'))].map((m) => m[1]).sort()
    const world = loadWitSource(text).world('w')
    const ours = (entries) => [...entries.keys()].filter((name) => name.includes(':')).sort()
    assert.deepEqual(ours(world.imports), side('import'))
    assert.deepEqual(ours(world.exports), side('export'))
    await compare(wit, 'w', { empty: true })
  })
}

test('an export that needs both sides of an interface is refused by wasm-tools too', async (t) => {
  const wit = join(await tempDir(t), 'w.wit')
  for (const body of ['export t; export k;', 'export k; export t;', 'import t; export t; export k;', 'import m; export t; export k;']) {
    const text = `${USES} world w { ${body} }`
    await writeFile(wit, text)
    assert.throws(() => loadWitSource(text).world('w'), { name: 'WitError', message: /isn't exported; export that one too/ })
    await assert.rejects(async () => componentEmbed({ dummy: true, witPath: toolPath(wit), world: 'w' }))
  }
})

test('flags and discriminants that fill 32 bits are not converted again', () => {
  const names = (n) => Array.from({ length: n }, (_, i) => `c${i}`).join(', ')
  const { code } = generate(loadWitSource(`package a:b;
    interface i {
      flags f16 { ${names(16)} }
      flags f17 { ${names(17)} }
      enum e65536 { ${names(65536)} }
      enum e65537 { ${names(65537)} }
      f: func(a: list<f16>, b: list<f17>, c: list<e65536>, d: list<e65537>) -> tuple<f16, f17, e65536, e65537>;
    }
    world w { export i; }`).world())
  const body = (name) => code.match(new RegExp(`pub fn ${name}\\([^]*?\\n\\}`))[0]
  assert.match(body('load_i_f16'), /let bits = rd<u16>\(p\)\.to_u32\(\)\n/)
  assert.match(body('load_i_f17'), /let bits = rd<u32>\(p\)\n/)
  assert.match(body('store_i_f16'), /wr<u16>\(p, \(.*\)\.to_u16\(\)\)\n/)
  assert.match(body('store_i_f17'), /wr<u32>\(p, .*<< 16\)\)\n/)
  assert.match(body('load_i_e65536'), /let disc = rd<u16>\(p\)\.to_u32\(\)\n/)
  assert.match(body('load_i_e65537'), /let disc = rd<u32>\(p\)\n/)
})

test('helpers only ask for the services they use', () => {
  const { code } = generate(loadWitSource(`package a:b;
    interface i {
      enum e { a, b }
      record plain { x: u32, y: e }
      record text { s: string }
      num: func(n: u32) -> u32;
      f: func(a: plain, b: list<plain>, c: text) -> plain;
      g: func(a: list<text>, b: list<plain>) -> list<plain>;
    }
    interface numbers { twice: func(n: u32) -> u32; }
    world w { import i; import numbers; export g: func(a: list<bool>); }`).world())
  const needs = (name) => code.match(new RegExp(`pub fn ${name}\\(.*\\{$`, 'm'))[0].match(/needs \{ (.*) \}/)?.[1] ?? null
  assert.equal(needs('lower_i_e'), null)
  assert.equal(needs('lower_i_plain'), null)
  assert.equal(needs('load_i_plain'), 'std.Unsafe')
  assert.equal(needs('store_i_plain'), 'std.Unsafe')
  assert.equal(needs('lower_i_text'), 'Mem, std.Unsafe')
  assert.equal(needs('store_i_text'), 'Mem, std.Unsafe')
  assert.match(code, /namespace bindings\.numbers\n[^]*?pub layer Host\.Wit: Host needs \{ bindings\.abi\.Raw \} \{/)
  assert.match(code, /namespace bindings\.i\n[^]*?pub layer Host\.Wit: Host needs \{ bindings\.abi\.Raw, bindings\.abi\.Mem, std\.Unsafe \} \{/)
})

test('sizes and alignment', () => {
  const prim = (name) => ({ kind: 'prim', name })
  const record = (...types) => ({ kind: 'record', fields: types.map((t, i) => ({ name: `f${i}`, type: prim(t) })) })
  assert.deepEqual([size(record('u8', 'u64', 'bool')), align(record('u8', 'u64', 'bool'))], [24, 8])
  assert.equal(size({ kind: 'option', elem: prim('u8') }), 2)
  assert.equal(size({ kind: 'result', ok: null, err: null }), 1)
  assert.equal(size({ kind: 'result', ok: prim('string'), err: prim('u64') }), 16)
  assert.deepEqual([256, 257, 65536, 65537].map(discriminantSize), [1, 2, 2, 4])
})

test('imports that need resources are skipped with a warning', () => {
  const { code, warnings } = generate(loadWit(join(ROOT, 'tests/fixtures/wasi-http')).world('imports'))
  assert.match(code, /fn now\(\) -> u64;/)
  assert.ok(warnings.includes('skipped import `wasi:clocks/monotonic-clock@0.2.8#subscribe-instant`: it uses resource `pollable`'))
})

test('exports that need resources are refused', () => {
  const world = loadWit(join(ROOT, 'tests/fixtures/wasi-http')).world('proxy')
  assert.throws(() => generate(world), /can't export `handle` from wasi:http\/incoming-handler@0\.2\.8: it uses resource/)
})
