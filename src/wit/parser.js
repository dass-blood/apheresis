import { Lexer, claim, describe } from './lexer.js'

export const PRIMITIVES = new Set([
  'bool', 's8', 's16', 's32', 's64', 'u8', 'u16', 'u32', 'u64', 'f32', 'f64', 'char', 'string',
])

/**
 * Parse one WIT file into a syntax tree. Names are left as written; resolve.js
 * turns them into references.
 */
export function parseWit(text, file = '<wit>') {
  return new Parser({ file, text }).file()
}

class Parser {
  constructor(source) {
    this.source = source
    this.lex = new Lexer(source)
  }

  file() {
    const { lex } = this
    const out = { source: this.source, package: null, items: [], nested: [] }
    while (lex.peek().type !== 'eof') {
      const docs = lex.takeDocs()
      const gate = this.gates()
      if (lex.at('package')) {
        const at = lex.next().start
        const id = this.packageId()
        if (lex.eat('{')) {
          const items = []
          while (!lex.eat('}')) this.topItem(items)
          out.nested.push({ package: { ...id, at }, items })
        } else {
          lex.expect(';')
          if (out.package) throw lex.error('a file can only declare one package', at)
          out.package = { ...id, docs, at }
        }
      } else this.topItem(out.items, docs, gate)
    }
    return out
  }

  topItem(items, docs = this.lex.takeDocs(), gate = this.gates()) {
    const { lex } = this
    const at = lex.peek().start
    let item
    if (lex.eat('interface')) item = { kind: 'interface', name: lex.id('an interface name'), ...this.interfaceBody() }
    else if (lex.eat('world')) item = { kind: 'world', name: lex.id('a world name'), ...this.worldBody() }
    else if (lex.eat('use')) {
      const path = this.usePath()
      item = { kind: 'use', path, name: lex.eat('as') ? lex.id() : path.name }
      lex.expect(';')
    } else throw lex.error(`expected \`interface\`, \`world\`, \`use\` or \`package\`, found ${describe(lex.peek())}`)
    if (!gate.unstable) items.push({ ...item, docs, at })
  }

  /** `@since`, `@unstable` and `@deprecated`. Unstable items are dropped, as wasm-tools does by default. */
  gates() {
    const { lex } = this
    const gate = { unstable: false }
    while (lex.eat('@')) {
      const name = lex.id('an attribute name')
      if (!['since', 'unstable', 'deprecated'].includes(name)) throw lex.error(`unknown attribute \`@${name}\``)
      if (name === 'unstable') gate.unstable = true
      lex.expect('(')
      while (!lex.eat(')')) {
        const key = lex.id()
        lex.expect('=')
        if (key === 'version') lex.version()
        else lex.id()
        lex.eat(',')
      }
    }
    return gate
  }

  packageId() {
    const { lex } = this
    const namespace = lex.id('a package namespace')
    lex.expect(':')
    const name = lex.id('a package name')
    const version = lex.eat('@') ? lex.version() : null
    return { namespace, name, version }
  }

  /** `iface` or `ns:pkg/iface@version`. */
  usePath() {
    const { lex } = this
    const at = lex.peek().start
    const first = lex.id('an interface path')
    if (!lex.eat(':')) return { package: null, name: first, at }
    const pkg = lex.id('a package name')
    lex.expect('/')
    const name = lex.id('an interface name')
    const version = lex.eat('@') ? lex.version() : null
    return { package: { namespace: first, name: pkg, version }, name, at }
  }

  interfaceBody() {
    const { lex } = this
    const body = { uses: [], types: [], funcs: [] }
    lex.expect('{')
    while (!lex.eat('}')) {
      const docs = lex.takeDocs()
      const gate = this.gates()
      const at = lex.peek().start
      if (lex.at('use')) {
        const use = this.useTypes()
        if (!gate.unstable) body.uses.push(use)
      } else {
        const type = this.typeDef(docs)
        if (type) {
          if (!gate.unstable) body.types.push(type)
        } else {
          const name = lex.id('a type or function')
          lex.expect(':')
          const func = { name, docs, at, ...this.funcType() }
          lex.expect(';')
          if (!gate.unstable) body.funcs.push(func)
        }
      }
    }
    return body
  }

  worldBody() {
    const { lex } = this
    const body = { uses: [], types: [], includes: [], imports: [], exports: [] }
    lex.expect('{')
    while (!lex.eat('}')) {
      const docs = lex.takeDocs()
      const gate = this.gates()
      const keep = (list, item) => { if (!gate.unstable) list.push(item) }
      if (lex.at('use')) keep(body.uses, this.useTypes())
      else if (lex.at('import') || lex.at('export')) {
        const direction = lex.next().value
        const item = { docs, ...this.externItem() }
        keep(direction === 'import' ? body.imports : body.exports, item)
      } else if (lex.eat('include')) {
        const path = this.usePath()
        const renames = []
        if (lex.eat('with')) {
          lex.expect('{')
          while (!lex.eat('}')) {
            const from = lex.id()
            lex.expect('as')
            renames.push({ from, to: lex.id() })
            if (!lex.at('}')) lex.expect(',')
          }
        } else lex.expect(';')
        keep(body.includes, { path, renames })
      } else {
        const type = this.typeDef(docs)
        if (!type) throw lex.error(`expected a world item, found ${describe(lex.peek())}`)
        keep(body.types, type)
      }
    }
    return body
  }

  externItem() {
    const { lex } = this
    const path = this.usePathOrName()
    if (path.inline) {
      const { name, at } = path
      if (lex.eat('interface')) return { kind: 'inline', name, at, ...this.interfaceBody() }
      const func = this.funcType()
      lex.expect(';')
      return { kind: 'func', name, at, ...func }
    }
    lex.expect(';')
    return { kind: 'interface', path, at: path.at }
  }

  // `name: func(..)`, `name: interface {..}` and `ns:pkg/iface` all start with `id :`.
  usePathOrName() {
    const { lex } = this
    const at = lex.peek().start
    const name = lex.id('an interface or function name')
    if (!lex.eat(':')) return { package: null, name, at }
    if (lex.at('func') || lex.at('interface') || lex.at('async')) return { inline: true, name, at }
    const pkg = lex.id('a package name')
    lex.expect('/')
    const iface = lex.id('an interface name')
    const version = lex.eat('@') ? lex.version() : null
    return { package: { namespace: name, name: pkg, version }, name: iface, at }
  }

  useTypes() {
    const { lex } = this
    lex.expect('use')
    const path = this.usePath()
    lex.expect('.')
    lex.expect('{')
    const names = []
    while (!lex.eat('}')) {
      const at = lex.peek().start
      const name = lex.id('a type name')
      names.push({ name, as: lex.eat('as') ? lex.id() : name, at })
      if (!lex.at('}')) lex.expect(',')
    }
    lex.expect(';')
    return { path, names }
  }

  funcType() {
    const { lex } = this
    const async = lex.eat('async')
    lex.expect('func')
    const params = this.params()
    const result = lex.eat('->') ? this.type() : null
    return { async, params, result }
  }

  params() {
    const { lex } = this
    const params = []
    const taken = new Map()
    lex.expect('(')
    while (!lex.eat(')')) {
      const at = lex.peek().start
      const name = lex.id('a parameter name')
      claim(taken, name, this.source, at)
      lex.expect(':')
      params.push({ name, type: this.type() })
      if (!lex.at(')')) lex.expect(',')
    }
    return params
  }

  typeDef(docs) {
    const { lex } = this
    const at = lex.peek().start
    if (lex.eat('type')) {
      const name = lex.id('a type name')
      lex.expect('=')
      const type = this.type()
      lex.expect(';')
      return { kind: 'alias', name, type, docs, at }
    }
    if (lex.eat('record')) {
      const name = lex.id('a record name')
      const fields = this.members((docs) => {
        const field = lex.id('a field name')
        lex.expect(':')
        return { name: field, type: this.type(), docs }
      })
      return { kind: 'record', name, fields, docs, at }
    }
    if (lex.eat('variant')) {
      const name = lex.id('a variant name')
      const cases = this.members((docs) => {
        const label = lex.id('a case name')
        let type = null
        if (lex.eat('(')) {
          type = this.type()
          lex.expect(')')
        }
        return { name: label, type, docs }
      })
      return { kind: 'variant', name, cases, docs, at }
    }
    for (const kind of ['enum', 'flags']) {
      if (lex.eat(kind)) {
        const name = lex.id('a type name')
        const labels = this.members((docs) => ({ name: lex.id('a name'), docs }))
        return { kind, name, [kind === 'enum' ? 'cases' : 'flags']: labels, docs, at }
      }
    }
    if (lex.eat('resource')) {
      const name = lex.id('a resource name')
      // Not bound, but named, so that skipping a resource can say what went with it.
      const methods = []
      if (lex.eat(';')) return { kind: 'resource', name, methods, docs, at }
      lex.expect('{')
      while (!lex.eat('}')) {
        lex.takeDocs()
        const gate = this.gates()
        let method
        if (lex.eat('constructor')) {
          this.params()
          if (lex.eat('->')) this.type()
          method = { kind: 'constructor', name: 'constructor' }
        } else {
          const id = lex.id('a method name')
          lex.expect(':')
          method = { kind: lex.eat('static') ? 'static' : 'method', name: id }
          this.funcType()
        }
        lex.expect(';')
        if (!gate.unstable) methods.push(method)
      }
      return { kind: 'resource', name, methods, docs, at }
    }
    return null
  }

  members(one) {
    const { lex } = this
    const out = []
    const taken = new Map()
    lex.expect('{')
    while (!lex.eat('}')) {
      const docs = lex.takeDocs()
      this.gates()
      const at = lex.peek().start
      const item = one(docs)
      claim(taken, item.name, this.source, at)
      out.push(item)
      if (!lex.at('}')) lex.expect(',')
    }
    if (!out.length) throw lex.error('expected at least one member')
    return out
  }

  type() {
    const { lex } = this
    const token = lex.peek()
    const at = token.start
    const name = lex.id('a type')
    if (token.escaped) return { kind: 'name', name, at }
    if (PRIMITIVES.has(name)) return { kind: 'prim', name }
    const one = () => {
      lex.expect('<')
      const t = this.type()
      return t
    }
    switch (name) {
      case 'list': {
        const elem = one()
        if (lex.eat(',')) {
          const length = lex.int()
          lex.expect('>')
          return { kind: 'unsupported', what: `fixed-length list \`list<_, ${length}>\``, at }
        }
        lex.expect('>')
        return { kind: 'list', elem }
      }
      case 'option': {
        const elem = one()
        lex.expect('>')
        return { kind: 'option', elem }
      }
      case 'borrow':
      case 'own': {
        one()
        lex.expect('>')
        return { kind: 'unsupported', what: `resource handle \`${name}<_>\``, at }
      }
      case 'result': {
        if (!lex.eat('<')) return { kind: 'result', ok: null, err: null }
        const ok = lex.eat('_') ? null : this.type()
        const err = lex.eat(',') ? this.type() : null
        lex.expect('>')
        return { kind: 'result', ok, err }
      }
      case 'tuple': {
        const types = []
        lex.expect('<')
        while (!lex.eat('>')) {
          types.push(this.type())
          if (!lex.at('>')) lex.expect(',')
        }
        if (!types.length) throw lex.error('a tuple needs at least one type', at)
        return { kind: 'tuple', types }
      }
      case 'stream':
      case 'future':
      case 'map': {
        if (lex.eat('<')) {
          do this.type()
          while (lex.eat(','))
          lex.expect('>')
        }
        return { kind: 'unsupported', what: `\`${name}\``, at }
      }
      case 'error-context':
        return { kind: 'unsupported', what: '`error-context`', at }
    }
    return { kind: 'name', name, at }
  }
}
