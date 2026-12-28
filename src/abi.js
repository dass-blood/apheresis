// Canonical ABI layout rules: size, alignment, flattening and core signatures.
// https://github.com/WebAssembly/component-model/blob/main/design/mvp/CanonicalABI.md

export const MAX_FLAT_PARAMS = 16
export const MAX_FLAT_RESULTS = 1

const PRIM = {
  bool: [1, 'i32'], u8: [1, 'i32'], s8: [1, 'i32'], u16: [2, 'i32'], s16: [2, 'i32'],
  u32: [4, 'i32'], s32: [4, 'i32'], char: [4, 'i32'], f32: [4, 'f32'],
  u64: [8, 'i64'], s64: [8, 'i64'], f64: [8, 'f64'],
}

const alignTo = (n, a) => Math.ceil(n / a) * a

/** Fields of anything laid out like a record, else null. */
export function fieldsOf(t) {
  if (t.kind === 'record') return t.fields.map((f) => f.type)
  if (t.kind === 'tuple') return t.types
  return null
}

/** Payload type (or null) per case of anything laid out like a variant, else null. */
export function casesOf(t) {
  if (t.kind === 'variant' || t.kind === 'enum') return t.cases.map((c) => c.type)
  if (t.kind === 'option') return [null, t.elem]
  if (t.kind === 'result') return [t.ok, t.err]
  return null
}

export const discriminantSize = (count) => (count <= 1 << 8 ? 1 : count <= 1 << 16 ? 2 : 4)

export const flagsSize = (count) => (count <= 8 ? 1 : count <= 16 ? 2 : 4)

export function align(t) {
  if (t.kind === 'list' || t.name === 'string' && t.kind === 'prim') return 4
  if (t.kind === 'prim') return PRIM[t.name][0]
  if (t.kind === 'flags') return flagsSize(t.flags.length)
  const fields = fieldsOf(t)
  if (fields) return Math.max(1, ...fields.map(align))
  const cases = casesOf(t)
  return Math.max(discriminantSize(cases.length), ...cases.filter(Boolean).map(align))
}

export function size(t) {
  if (t.kind === 'list' || t.name === 'string' && t.kind === 'prim') return 8
  if (t.kind === 'prim') return PRIM[t.name][0]
  if (t.kind === 'flags') return flagsSize(t.flags.length)
  const fields = fieldsOf(t)
  if (fields) return layout(fields).size
  const cases = casesOf(t)
  const payload = Math.max(0, ...cases.filter(Boolean).map(size))
  return alignTo(payloadOffset(t) + payload, align(t))
}

/** Byte offset of each field plus the size and alignment of the whole. */
export function layout(types) {
  let end = 0
  let max = 1
  const offsets = types.map((t) => {
    const a = align(t)
    max = Math.max(max, a)
    const at = alignTo(end, a)
    end = at + size(t)
    return at
  })
  return { offsets, size: alignTo(end, max), align: max }
}

export function payloadOffset(t) {
  const cases = casesOf(t)
  return alignTo(discriminantSize(cases.length), Math.max(1, ...cases.filter(Boolean).map(align)))
}

export function flatten(t) {
  if (t.kind === 'list' || t.name === 'string' && t.kind === 'prim') return ['i32', 'i32']
  if (t.kind === 'prim') return [PRIM[t.name][1]]
  if (t.kind === 'flags') return ['i32']
  const fields = fieldsOf(t)
  if (fields) return fields.flatMap(flatten)
  const joined = []
  for (const c of casesOf(t)) {
    if (c) flatten(c).forEach((f, i) => (joined[i] = joined[i] ? join(joined[i], f) : f))
  }
  return ['i32', ...joined]
}

function join(a, b) {
  if (a === b) return a
  return [a, b].every((x) => x === 'i32' || x === 'f32') ? 'i32' : 'i64'
}

/**
 * Core wasm shape of a function. `spill` means the parameters travel in
 * memory behind one pointer; `retptr` means the result does.
 */
export function signature(func, direction) {
  const flatParams = func.params.flatMap((p) => flatten(p.type))
  const flatResult = func.result ? flatten(func.result) : []
  const spill = flatParams.length > MAX_FLAT_PARAMS
  const retptr = flatResult.length > MAX_FLAT_RESULTS
  const params = spill ? ['i32'] : flatParams
  if (direction === 'import') return { spill, retptr, params: retptr ? [...params, 'i32'] : params, results: retptr ? [] : flatResult }
  return { spill, retptr, params, results: retptr ? ['i32'] : flatResult }
}
