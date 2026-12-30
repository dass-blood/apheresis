// Sends every supported type from JavaScript through the component to a
// JavaScript import and back. The host encodes and decodes with jco, so both
// halves of the generated Blood marshalling are checked against another
// implementation of the Canonical ABI.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { before, test } from 'node:test'
import { ROOT, apheresisOk, tempDir } from './helpers.js'

const PKG = join(ROOT, 'tests/roundtrip')

let guest, root, memory, realloc
const seen = {}

before(async (t) => {
  const out = await tempDir(t)
  await apheresisOk(['bindgen', join(PKG, 'wit'), '-o', join(PKG, 'src/bindings.blood'), '--namespace', 'wit', '--guest', 'app'])
  await apheresisOk(['build', PKG, '--wit', join(PKG, 'wit'), '-o', join(out, 'rt.wasm'), '--js', out, '--name', 'rt', '--instantiation', 'async'])

  const host = new Proxy({}, {
    get: (_, name) => (...args) => {
      seen[name] = args
      if (name.startsWith('echoResult')) return settle(args[0])
      if (name === 'spilled') return `${args[0]}/${args[4].join('+')}/${args[5].f}`
      if (name === 'noArgs') return 'nothing in, a string out: ça marche'
      if (name === 'keywords') return args[0] + args[1].length
      return args[0]
    },
  })
  const { instantiate } = await import(pathToFileURL(join(out, 'rt.js')))
  root = await instantiate(
    async (path) => WebAssembly.compile(await readFile(join(out, path))),
    { 'test:roundtrip/host': host, shout: { default: (s) => s.toUpperCase() }, inline: { twice: (n) => n * 2 } },
    async (module, imports) => {
      const instance = await WebAssembly.instantiate(module, imports)
      if (instance.exports.memory) memory = instance.exports.memory
      if (instance.exports.cabi_realloc) realloc = instance.exports.cabi_realloc
      return instance
    },
  )
  guest = root.guest
})

/** jco passes a `result` argument as `{ tag, val }` but returns or throws it as a function's result. */
function settle({ tag, val }) {
  if (tag === 'err') throw val
  return val
}

function outcome(fn) {
  try {
    return { tag: 'ok', val: fn() }
  } catch (val) {
    if (val instanceof WebAssembly.RuntimeError || val instanceof TypeError) throw val
    return { tag: 'err', val }
  }
}

const mixed = (over = {}) => ({
  a: 255, b: 2n ** 63n + 5n, c: true, d: 0.5, e: -32768, f: 'naïve — 🩸', g: '🩸', h: 7, i: 'blue', j: { b0: true, b1: false, b2: true }, ...over,
})
const bits = (n, on) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`b${i}`, on.includes(i)]))
const long = 'x'.repeat(5000)

const CASES = {
  bool: [true, false],
  u8: [0, 255], s8: [-128, 127, -1], u16: [0, 65535], s16: [-32768, 32767, -1],
  u32: [0, 4294967295], s32: [-2147483648, 2147483647, -1],
  u64: [0n, 2n ** 64n - 1n], s64: [-(2n ** 63n), 2n ** 63n - 1n, -1n],
  f32: [0.5, -0, Infinity, 1.401298464324817e-45], f64: [Math.PI, -0, -Infinity, 5e-324, Number.MAX_VALUE],
  char: ['a', 'é', '\u{10ffff}', '\0'],
  string: ['', 'a', 'exactly 23 bytes inline', 'one more than 23 inline!', 'naïve — 🩸 日本語', long],
  bytes: [[], [0, 255, 7], Array.from({ length: 1000 }, (_, i) => i % 256)].map((a) => Uint8Array.from(a)),
  listS8: [Int8Array.of(-128, 127)], listU16: [Uint16Array.of(0, 65535)], listS16: [Int16Array.of(-32768, 32767)],
  listU32: [Uint32Array.of(0, 4294967295)], listS32: [Int32Array.of(-2147483648, 5)],
  listU64: [BigUint64Array.of(0n, 2n ** 64n - 1n)], listS64: [BigInt64Array.of(-(2n ** 63n), 5n)],
  listF32: [Float32Array.of(0.5, -0)], listF64: [Float64Array.of(Math.E, -Infinity)],
  listBool: [[], [true, false, true]],
  listChar: [['a', '🩸']],
  listString: [[], [''], ['a', '', long, 'é']],
  nested: [[], [[]], [[['a', 'b'], []], [], [['c']]]],
  oneTuple: [['solo']],
  pair: [[200, 2n ** 60n]],
  optionList: [undefined, [], ['a', 'b']],
  smallJoin: [{ tag: 'none' }, { tag: 'int', val: 200 }, { tag: 'float', val: -1.5 }, { tag: 'letter', val: '🩸' }],
  wideJoin: [
    { tag: 'nothing' }, { tag: 'float', val: -1.5 }, { tag: 'double', val: Math.PI }, { tag: 'signed', val: -5n },
    { tag: 'text', val: 'a string in an i64 slot' }, { tag: 'pair', val: [0.25, -Math.PI] },
    { tag: 'inner', val: { tag: 'float', val: 3.5 } },
  ],
  color: ['red', 'green', 'blue'],
  bigEnum: ['c0', 'c255', 'c256'],
  few: [bits(3, []), bits(3, [0, 2])],
  someFlags: [bits(12, [0, 8, 11])],
  many: [bits(32, []), bits(32, [0, 15, 16, 31])],
  listMany: [[], [bits(32, []), bits(32, [0, 15, 16, 31]), bits(32, Array.from({ length: 32 }, (_, i) => i))]],
  listEdge: [[bits(17, [16]), bits(17, [0, 15]), bits(17, [])]],
  badge: [
    { id: 255, rights: bits(32, [7, 31]), limits: bits(17, [0, 16]), label: 'é' },
    { id: 0, rights: bits(32, [16]), limits: undefined, label: '' },
  ],
  mixed: [mixed(), mixed({ h: undefined, c: false, f: '' })],
  tree: [
    { name: 't', leaves: [mixed(), mixed({ f: long })], shape: { tag: 'text', val: 'oak' }, outcome: { tag: 'ok', val: ['a', 'b'] } },
    { name: '', leaves: [], shape: { tag: 'nothing' }, outcome: { tag: 'err', val: 'gone' } },
    { name: '', leaves: [], shape: { tag: 'signed', val: -1n }, outcome: { tag: 'err', val: undefined } },
  ],
  listMixed: [[mixed(), mixed({ a: 1 }), mixed({ g: 'z' })]],
  listWide: [[{ tag: 'signed', val: -5n }, { tag: 'nothing' }, { tag: 'text', val: 'x' }]],
  vec: [{ x: 1.5, items: [{ on: true, maybe: 'yes' }, { on: false, maybe: undefined }] }],
  match: [{ fn: 1, struct: 's', loop: true }, { fn: 2, struct: '', loop: undefined }],
}

for (const [name, values] of Object.entries(CASES)) {
  test(`echo ${name}`, () => {
    const fn = `echo${name[0].toUpperCase()}${name.slice(1)}`
    for (const value of values) {
      const back = guest[fn](value)
      assert.deepEqual(plain(seen[fn][0]), plain(value), 'what the import received')
      assert.deepEqual(plain(back), plain(value), 'what the export returned')
    }
  })
}

// jco may hand numeric lists back as plain or typed arrays, and may spell an
// absent option as `undefined` or leave the key out.
function plain(v) {
  if (ArrayBuffer.isView(v) || Array.isArray(v)) return Array.from(v, plain)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, plain(x)]))
  return v
}

test('NaN stays NaN', () => {
  assert.ok(Number.isNaN(guest.echoF32(NaN)))
  assert.ok(Number.isNaN(guest.echoF64(NaN)))
})

test('nested options keep both levels', () => {
  for (const v of [{ tag: 'none' }, { tag: 'some', val: undefined }, { tag: 'some', val: 5 }]) {
    assert.deepEqual(plain(guest.echoOptionOption(v)), plain(v))
  }
})

for (const [name, values] of Object.entries({
  echoResultBoth: [{ tag: 'ok', val: 'fine' }, { tag: 'err', val: 2n ** 64n - 1n }],
  echoResultOk: [{ tag: 'ok', val: 1.25 }, { tag: 'err', val: undefined }],
  echoResultErr: [{ tag: 'ok', val: undefined }, { tag: 'err', val: 'broken' }],
  echoResultBare: [{ tag: 'ok', val: undefined }, { tag: 'err', val: undefined }],
})) {
  test(name, () => {
    for (const value of values) {
      assert.deepEqual(outcome(() => guest[name](value)), value)
      assert.deepEqual(plain(seen[name][0]), plain(value))
    }
  })
}

test('more than 16 flat parameters travel in memory', () => {
  assert.equal(guest.spilled('first', 1, 2n, 3.5, ['p', 'q'], mixed({ f: 'last' })), 'first/p+q/last')
  assert.deepEqual(plain(seen.spilled.slice(1, 4)), [1, 2n, 3.5])
  assert.deepEqual(plain(seen.spilled[5]), plain(mixed({ f: 'last' })))
})

test('functions without parameters or results', () => {
  assert.equal(guest.noArgs(), 'nothing in, a string out: ça marche')
  assert.equal(guest.noResult('sent'), undefined)
  assert.deepEqual(seen.noResult, ['sent'])
})

test('Blood keywords work as parameter names', () => {
  assert.equal(guest.keywords(40, 'ab'), 42)
})

test('functions at the top level of the world', () => {
  assert.deepEqual(plain(root.swap([mixed(), 'left'])), ['left', plain(mixed())])
  assert.equal(root.run('hey', 21), 'HEY 42')
})

test('Blood sees the same values as JavaScript', () => {
  assert.equal(guest.showBigEnum('c256'), 'BigEnum.C256')
  assert.equal(guest.showNumbers(-128, -32768, -2147483648, -(2n ** 63n), 0.5, -2.25), '-128 -32768 -2147483648 -9223372036854775808 0.5 -2.25')
  const many = guest.showMany(bits(32, [0, 15, 16, 31]))
  assert.deepEqual([...many.matchAll(/(b\d+): true/g)].map((m) => m[1]), ['b0', 'b15', 'b16', 'b31'])
  const tree = guest.showTree({ name: 'oak', leaves: [mixed({ f: 'leaf' })], shape: { tag: 'double', val: 1.5 }, outcome: { tag: 'err', val: 'why' } })
  for (const part of ['name: oak', 'a: 255', 'b: 9223372036854775813', 'c: true', 'e: -32768', 'f: leaf', 'Color.Blue', 'WideJoin.Double', '1.5', 'Err', 'why']) {
    assert.ok(tree.includes(part), `${part} in ${tree}`)
  }
})

test('repeated calls do not leak linear memory', () => {
  const big = 'y'.repeat(200_000)
  const value = { name: big, leaves: [mixed({ f: big })], shape: { tag: 'text', val: big }, outcome: { tag: 'ok', val: [big, big] } }
  const round = () => {
    guest.echoTree(value)
    guest.echoResultErr({ tag: 'ok' })
    outcome(() => guest.echoResultErr({ tag: 'err', val: big }))
    guest.spilled(big, 1, 2n, 3, [big], mixed())
    guest.echoListU64(new BigUint64Array(20_000))
  }
  for (let i = 0; i < 20; i++) round()
  const settled = memory.buffer.byteLength
  // Leaking even one of those strings per round would need 40 MB more.
  for (let i = 0; i < 200; i++) round()
  assert.equal(memory.buffer.byteLength, settled)
})

test('cabi_realloc aligns what it returns and frees what shrinks to nothing', () => {
  for (const align of [1, 2, 4, 8]) {
    const p = realloc(0, 0, align, 24)
    assert.equal(p % align, 0)
    assert.equal(realloc(realloc(p, 24, align, 4096), 4096, align, 0), align)
    assert.equal(realloc(0, 0, align, 0), align)
  }
  const round = () => realloc(realloc(0, 0, 8, 1_000_000), 1_000_000, 8, 0)
  round()
  const settled = memory.buffer.byteLength
  for (let i = 0; i < 100; i++) round()
  assert.equal(memory.buffer.byteLength, settled)
})
