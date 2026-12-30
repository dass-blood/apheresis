import { ApheresisError } from './errors.js'
import {
  align, casesOf, discriminantSize, fieldsOf, flagsSize, flatten, layout, payloadOffset, signature, size,
} from './abi.js'
import { camel, exportSymbol, importSymbol, postSymbol, snake } from './names.js'
import { checkExports, children, describeResource, unsupportedFunc, unsupportedType } from './wit/resolve.js'

const BLOOD_PRIM = {
  bool: 'bool', string: 'str', char: 'std.text.Char', f32: 'f32', f64: 'f64',
  u8: 'u8', u16: 'u16', u32: 'u32', u64: 'u64', s8: 'i8', s16: 'i16', s32: 'i32', s64: 'i64',
}
// Same bytes in a Blood slice and in a canonical list, so they move with one memcpy.
const BULK = new Set(['u8', 'u16', 'u32', 'u64', 's8', 's16', 's32', 's64', 'f32', 'f64'])
const CORE = { i32: 'u32', i64: 'u64', f32: 'f32', f64: 'f64' }

/**
 * Turn a resolved world into one Blood source file.
 *
 * `namespace` prefixes everything generated. `guest` is the namespace where the
 * hand-written layers live. Returns `{ code, warnings, layers }`.
 */
export function generate(world, { namespace = 'bindings', guest = 'guest', banner = '' } = {}) {
  checkExports(world)
  return new Generator(world, namespace, guest).run(banner)
}

class Generator {
  constructor(world, base, guest) {
    this.world = world
    this.base = base
    this.guest = guest
    this.abi = `${base}.abi`
    this.warnings = []
    this.helpers = new Map() // `load:<type key>` -> function name
    this.functions = new Set(RUNTIME_FUNCTIONS) // names taken in the abi namespace
    this.bodies = new Map() // function name -> lines, for the ones made here
    this.needed = new Map() // such lines -> what they need
    this.queue = []
    this.bulk = { in: new Set(), out: new Set() }
    this.namespaces = this.#assignNamespaces()
  }

  // ---- names -------------------------------------------------------------

  #assignNamespaces() {
    const ifaces = new Set()
    const visitType = (t) => {
      if (t.owner?.kind === 'interface') visitIface(t.owner)
      children(t).forEach(visitType)
    }
    const visitIface = (iface) => {
      if (ifaces.has(iface)) return
      ifaces.add(iface)
      iface.types.forEach(visitType)
      for (const f of iface.funcs) this.#funcTypes(f).forEach(visitType)
    }
    const imports = [...this.world.imports.values()]
    // What the world spells out comes first and gets the short names.
    for (const e of [...imports.filter((e) => !e.implicit), ...this.world.exports.values()]) {
      e.kind === 'interface' ? visitIface(e.iface) : this.#funcTypes(e.func).forEach(visitType)
    }
    this.world.types.forEach(visitType)
    for (const e of imports) if (e.implicit) visitIface(e.iface)

    const own = (i) => i.pkg.namespace === this.world.pkg.namespace && i.pkg.name === this.world.pkg.name
    const list = [...ifaces]
    const out = new Map([[this.world, this.base]])
    const taken = new Set([this.abi])
    for (const iface of [...list.filter(own), ...list.filter((i) => !own(i))]) {
      const { namespace, name, version } = iface.pkg
      const candidates = [
        snake(iface.name),
        snake(`${namespace}-${name}-${iface.name}`),
        `${snake(`${namespace}-${name}-${iface.name}`)}_${(version ?? '0').replace(/[^0-9A-Za-z]/g, '_')}`,
        `${snake(iface.name)}_`,
      ].map((n) => `${this.base}.${n}`)
      const pick = candidates.find((c) => !taken.has(c))
      if (!pick) throw new ApheresisError(`can't find a free namespace for ${iface.id}`)
      taken.add(pick)
      out.set(iface, pick)
    }
    return out
  }

  #funcTypes = (f) => [...f.params.map((p) => p.type), f.result].filter(Boolean)

  /** `Host` and `Guest` are our services, and Blood insists that `String` is spelled `str`. */
  #typeName(def) {
    const name = camel(def.name)
    return ['Host', 'Guest', 'String'].includes(name) ? `${name}_` : name
  }

  /** A parameter called like a namespace the generated code uses would hide it. */
  #param(name) {
    const id = snake(name)
    return id === 'std' || id === this.base.split('.')[0] ? `${id}__` : id
  }

  /** `want`, or `want_2` and so on if the abi namespace already has that function. */
  #claim(want) {
    let name = want
    for (let i = 2; this.functions.has(name); i++) name = `${want}_${i}`
    this.functions.add(name)
    return name
  }

  /** A prelude name as seen from namespace `ns`, where a WIT type may have taken it. */
  #std(name, ns) {
    const owner = [...this.namespaces].find(([, n]) => n === ns)?.[0]
    return owner?.types.some((d) => d.kind !== 'alias' && this.#typeName(d) === name) ? `std.${name}` : name
  }

  /** Blood spelling of a type as seen from namespace `ns`. */
  ty(t, ns) {
    const std = (name) => this.#std(name, ns)
    const unit = (x) => (x ? this.ty(x, ns) : '()')
    switch (t.kind) {
      case 'prim': return BLOOD_PRIM[t.name]
      case 'list': return `${std('Vec')}<${this.ty(t.elem, ns)}>`
      case 'option': return `${std('Option')}<${this.ty(t.elem, ns)}>`
      case 'result': return `${std('Result')}<${unit(t.ok)}, ${unit(t.err)}>`
      case 'tuple': return t.types.length === 1 ? `(${this.ty(t.types[0], ns)},)` : `(${t.types.map((x) => this.ty(x, ns)).join(', ')})`
    }
    const home = this.namespaces.get(t.owner)
    return home === ns ? this.#typeName(t) : `${home}.${this.#typeName(t)}`
  }

  /** Lists arrive as slices so callers can pass a `Vec`, an array or a view. */
  paramTy(t, ns) {
    return t.kind === 'list' ? `[${this.ty(t.elem, ns)}]` : this.ty(t, ns)
  }

  // ---- whole file ----------------------------------------------------------

  run(banner) {
    const { world } = this
    const sections = []
    const hosts = []
    const raws = []
    const layers = []
    const exports = []

    for (const [owner, ns] of this.namespaces) {
      const lines = []
      for (const def of owner.types) {
        this.#typeDef(def, ns, lines)
        if (def.kind === 'resource') this.warnings.push(`skipped import ${describeResource({ ...def, name: owner === world ? def.name : `${owner.id}#${def.name}` })}: resources can't be bound`)
      }
      const imports = this.#ownedFuncs(world.imports, owner)
      const guests = this.#ownedFuncs(world.exports, owner)

      const usable = imports.filter(({ func, name }) => {
        const why = unsupportedFunc(func)
        if (why) {
          this.warnings.push(`skipped import \`${owner === world ? name : `${owner.id}#${name}`}\`: it uses ${why}`)
          lines.push(`// \`${name}\` is not bound: it uses ${why}.`, '')
        }
        return !why
      })
      if (usable.length) {
        lines.push(...this.#service('Host', usable, ns), ...this.#hostLayer(usable, ns, raws))
        hosts.push(`${ns}.Host.Wit`)
      }
      for (const { func, name } of guests) {
        const why = unsupportedFunc(func)
        if (why) throw new ApheresisError(`can't export \`${name}\` from ${owner.id}: it uses ${why}`)
      }
      if (guests.length) {
        const name = this.#layerName(owner, layers)
        layers.push({ name, service: `${ns}.Guest` })
        lines.push(...this.#service('Guest', guests, ns))
        exports.push(...guests.map((g) => ({ ...g, ns, layer: name })))
      }
      if (lines.length) sections.push({ ns, lines })
    }

    const wrappers = exports.map((e) => this.#export(e, hosts, raws.length > 0))
    const helpers = this.#drain()
    const abi = [`namespace ${this.abi}`, '', ...this.#runtime(raws), ...helpers, ...wrappers].join('\n').trimEnd() + '\n'
    const section = ({ ns, lines }) => `namespace ${ns}\n\n${lines.map((l) => (typeof l === 'function' ? l() : l)).join('\n').trimEnd()}\n`
    const head = [
      ...(banner ? banner.split('\n').map((l) => `// ${l}`.trimEnd()) : []),
      ...(layers.length ? ['//', '// Layers to write by hand:', ...layers.map((l) => `//   pub layer ${l.name}: ${l.service} { .. }`)] : []),
    ].join('\n')
    return { code: `${head ? `${head}\n\n` : ''}${sections.map(section).join('\n')}\n${abi}`, warnings: this.warnings, layers }
  }

  #ownedFuncs(entries, owner) {
    const out = []
    for (const e of entries.values()) {
      if (e.kind === 'func') {
        if (owner === this.world) out.push({ module: null, name: e.name, func: e.func, owner })
      } else if (e.iface === owner) out.push(...e.iface.funcs.map((func) => ({ module: e.name, name: func.name, func, owner })))
    }
    return out
  }

  #layerName(owner, layers) {
    const wanted = owner === this.world
      ? ['World', 'WorldFuncs']
      : [camel(owner.name), camel(`${owner.pkg.namespace}-${owner.pkg.name}-${owner.name}`)]
    const free = wanted.map((n) => `${this.guest}.${n}`).find((n) => !layers.some((l) => l.name === n))
    if (!free) throw new ApheresisError(`two exported interfaces would both need the layer ${this.guest}.${wanted[0]}`)
    return free
  }

  // ---- types and services ----------------------------------------------------

  #typeDef(def, ns, lines) {
    if (def.kind === 'alias') return
    const why = unsupportedType(def)
    if (why) {
      lines.push(def.kind === 'resource' ? `// Not bound: ${describeResource(def)}.` : `// \`${def.name}\` is not bound: it uses ${why}.`, '')
      return
    }
    const name = this.#typeName(def)
    lines.push(...docs(def.docs), `@derive(${[isCopy(def) && 'Copy', 'Eq', 'Show'].filter(Boolean).map((d) => this.#std(d, ns)).join(', ')})`)
    if (def.kind === 'record') {
      lines.push(`pub struct ${name} {`, ...def.fields.flatMap((f) => [...docs(f.docs, 1), `    pub ${snake(f.name)}: ${this.ty(f.type, ns)}`]), '}')
    } else if (def.kind === 'flags') {
      lines.push(`pub struct ${name} {`, ...def.flags.flatMap((f) => [...docs(f.docs, 1), `    pub ${snake(f.name)}: bool = false`]), '}')
    } else {
      lines.push(
        `pub enum ${name} {`,
        ...def.cases.flatMap((c) => [...docs(c.docs, 1), `    ${camel(c.name)}${c.type ? `(${this.ty(c.type, ns)})` : ''}`]),
        '}',
      )
    }
    lines.push('')
  }

  #opHead(func, ns) {
    const params = func.params.map((p) => `${this.#param(p.name)}: ${this.paramTy(p.type, ns)}`).join(', ')
    return `(${params})${func.result ? ` -> ${this.ty(func.result, ns)}` : ''}`
  }

  #service(name, funcs, ns) {
    return [
      `pub service ${name} {`,
      ...funcs.flatMap(({ func, name }) => [...docs(func.docs, 1), `    fn ${snake(name)}${this.#opHead(func, ns)};`]),
      '}',
      '',
    ]
  }

  // ---- imports -----------------------------------------------------------------

  #hostLayer(funcs, ns, raws) {
    const out = []
    for (const { module, name, func } of funcs) {
      const sig = signature(func, 'import')
      const op = importSymbol(module, name).slice('wit_import__'.length)
      raws.push(
        `    fn ${op}(${sig.params.map((t, i) => `a${i}: ${CORE[t]}`).join(', ')})${sig.results.length ? ` -> ${CORE[sig.results[0]]}` : ''} = "${importSymbol(module, name)}"`,
      )
      // Locals end in `_`, which no WIT name can, so parameters never shadow them.
      const b = new Body(this, 'chain_', '_', `${this.abi}.`)
      const params = func.params.map((p) => ({ type: p.type, expr: this.#param(p.name) }))
      let args
      if (sig.spill) {
        const { offsets, size: bytes } = layout(params.map((p) => p.type))
        b.line(`let args_ = chain_.alloc(${bytes})`)
        params.forEach((p, i) => b.store(p.type, plus('args_', offsets[i]), p.expr))
        args = ['args_']
      } else args = params.flatMap((p) => b.lower(p.type, p.expr))
      if (sig.retptr) {
        b.line(`let ret_ = chain_.alloc(${size(func.result)})`)
        args.push('ret_')
      }
      const call = `${this.abi}.Raw.${op}(${args.join(', ')})`
      let result = null
      if (sig.retptr) {
        b.line(call)
        result = this.load(func.result, 'ret_', `${this.abi}.`)
      } else if (func.result) {
        b.line(`let ret_ = ${call}`)
        result = this.lift(func.result, ['ret_'], `${this.abi}.`)
      } else b.line(call)

      const chained = b.lines.some((l) => l.includes('chain_'))
      out.push(`    fn ${snake(name)}${this.#opHead(func, ns)} {`)
      if (chained) out.push(`        let chain_ = ${this.abi}.Chain.new()`)
      out.push(...b.lines.map((l) => `        ${l}`))
      if (chained && result) out.push(`        let out_ = ${result}`, '        chain_.free()', '        out_')
      else if (chained) out.push('        chain_.free()')
      else if (result) out.push(`        ${result}`)
      out.push('    }')
    }
    // The helpers called here are written later, so `run` fills in what they need.
    const head = () => `pub layer Host.Wit: Host needs { ${[`${this.abi}.Raw`, ...this.#needs(out).map((n) => (n === 'Mem' ? `${this.abi}.Mem` : n))].join(', ')} } {`
    return ['/// Calls the component import.', head, ...out, '}', '']
  }

  // ---- exports -----------------------------------------------------------------

  #export({ module, name, func, owner, ns, layer }, hosts, hasRaw) {
    const sig = signature(func, 'export')
    const ident = this.#claim(`${owner === this.world ? 'world' : ns.slice(this.base.length + 1)}_${name.replaceAll('-', '_')}`.replaceAll('r#', ''))
    const b = new Body(this, 'chain', '', '')
    const inputs = sig.params.map((t, i) => `a${i}: ${CORE[t]}`)
    if (sig.spill) {
      const { offsets } = layout(func.params.map((p) => p.type))
      func.params.forEach((p, i) => b.line(`let p${i} = ${this.load(p.type, plus('a0', offsets[i]))}`))
      b.line('Mem.free(a0)')
    } else {
      let at = 0
      func.params.forEach((p, i) => {
        const n = flatten(p.type).length
        b.line(`let p${i} = ${this.lift(p.type, Array.from({ length: n }, (_, k) => `a${at + k}`))}`)
        at += n
      })
    }
    const call = `${ns}.Guest.${snake(name)}(${func.params.map((_, i) => `p${i}`).join(', ')})`
    if (sig.retptr) {
      b.line(`let result = ${call}`, `let ret = area(${size(func.result)})`, 'let chain = Chain.new()')
      b.store(func.result, 'ret', 'result')
      b.line('wr<u32>(ret - 16, chain.head)', 'ret')
    } else if (func.result) {
      b.line(`let result = ${call}`)
      const [flat] = b.lower(func.result, 'result')
      // Nothing with a single flat value owns memory, so the chain stays empty.
      if (b.lines.some((l) => l.includes('mut chain'))) b.lines.splice(-1, 0, 'let chain = Chain.new()')
      b.line(flat)
    } else b.line(call)

    const layers = [...hosts, layer]
    // Everything stays provided even if this function wouldn't miss it: the guest's
    // own layer may ask for `std.Unsafe` too, and has nowhere else to get it.
    const out = [
      `@export("${exportSymbol(module, name)}") pub fn ${ident}(${inputs.join(', ')})${sig.results.length ? ` -> ${CORE[sig.results[0]]}` : ''} {`,
      `    provide { ${[hasRaw && 'Raw', 'Mem', 'std.Unsafe'].filter(Boolean).join(', ')} } {`,
      `        provide { ${layers.join(', ')} } {`,
      ...b.lines.map((l) => `            ${l}`),
      '        }',
      '    }',
      '}',
    ]
    if (sig.retptr) {
      out.push(
        `@export("${postSymbol(module, name)}") pub fn ${this.#claim(`${ident}__post`)}(ret: u32) {`,
        '    provide { Mem, std.Unsafe } { free_area(ret) }',
        '}',
      )
    }
    return [...out, ''].join('\n')
  }

  // ---- marshalling expressions ----------------------------------------------------

  /** Expression reading a `t` at `addr`. Frees the buffers it points to. */
  load(t, addr, q = '') {
    if (t.kind === 'prim') {
      if (t.name === 'bool') return `${q}rd<u8>(${addr}) != 0`
      if (t.name === 'char') return `std.text.Char(${q}rd<u32>(${addr}))`
      if (t.name === 'string') return `${q}lift_str(${q}rd<u32>(${addr}), ${q}rd<u32>(${plus(addr, 4)}))`
      return `${q}rd<${BLOOD_PRIM[t.name]}>(${addr})`
    }
    if (t.kind === 'list') return `${q}${this.helper('lift', t)}(${q}rd<u32>(${addr}), ${q}rd<u32>(${plus(addr, 4)}))`
    return `${q}${this.helper('load', t)}(${addr})`
  }

  /** Expression building a `t` from its flat core values. */
  lift(t, flat, q = '') {
    const [a] = flat
    if (t.kind === 'prim') {
      switch (t.name) {
        case 'bool': return `${a} != 0`
        case 'char': return `std.text.Char(${a})`
        case 'string': return `${q}lift_str(${flat.join(', ')})`
        case 'u32': case 'u64': case 'f32': case 'f64': return a
        default: return `${a}.to_${BLOOD_PRIM[t.name]}()`
      }
    }
    return `${q}${this.helper('lift', t)}(${flat.join(', ')})`
  }

  // ---- helper functions --------------------------------------------------------------

  helper(kind, t) {
    const key = `${kind}:${this.ty(t, this.abi)}`
    let name = this.helpers.get(key)
    if (!name) {
      name = this.#claim(`${kind}_${this.#slug(t)}`)
      this.helpers.set(key, name)
      this.queue.push({ kind, t, name })
    }
    return name
  }

  #slug(t) {
    const s = (x) => (x ? this.#slug(x) : 'unit')
    switch (t.kind) {
      case 'prim': return t.name === 'string' ? 'str' : t.name
      case 'list': case 'option': return `${t.kind}_${s(t.elem)}`
      case 'result': return `result_${s(t.ok)}_${s(t.err)}`
      case 'tuple': return `tuple_${t.types.map(s).join('_')}`
    }
    const ns = this.namespaces.get(t.owner).slice(this.base.length + 1).replaceAll('r#', '')
    return [ns, t.name.toLowerCase().replaceAll('-', '_')].filter(Boolean).join('_')
  }

  /** What a body has to list under `needs`, going by the functions it calls. */
  #needs(lines) {
    if (this.needed.has(lines)) return this.needed.get(lines)
    const found = new Set()
    for (const line of lines) {
      if (/\bMem\./.test(line)) found.add('Mem')
      for (const [, name] of line.matchAll(/(?<!\bRaw\.)\b(\w+)[(<]/g)) {
        const body = this.bodies.get(name)
        for (const need of RUNTIME_NEEDS.get(name) ?? (body ? this.#needs(body) : [])) found.add(need)
      }
    }
    const needs = ['Mem', 'std.Unsafe'].filter((need) => found.has(need))
    this.needed.set(lines, needs)
    return needs
  }

  #drain() {
    const heads = []
    while (this.queue.length) {
      const { kind, t, name } = this.queue.shift()
      const lines = { load: this.#loadFn, store: this.#storeFn, lift: this.#liftFn, lower: this.#lowerFn }[kind].call(this, t)
      const type = this.ty(t, this.abi)
      const flat = kind === 'lift' || kind === 'lower' ? flatten(t).map((f) => CORE[f]) : []
      const head = {
        load: () => `(p: u32) -> ${type}`,
        store: () => `(p: u32, v: ${type}, mut chain: Chain)`,
        lift: () => (t.kind === 'list' ? `(p: u32, n: u32) -> ${type}` : `(${flat.map((f, i) => `a${i}: ${f}`).join(', ')}) -> ${type}`),
        lower: () => `(v: ${this.paramTy(t, this.abi)}, mut chain: Chain) -> ${flat.length === 1 ? flat[0] : `(${flat.join(', ')})`}`,
      }[kind]()
      this.bodies.set(name, lines)
      heads.push([name, head])
    }
    return heads.flatMap(([name, head]) => {
      const lines = this.bodies.get(name)
      const needs = this.#needs(lines)
      return [`pub fn ${name}${head}${needs.length ? ` needs { ${needs.join(', ')} }` : ''} {`, ...lines.map((l) => `    ${l}`), '}', '']
    })
  }

  /** `T { .. }` or `(..)` from one expression per field. */
  #build(t, exprs) {
    if (t.kind === 'tuple') return exprs.length === 1 ? [`(${exprs[0]},)`] : [`(${exprs.join(', ')})`]
    return [`${this.ty(t, this.abi)} {`, ...t.fields.map((f, i) => `    ${snake(f.name)}: ${exprs[i]},`), '}']
  }

  #flags(t, bits) {
    return [`${this.ty(t, this.abi)} {`, ...t.flags.map((f, i) => `    ${snake(f.name)}: (${bits} & ${2 ** i}) != 0,`), '}']
  }

  #caseName(t, i) {
    if (t.kind === 'option') return ['.None', '.Some'][i]
    if (t.kind === 'result') return ['.Ok', '.Err'][i]
    return `.${camel(t.cases[i].name)}`
  }

  /** `match disc { 0 => .A(..), _ => .Z(..) }`, with out-of-range discriminants trapping. */
  #select(t, disc, payload) {
    const cases = casesOf(t)
    const arms = cases.map((c, i) => {
      const value = c ? `(${payload(c, i)})` : t.kind === 'result' ? '(())' : ''
      return `    ${i === cases.length - 1 ? '_' : i} => ${this.#caseName(t, i)}${value},`
    })
    return [`assert ${disc} < ${cases.length}`, `match ${disc} {`, ...arms, '}']
  }

  #loadFn(t) {
    const fields = fieldsOf(t)
    if (fields) {
      const { offsets } = layout(fields)
      return this.#build(t, fields.map((f, i) => this.load(f, plus('p', offsets[i]))))
    }
    if (t.kind === 'flags') return [`let bits = ${readU32(flagsSize(t.flags.length))}`, ...this.#flags(t, 'bits')]
    const at = plus('p', payloadOffset(t))
    return [`let disc = ${readU32(discriminantSize(casesOf(t).length))}`, ...this.#select(t, 'disc', (c) => this.load(c, at))]
  }

  #liftFn(t) {
    if (t.kind === 'list') return this.#liftList(t)
    const fields = fieldsOf(t)
    if (fields) {
      let at = 0
      return this.#build(t, fields.map((f) => {
        const n = flatten(f).length
        const e = this.lift(f, Array.from({ length: n }, (_, k) => `a${at + k}`))
        at += n
        return e
      }))
    }
    if (t.kind === 'flags') return this.#flags(t, 'a0')
    const joined = flatten(t).slice(1)
    return this.#select(t, 'a0', (c) => this.lift(c, flatten(c).map((want, i) => narrow(`a${i + 1}`, joined[i], want))))
  }

  #liftList(t) {
    const { elem } = t
    if (elem.kind === 'prim' && BULK.has(elem.name)) {
      this.bulk.in.add(elem.name)
      const blood = BLOOD_PRIM[elem.name]
      const zeroed = blood === 'u8' ? 'std.Vec.zeroed_u8(n.to_u64())' : `Vec.filled(n.to_u64(), ${blood[0] === 'f' ? '0.0' : '0'})`
      return [
        `let v: Vec<${blood}> = ${zeroed}`,
        'if n > 0 {',
        `    let _ = Mem.in_${blood}(mut v.view_of_mut(), p, n * ${size(elem)})`,
        '    Mem.free(p)',
        '}',
        'v',
      ]
    }
    return [
      `let v: Vec<${this.ty(elem, this.abi)}> = Vec.with_capacity(n.to_u64())`,
      `for i in 0..n { v.push(${this.load(elem, `p + i * ${size(elem)}`)}) }`,
      'if n > 0 { Mem.free(p) }',
      'v',
    ]
  }

  #storeFn(t) {
    const b = new Body(this, 'chain', '', '')
    const fields = fieldsOf(t)
    if (fields) {
      const { offsets } = layout(fields)
      fields.forEach((f, i) => b.store(f, plus('p', offsets[i]), member(t, 'v', i)))
      return b.lines
    }
    if (t.kind === 'flags') {
      const bytes = flagsSize(t.flags.length)
      b.line(`wr<u${bytes * 8}>(p, ${bytes === 4 ? packFlags(t, 'v') : `(${packFlags(t, 'v')}).to_u${bytes * 8}()`})`)
      return b.lines
    }
    const at = plus('p', payloadOffset(t))
    const disc = discType(t)
    b.line('match v {')
    casesOf(t).forEach((c, i) => {
      const arm = new Body(this, 'chain', '', '')
      arm.line(`wr<${disc}>(p, ${i})`)
      if (c) arm.store(c, at, 'x')
      b.line(`    ${this.#caseName(t, i)}${c ? '(x)' : t.kind === 'result' ? '(_)' : ''} => {`, ...arm.lines.map((l) => `        ${l}`), '    }')
    })
    b.line('}')
    return b.lines
  }

  #lowerFn(t) {
    const b = new Body(this, 'chain', '', '')
    if (t.kind === 'list') return this.#lowerList(t)
    const fields = fieldsOf(t)
    const done = (flat) => [...b.lines, flat.length === 1 ? flat[0] : `(${flat.join(', ')})`]
    if (fields) return done(fields.flatMap((f, i) => b.lower(f, member(t, 'v', i))))
    if (t.kind === 'flags') return [packFlags(t, 'v')]
    const [, ...joined] = flatten(t)
    b.line('let disc: u32 = 0', ...joined.map((f, i) => `let f${i}: ${CORE[f]} = ${f[0] === 'f' ? '0.0' : '0'}`), 'match v {')
    casesOf(t).forEach((c, i) => {
      const arm = new Body(this, 'chain', '', '')
      arm.line(`disc = ${i}`)
      if (c) {
        const have = flatten(c)
        arm.lower(c, 'x').forEach((e, k) => arm.line(`f${k} = ${widen(e, have[k], joined[k])}`))
      }
      b.line(`    ${this.#caseName(t, i)}${c ? '(x)' : t.kind === 'result' ? '(_)' : ''} => {`, ...arm.lines.map((l) => `        ${l}`), '    }')
    })
    b.line('}')
    return done(['disc', ...joined.map((_, i) => `f${i}`)])
  }

  #lowerList(t) {
    const { elem } = t
    const head = ['let n = v.len().to_u32()', `if n == 0 { return (${align(elem)}, 0) }`, `let p = chain.alloc(n * ${size(elem)})`]
    if (elem.kind === 'prim' && BULK.has(elem.name)) {
      this.bulk.out.add(elem.name)
      return [...head, `let _ = Mem.out_${BLOOD_PRIM[elem.name]}(p, v, n * ${size(elem)})`, '(p, n)']
    }
    const b = new Body(this, 'chain', '', '')
    b.store(elem, 'at', 'v[i.to_u64()]')
    return [...head, 'for i in 0..n {', `    let at = p + i * ${size(elem)}`, ...b.lines.map((l) => `    ${l}`), '}', '(p, n)']
  }

  // ---- fixed runtime --------------------------------------------------------------------

  #runtime(raws) {
    const slice = (dir) => [...this.bulk[dir]].filter((n) => n !== 'u8').map((n) => BLOOD_PRIM[n])
    return [
      '/// The C allocator and memcpy that Blood already links into wasm32 modules.',
      'pub extern service Mem {',
      '    fn malloc(n: u32) -> u32 = "malloc"',
      '    fn realloc(p: u32, n: u32) -> u32 = "realloc"',
      '    fn free(p: u32) = "free"',
      ...['u8', ...slice('in')].map((t) => `    fn in_${t}(@ptr mut dst: [${t}], src: u32, bytes: u32) -> u32 = "memcpy"`),
      ...['u8', ...slice('out')].map((t) => `    fn out_${t}(dst: u32, @ptr src: [${t}], bytes: u32) -> u32 = "memcpy"`),
      '}',
      '',
      ...(raws.length ? ['/// Core imports, renamed by `apheresis componentize`.', 'pub extern service Raw {', ...raws, '}', ''] : []),
      RUNTIME,
    ]
  }
}

/** Accumulates statements for one function body. */
class Body {
  constructor(gen, chain, suffix, q) {
    Object.assign(this, { gen, chain, suffix, q, lines: [], temps: 0 })
  }

  line(...lines) {
    this.lines.push(...lines)
  }

  #temps(n) {
    return Array.from({ length: n }, () => `t${this.temps++}${this.suffix}`)
  }

  /** Emit what it takes to flatten `expr`; returns one expression per core value. */
  lower(t, expr) {
    if (t.kind === 'prim' && t.name !== 'string') {
      switch (t.name) {
        case 'bool': return [`${this.q}bit(${expr})`]
        case 'char': return [`${expr} + 0`]
        case 'u32': case 'u64': case 'f32': case 'f64': return [expr]
        case 's64': return [`${expr}.to_u64()`]
        case 's8': case 's16': return [`${expr}.to_i32().to_u32()`]
        default: return [`${expr}.to_u32()`]
      }
    }
    const fn = t.kind === 'prim' ? 'lower_str' : this.gen.helper('lower', t)
    const temps = this.#temps(flatten(t).length)
    this.line(`let ${temps.length === 1 ? temps[0] : `(${temps.join(', ')})`} = ${this.q}${fn}(${expr}, mut ${this.chain})`)
    return temps
  }

  /** Emit what it takes to write `expr` at `addr`. */
  store(t, addr, expr) {
    const { q } = this
    if (t.kind === 'prim' && t.name !== 'string') {
      if (t.name === 'bool') this.line(`${q}wr<u8>(${addr}, ${q}bit(${expr}).to_u8())`)
      else if (t.name === 'char') this.line(`${q}wr<u32>(${addr}, ${expr} + 0)`)
      else this.line(`${q}wr<${BLOOD_PRIM[t.name]}>(${addr}, ${expr})`)
    } else if (t.kind === 'prim' || t.kind === 'list') {
      const [p, n] = this.lower(t, expr)
      this.line(`${q}wr<u32>(${addr}, ${p})`, `${q}wr<u32>(${plus(addr, 4)}, ${n})`)
    } else this.line(`${q}${this.gen.helper('store', t)}(${addr}, ${expr}, mut ${this.chain})`)
  }
}

const RUNTIME = `pub fn rd<T: std.Copy>(p: u32) -> T needs { std.Unsafe } { std.ffi.Ptr.from_raw<T>(p.to_u64()).read() }

pub fn wr<T: std.Copy>(p: u32, move x: T) needs { std.Unsafe } { std.ffi.MutPtr.from_raw<T>(p.to_u64()).write(x) }

pub fn bit(b: bool) -> u32 { if b { 1 } else { 0 } }

/// Buffers handed to the other side of a call, linked through a 16-byte header
/// in front of each one so they can be freed without knowing their types.
@derive(Copy)
pub struct Chain { pub head: u32 }

pub fn Chain.new() -> Chain { Chain { head: 0 } }

pub fn Chain.alloc(mut c: Chain, size: u32) -> u32 needs { Mem, std.Unsafe } {
    let p = area(size)
    wr<u32>(p - 16, c.head)
    c.head = p - 16
    p
}

pub fn Chain.free(mut c: Chain) needs { Mem, std.Unsafe } {
    while c.head != 0 {
        let next = rd<u32>(c.head)
        Mem.free(c.head)
        c.head = next
    }
}

/// A result area. Its header points at the chain of buffers it refers to.
pub fn area(size: u32) -> u32 needs { Mem } {
    let p = Mem.malloc(size + 16)
    assert p != 0
    p + 16
}

pub fn free_area(p: u32) needs { Mem, std.Unsafe } {
    let chain = Chain { head: rd<u32>(p - 16) }
    chain.free()
    Mem.free(p - 16)
}

/// Copies a string out of linear memory and frees the original.
pub fn lift_str(p: u32, n: u32) -> str needs { Mem } {
    if n == 0 { return "" }
    let v = std.Vec.zeroed_u8(n.to_u64())
    let _ = Mem.in_u8(mut v.view_of_mut(), p, n)
    Mem.free(p)
    let .Ok(s) = try std.bytes.Bytes.into_str(std.bytes.Bytes.from_vec(move v)) else { assert false; return "" }
    s
}

pub fn lower_str(s: str, mut chain: Chain) -> (u32, u32) needs { Mem, std.Unsafe } {
    let n = s.len().to_u32()
    if n == 0 { return (1, 0) }
    let p = chain.alloc(n)
    let _ = Mem.out_u8(p, s, n)
    (p, n)
}

/// Hosts allocate through this before writing strings, lists or spilled arguments.
@export("cabi_realloc") pub fn cabi_realloc(old: u32, old_size: u32, align: u32, size: u32) -> u32 {
    provide { Mem } {
        if size == 0 {
            if old_size > 0 { Mem.free(old) }
            return align
        }
        let p = if old_size == 0 { Mem.malloc(size) } else { Mem.realloc(old, size) }
        assert p != 0
        assert (p & (align - 1)) == 0
        p
    }
}
`

const RUNTIME_FUNCTIONS = [...RUNTIME.matchAll(/\bpub fn (\w+)[<(]/g)].map((m) => m[1])

// `Chain.alloc` is called as `chain.alloc(..)`, so only the last part of a name counts.
const RUNTIME_NEEDS = new Map([...RUNTIME.matchAll(/\bpub fn (?:\w+\.)?(\w+)[<(][^\n]*? needs \{ ([^}]*) \}/g)].map(([, name, needs]) => [name, needs.split(', ')]))

const docs = (lines, depth = 0) => (lines ?? []).map((l) => `${'    '.repeat(depth)}/// ${l}`.trimEnd())

const plus = (addr, n) => (n ? `${addr} + ${n}` : addr)

/** Blood has no `to_u32` on something that already is a `u32`. */
const readU32 = (bytes) => `rd<u${bytes * 8}>(p)${bytes === 4 ? '' : '.to_u32()'}`

const discType = (t) => `u${discriminantSize(casesOf(t).length) * 8}`

const member = (t, v, i) => (t.kind === 'tuple' ? `${v}.${i}` : `${v}.${snake(t.fields[i].name)}`)

const packFlags = (t, v) => t.flags.map((f, i) => `${i ? `(bit(${v}.${snake(f.name)}) << ${i})` : `bit(${v}.${snake(f.name)})`}`).join(' | ')

/** Bits of a joined slot back to the type a case expects. */
function narrow(expr, from, to) {
  if (from === to) return expr
  if (from === 'i32') return `std.f32.from_bits(${expr})`
  if (to === 'i32') return `${expr}.to_u32()`
  if (to === 'f32') return `std.f32.from_bits(${expr}.to_u32())`
  return `std.f64.from_bits(${expr})`
}

/** The reverse of `narrow`. */
function widen(expr, from, to) {
  if (from === to) return expr
  if (from === 'f64') return `std.f64.to_bits(${expr})`
  const bits = from === 'f32' ? `std.f32.to_bits(${expr})` : /^[\w.]+$/.test(expr) ? expr : `(${expr})`
  return to === 'i64' ? `${bits}.to_u64()` : bits
}

/** Whether Blood can treat the type as plain bits. */
export function isCopy(t) {
  if (!t) return true
  if (t.kind === 'list' || (t.kind === 'prim' && t.name === 'string')) return false
  return children(t).every(isCopy)
}
