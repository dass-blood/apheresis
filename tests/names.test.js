// WIT names that used to break the generated Blood: some are taken in Blood,
// some only clash once the bindings turn dashes into underscores.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { before, test } from 'node:test'
import { apheresisOk, ok, tempDir } from './helpers.js'

const WIT = `package test:names;

interface a { b-c: func() -> string; }
interface a-b { c: func() -> string; }
interface lift { str: func(s: string) -> string; }

world base {
    record point { x: u32, label: string }
    import shift: func(p: point) -> point;
    export move-by: func(p: point, by: u32) -> point;
}

world names {
    include base with { point as dot }

    /// The helper reading this one can't be called \`lift_str\`.
    record str { text: string }
    record self { n: u32 }
    record %string { text: string }
    enum word { self, other }
    record show { n: u32 }
    record eq { n: u32 }
    record copy { n: u32 }

    import derived: func(a: show, b: eq, c: copy);
    import join: func(bindings: string, std: char) -> string;

    export a;
    export a-b;
    export lift;
    export show: func(bindings: str, std: self, w: word) -> %string;
}
`
const GUEST = `namespace guest

pub layer A: bindings.a.Guest { fn b_c() -> str { "a#b-c" } }
pub layer AB: bindings.a_b.Guest { fn c() -> str { "a-b#c" } }
pub layer Lift: bindings.lift.Guest { fn str(s: str) -> str { "<$s>" } }

pub layer World: bindings.Guest needs { bindings.Host } {
    fn move_by(p: bindings.Dot, by: u32) -> bindings.Dot {
        bindings.Host.shift(bindings.Dot { x: p.x + by, label: p.label.clone() })
    }
    fn show(what: bindings.Str, me: bindings.Self_, w: bindings.Word) -> bindings.String_ {
        bindings.String_ { text: "\${bindings.Host.join(what.text, std.text.Char(33))} \${me.n} $w" }
    }
}
`
let names

before(async (t) => {
  const dir = await tempDir(t)
  await mkdir(join(dir, 'src'))
  await writeFile(join(dir, 'names.wit'), WIT)
  await writeFile(join(dir, 'src/guest.blood'), GUEST)
  await writeFile(join(dir, 'package.blood'), 'Package { name: "names", ffi: Ffi { symbols: ["wit_*", "cabi_realloc", "malloc", "realloc", "free", "memcpy"] } }\n')
  await apheresisOk(['bindgen', 'names.wit', '--world', 'names', '-o', 'src/bindings.blood'], dir)
  // `build` only looks at code the exports reach.
  await ok('blood', ['check'], dir)
  await apheresisOk(['build', '--wit', 'names.wit', '--world', 'names', '-o', 'names.wasm', '--js', 'js', '--instantiation', 'async'], dir)
  const { instantiate } = await import(pathToFileURL(join(dir, 'js/names.js')))
  names = await instantiate(async (path) => WebAssembly.compile(await readFile(join(dir, 'js', path))), {
    derived: { default: () => {} },
    shift: { default: ({ x, label }) => ({ x: x * 2, label: label.toUpperCase() }) },
    join: { default: (text, char) => text + char },
  })
})

test('functions whose names only differ by where the dash is', () => {
  assert.equal(names.a.bC(), 'a#b-c')
  assert.equal(names.aB.c(), 'a-b#c')
})

test('a function named like a helper of the bindings', () => {
  assert.equal(names.lift.str('é'), '<é>')
})

test('types and functions from an included world', () => {
  assert.deepEqual(names.moveBy({ x: 1, label: 'here' }, 2), { x: 6, label: 'HERE' })
})

test('types called self and string, parameters called like a namespace', () => {
  assert.deepEqual(names.show({ text: 'hi' }, { n: 7 }, 'self'), { text: 'hi! 7 Word.Self_' })
})
