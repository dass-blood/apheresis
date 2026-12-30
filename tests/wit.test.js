import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { join } from 'node:path'
import { generate, linkTable, loadWit, loadWitSource } from '../src/index.js'
import { toolPath } from '../src/componentize.js'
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

test('include brings types along, under their new name', () => {
  const w = loadWitSource(`
    package a:b;
    interface t { record far { x: u32 } }
    world base { use t.{far}; record point { x: u32 } import f: func(p: point, q: far); }
    world w { include base with { point as dot } export g: func(); }`).world('w')
  assert.deepEqual(w.types.map((t) => t.name), ['dot'])
  const [p, q] = w.imports.get('f').func.params
  assert.equal(p.type.owner, w)
  assert.equal(q.type.owner.id, 'a:b/t')
  assert.match(generate(w).code, /pub struct Dot \{[^]*fn f\(p: Dot, q: bindings\.t\.Far\);/)
})

test('docs stay with the item they precede', () => {
  const { types, funcs } = world(`
    package a:b;
    interface i {
      enum e { a, /// after the last case
      }
      f: func(x: e);
    }
    world w { export i; }`).exports.get('a:b/i').iface
  assert.deepEqual([types[0].docs, funcs[0].docs], [[], []])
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
  assert.throws(() => world('package a:b { world w {} }'), /only has nested packages/)
})

test('names have to differ by more than case and dashes', () => {
  // wasm-tools refuses all of these, so find out before `blood build` does.
  const close = /`ab` is too close to `a-b`/
  fails('package a:b; interface i { record r { a-b: u8, ab: u8 } }', close)
  fails('package a:b; interface i { f: func(a-b: u8, ab: u8); }', close)
  fails('package a:b; interface i { type a-b = u8; ab: func(); } world w { import i; }', close)
  fails('package a:b; world w { import a-b: func(); import ab: func(); }', close)
  fails('package a:b; world w { type a-b = u8; import ab: func(); }', close)
  fails('package a:b; interface i { f: func(a: u8, a: u8); }', /`a` is defined twice/)
  fails('package a:b; world w { import fooBar: func(); }', 'test.wit:1:31: `fooBar` mixes upper and lower case in one word')
  world('package a:b; world w { import f: func(); export f: func(); }')
})

test('include refuses clashes and renames that match nothing', () => {
  const include = (body) => () => loadWitSource(`package a:b; world base { record r { x: u8 } import f: func(); } world w { ${body} }`).world('w')
  assert.throws(include('include base with { g as h }'), /world `base` has no `g` to rename/)
  assert.throws(include('include base; record r { y: u8 }'), /`r` is defined twice/)
  assert.throws(include('include base; import f: func();'), /`f` is defined twice/)
})

const RESOURCE = `package a:b;
  interface t {
    resource counter {
      constructor(start: u32);
      next: func() -> u32;
      make: static func() -> counter;
      @unstable(feature = fancy) hidden: func();
    }
    resource token;
    plain: func() -> u32;
  }
  interface user { use t.{counter}; go: func(); }`

test('imported resources are reported with everything they contain', () => {
  const { code, warnings } = generate(world(`${RESOURCE} world w { import t; resource local { ping: func(); } export run: func(); }`))
  assert.deepEqual(warnings, [
    "skipped import resource `local` with 1 function (`ping`): resources can't be bound",
    "skipped import resource `a:b/t#counter` with 3 functions (`constructor`, `next`, `make`): resources can't be bound",
    "skipped import resource `a:b/t#token`: resources can't be bound",
  ])
  assert.match(code, /\/\/ Not bound: resource `counter` with 3 functions/)
  assert.match(code, /fn plain\(\) -> u32;/)
})

test('exported resources are refused, used or not', () => {
  for (const [body, message] of [
    ['export t;', /can't export a:b\/t: it defines resource `counter` with 3 functions \(`constructor`, `next`, `make`\)/],
    ['export user; export t;', /can't export a:b\/t/],
    ['export inline: interface { resource r; }', /can't export inline: it defines resource `r`, and/],
  ]) {
    const w = world(`${RESOURCE} world w { ${body} }`)
    assert.throws(() => generate(w), { name: 'ApheresisError', message })
    assert.throws(() => linkTable(w), { name: 'ApheresisError', message })
  }
})

test('exporting an interface next to an imported resource is fine', () => {
  const { layers, warnings } = generate(world(`${RESOURCE} world w { export user; }`))
  assert.deepEqual(layers, [{ name: 'guest.User', service: 'bindings.user.Guest' }])
  assert.match(warnings[0], /skipped import resource `a:b\/t#counter`/)
})

test('an interface that is only used gets a Host service', () => {
  const { code } = generate(world(`package a:b;
    interface t { record r { x: u32 } f: func() -> r; }
    world w { use t.{r}; export run: func(a: r); }`))
  assert.match(code, /namespace bindings\.t\n[^]*pub service Host \{\n    fn f\(\) -> R;/)
  assert.match(code, /provide \{ bindings\.t\.Host\.Wit, guest\.World \}/)
})

test('an interface that is only used does not take a name from one the world lists', () => {
  const { layers } = generate(world(`package a:b;
    package x:one { interface types { record r { x: u32 } } }
    package x:two { interface types { use x:one/types.{r}; f: func(a: r); } }
    world w { export x:two/types; }`))
  assert.deepEqual(layers, [{ name: 'guest.Types', service: 'bindings.types.Guest' }])
})

test('an export cannot reach another export through an interface that is not one', () => {
  fails(`package a:b;
    interface t { record r { x: u32 } }
    interface m { use t.{r}; g: func(a: r); }
    interface k { use m.{r}; h: func(a: r); }
    world w { export t; export k; }`, /world `w` exports a:b\/t, but its export a:b\/k gets types from there through an interface that isn't exported/)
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

test('renaming an included inline interface also renames its generated namespace', () => {
  const wit = loadWitSource(`
    package a:b;
    world base { export foo: interface { f: func(); } }
    world w { include base with { foo as bar } export foo: interface { g: func(); } }`)
  const w = wit.world('w')
  const renamed = w.exports.get('bar').iface
  assert.equal(renamed.name, 'bar')
  assert.equal(renamed.id, 'bar')
  assert.equal(wit.world('base').exports.get('foo').iface.id, 'foo')
  const { code } = generate(w)
  assert.match(code, /guest\.Bar/)
  assert.match(code, /guest\.Foo/)
})

test('WIT directories ignore subdirectories ending in .wit', async (t) => {
  const dir = await tempDir(t)
  await mkdir(join(dir, 'ignore.wit'))
  await writeFile(join(dir, 'world.wit'), 'package a:b; world w {}')
  assert.equal(loadWit(dir).world().name, 'w')
})

test('the component tools receive namespaced UNC paths', { skip: process.platform !== 'win32' }, () => {
  assert.equal(toolPath('\\\\server\\share\\world.wit'), '//?/UNC/server/share/world.wit')
})
