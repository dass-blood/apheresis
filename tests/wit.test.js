import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { join } from 'node:path'
import { generate, loadWit, loadWitSource } from '../src/index.js'
import { ROOT, tempDir } from './helpers.js'

const world = (text) => loadWitSource(text, 'test.wit').world()
const fails = (text, message) => assert.throws(() => world(text), { name: 'WitError', message })

test('reads wasi:http with all its dependencies', () => {
  const wit = loadWit(join(ROOT, 'tests/fixtures/wasi-http'))
  assert.deepEqual(wit.worldNames(), ['imports', 'proxy'])
  const proxy = wit.world('proxy')
  assert.deepEqual([...proxy.exports.keys()], ['wasi:http/incoming-handler@0.2.8'])
  assert.ok(proxy.imports.has('wasi:clocks/monotonic-clock@0.2.8'))
  assert.throws(() => wit.world(), /several worlds, pick one with --world: imports, proxy/)
})

test('versions with a pre-release and build tag', () => {
  const w = world(`
    package a:b@1.0.0-rc.1+build.5;
    interface i { type t = u32; f: func() -> t; }
    interface j { use a:b/i@1.0.0-rc.1+build.5.{t}; g: func(x: t); }
    world w { export j; }`)
  assert.deepEqual([...w.exports.keys()], ['a:b/j@1.0.0-rc.1+build.5'])
})

test('comments, docs and escaped names', () => {
  const w = world(`
    package a:b; // trailing
    /* outer /* nested */ still a comment */
    interface i {
      /// First line.
      ///   Indented.
      %type: func(%record: u8);
      /** A block
       *  doc. */
      other: func();
      //// not a doc
      plain: func();
    }
    world w { export i; }`)
  const { funcs } = w.exports.get('a:b/i').iface
  assert.deepEqual(funcs.map((f) => f.name), ['type', 'other', 'plain'])
  assert.deepEqual(funcs[0].docs, ['First line.', '  Indented.'])
  assert.deepEqual(funcs[1].docs, ['A block', ' doc.'])
  assert.deepEqual(funcs[2].docs, [])
  assert.equal(funcs[0].params[0].name, 'record')
})

test('`use` follows renames to the original definition', () => {
  const w = world(`
    package a:b;
    interface types { record point { x: u32 } type spot = point; }
    interface i { use types.{spot as place}; f: func(p: place); }
    use types as elsewhere;
    interface j { use elsewhere.{point}; g: func(p: point); }
    world w { export i; export j; }`)
  const type = (key) => w.exports.get(key).iface.funcs[0].params[0].type
  assert.equal(type('a:b/i').name, 'point')
  assert.equal(type('a:b/i'), type('a:b/j'))
})

test('types can be used before they are defined', () => {
  const w = world('package a:b; interface i { record x { y: y } enum y { z } f: func(x: x); } world w { export i; }')
  assert.equal(w.exports.get('a:b/i').iface.funcs[0].params[0].type.fields[0].type.kind, 'enum')
})

test('include merges worlds and applies renames', () => {
  const w = loadWitSource(`
    package a:b;
    interface i { f: func(); }
    world base { import i; import log: func(s: string); export run: func(); }
    world w { include base with { log as print } import i; }`).world('w')
  assert.deepEqual([...w.imports.keys()], ['a:b/i', 'print'])
  assert.deepEqual([...w.exports.keys()], ['run'])
})

test('nested packages in one file', () => {
  const w = world(`
    package a:b;
    package dep:thing@0.1.0 { interface i { enum e { one } } }
    interface j { use dep:thing/i@0.1.0.{e}; f: func(e: e); }
    world w { export j; }`)
  assert.equal(w.exports.get('a:b/j').iface.funcs[0].params[0].type.owner.id, 'dep:thing/i@0.1.0')
})

test('@unstable items are left out, @since and @deprecated are kept', () => {
  const w = world(`
    package a:b@1.0.0;
    interface i {
      @since(version = 1.0.0) @deprecated(version = 1.0.0) old: func();
      @unstable(feature = fancy) new: func();
    }
    world w { @since(version = 1.0.0) export i; }`)
  assert.deepEqual(w.exports.get('a:b/i@1.0.0').iface.funcs.map((f) => f.name), ['old'])
})

test('errors point at the source', () => {
  fails('package a:b;\nworld w {\n  export nope;\n}', 'test.wit:3:10: no interface `nope` in a:b')
  fails('package a:b;\ninterface i { f: func(x: what); }\nworld w { export i; }', 'test.wit:2:26: unknown type `what`')
  fails('package a:b;\ninterface i { record r { x: option<r> } }\nworld w { export i; }', /contains itself/)
  fails('package a:b;\ninterface i { f func(); }', 'test.wit:2:17: expected `:`, found `func`')
  fails('package a:b;\n/* open', 'test.wit:2:1: unterminated block comment')
  fails('package a:b;\ninterface i { record r { x: u8, x: u8 } }', /`x` is defined twice/)
  fails('package a:b;\nworld w { import x:y/z; }', /package x:y was not found; put it in `deps\/`/)
  fails('interface i {}', /no `package` declaration/)
})

test('CRLF files give the same bindings as LF files', async (t) => {
  const lf = `package a:b;\n\n/// Counts things.\n/// Slowly.\ninterface i {\n    /**\n     * Adds.\n     */\n    add: func(a: u32) -> u32; // trailing\n}\nworld w { export i; }\n`
  const dir = await tempDir(t)
  const bindings = async (text) => {
    await writeFile(join(dir, 'w.wit'), text)
    return generate(loadWit(join(dir, 'w.wit')).world()).code
  }
  assert.equal(await bindings(lf.replaceAll('\n', '\r\n')), await bindings(lf))
})
