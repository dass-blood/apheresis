import { ApheresisError } from './errors.js'

// Just enough of the wasm binary format to read signatures and rename imports
// and exports. Every other section is copied through untouched.

const MAGIC = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
const CUSTOM = 0, TYPE = 1, IMPORT = 2, FUNCTION = 3, EXPORT = 7
const KINDS = ['func', 'table', 'memory', 'global', 'tag']
const VALTYPES = { 0x7f: 'i32', 0x7e: 'i64', 0x7d: 'f32', 0x7c: 'f64', 0x7b: 'v128', 0x70: 'funcref', 0x6f: 'externref' }

class Reader {
  constructor(bytes, pos = 0, end = bytes.length) {
    Object.assign(this, { bytes, pos, end })
  }
  byte() {
    if (this.pos >= this.end) throw new ApheresisError('truncated wasm module')
    return this.bytes[this.pos++]
  }
  u32() {
    let result = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const b = this.byte()
      // The fifth byte only has room for the top four bits.
      if (shift === 28 && b > 0x0f) break
      result += (b & 0x7f) * 2 ** shift
      if (b < 0x80) return result
    }
    throw new ApheresisError('malformed integer in wasm module')
  }
  take(n) {
    if (this.pos + n > this.end) throw new ApheresisError('truncated wasm module')
    return this.bytes.subarray(this.pos, (this.pos += n))
  }
  name() {
    const bytes = this.take(this.u32())
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new ApheresisError('malformed name in wasm module')
    }
  }
  vec(one) {
    // The count comes from the file, so don't allocate for it up front.
    const out = []
    for (let n = this.u32(); n > 0; n--) out.push(one())
    return out
  }
  limits() {
    const flags = this.byte()
    this.u32()
    if (flags & 1) this.u32()
  }
}

function uleb(n) {
  const out = []
  do {
    const b = n % 128
    n = Math.floor(n / 128)
    out.push(n ? b | 0x80 : b)
  } while (n)
  return out
}

const encodeName = (s) => {
  const b = new TextEncoder().encode(s)
  return [...uleb(b.length), ...b]
}

export function parseModule(bytes) {
  if (MAGIC.some((b, i) => bytes[i] !== b)) {
    const component = bytes[0] === 0 && bytes[1] === 0x61 && bytes[4] === 0x0d
    throw new ApheresisError(component ? 'the input is already a component' : 'the input is not a core wasm module')
  }
  const r = new Reader(bytes, 8)
  const sections = []
  while (r.pos < r.end) {
    const id = r.byte()
    sections.push({ id, body: r.take(r.u32()) })
  }
  const customs = sections.filter((s) => s.id === CUSTOM).map((s) => new Reader(s.body).name())
  const read = (id, one) => {
    const s = sections.find((s) => s.id === id)
    if (!s) return []
    const sr = new Reader(s.body)
    return sr.vec(() => one(sr))
  }
  const types = read(TYPE, (r) => {
    if (r.byte() !== 0x60) throw new ApheresisError('unsupported type in the wasm module (only plain function types are)')
    const val = () => VALTYPES[r.byte()] ?? 'unknown'
    return { params: r.vec(val), results: r.vec(val) }
  })
  const typeAt = (index) => {
    if (!types[index]) throw new ApheresisError('malformed wasm module: a function has no type')
    return types[index]
  }
  const kindOf = (kind) => {
    if (!KINDS[kind]) throw new ApheresisError(`malformed wasm module: unknown import or export kind ${kind}`)
    return KINDS[kind]
  }
  const imports = read(IMPORT, (r) => {
    const module = r.name()
    const name = r.name()
    const kind = r.byte()
    kindOf(kind)
    const start = r.pos
    let type = null
    if (kind === 0) type = typeAt(r.u32())
    else if (kind === 1) { r.byte(); r.limits() }
    else if (kind === 2) r.limits()
    else if (kind === 3) { r.byte(); r.byte() }
    else { r.byte(); r.u32() }
    return { module, name, kind: KINDS[kind], type, tail: [kind, ...r.bytes.subarray(start, r.pos)] }
  })
  const funcs = [...imports.filter((i) => i.kind === 'func').map((i) => i.type), ...read(FUNCTION, (r) => typeAt(r.u32()))]
  const exports = read(EXPORT, (r) => {
    const name = r.name()
    const kind = r.byte()
    const index = r.u32()
    if (kindOf(kind) === 'func' && !funcs[index]) throw new ApheresisError(`malformed wasm module: export \`${name}\` is function ${index}, which doesn't exist`)
    return { name, kind: KINDS[kind], index, type: kind === 0 ? funcs[index] : null }
  })
  return { sections, customs, imports, exports }
}

/** Write a parsed module back out with its (possibly edited) imports and exports. */
export function encodeModule({ sections, imports, exports }) {
  const parts = [Uint8Array.from(MAGIC)]
  for (const { id, body } of sections) {
    let out = body
    if (id === IMPORT) out = Uint8Array.from([...uleb(imports.length), ...imports.flatMap((i) => [...encodeName(i.module), ...encodeName(i.name), ...i.tail])])
    if (id === EXPORT) out = Uint8Array.from([...uleb(exports.length), ...exports.flatMap((e) => [...encodeName(e.name), KINDS.indexOf(e.kind), ...uleb(e.index)])])
    parts.push(Uint8Array.from([id, ...uleb(out.length)]), out)
  }
  return Buffer.concat(parts)
}
