import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { ApheresisError, WitError } from '../errors.js'
import { claim } from './lexer.js'
import { parseWit } from './parser.js'

/**
 * Load a `.wit` file, or a directory laid out the way wasm-tools expects:
 * `*.wit` for the root package and `deps/` holding one file or folder per
 * dependency. Returns `{ root, packages }`.
 */
export function loadWit(path) {
  if (!existsSync(path)) throw new ApheresisError(`${path}: no such file or directory`)
  if (!statSync(path).isDirectory()) return resolvePackages([[parseFile(path)]])
  const groups = [witFiles(path)]
  if (!groups[0].length) throw new ApheresisError(`${path}: no .wit files here`)
  const deps = join(path, 'deps')
  if (existsSync(deps)) {
    for (const entry of readdirSync(deps).sort()) {
      const full = join(deps, entry)
      if (statSync(full).isDirectory()) groups.push(witFiles(full))
      else if (entry.endsWith('.wit')) groups.push([parseFile(full)])
    }
  }
  return resolvePackages(groups.filter((g) => g.length))
}

export function loadWitSource(text, file = '<wit>') {
  return resolvePackages([[parseWit(text, file)]])
}

const parseFile = (path) => parseWit(readFileSync(path, 'utf8'), path)
const witFiles = (dir) =>
  readdirSync(dir).filter((f) => f.endsWith('.wit') && !statSync(join(dir, f)).isDirectory()).sort().map((f) => parseFile(join(dir, f)))

export const packageKey = ({ namespace, name, version }) => `${namespace}:${name}${version ? `@${version}` : ''}`

function resolvePackages(groups) {
  const packages = new Map()
  let root = null
  const add = (id, source, items) => {
    const key = packageKey(id)
    let pkg = packages.get(key)
    if (!pkg) packages.set(key, (pkg = { id, key, items: new Map() }))
    // `use` at file scope only names things for that file.
    const scope = new Map()
    for (const item of items) {
      if (item.kind === 'use') {
        scope.set(item.name, item.path)
        continue
      }
      if (pkg.items.has(item.name)) throw new WitError(`\`${item.name}\` is already defined in ${key}`, source, item.at)
      pkg.items.set(item.name, { ...item, pkg, source, scope })
    }
    return pkg
  }
  for (const files of groups) {
    const header = files.find((f) => f.package)
    const main = header && packageKey(header.package)
    for (const file of files) {
      if (file.package && packageKey(file.package) !== main) {
        throw new WitError(`this file declares ${packageKey(file.package)}, but its folder is ${main}`, file.source, file.package.at)
      }
      for (const { package: id, items } of file.nested) add(id, file.source, items)
      if (!file.items.length && !file.package) continue
      if (!header) throw new WitError('no `package` declaration', file.source, 0)
      const pkg = add(header.package, file.source, file.items)
      if (files === groups[0]) root = pkg
    }
  }
  if (!root) {
    throw new ApheresisError(packages.size ? 'the WIT input only has nested packages; it needs a `package ns:name;` line of its own' : 'the WIT input is empty')
  }
  return new Resolver(packages, root)
}

class Resolver {
  #interfaces = new Map()

  constructor(packages, root) {
    this.packages = packages
    this.root = root
  }

  worldNames() {
    return [...this.root.items.values()].filter((i) => i.kind === 'world').map((i) => i.name)
  }

  /** Resolve a world by name, or the only one when `name` is omitted. */
  world(name) {
    const names = this.worldNames()
    if (!name) {
      if (names.length !== 1) {
        throw new ApheresisError(
          names.length ? `${this.root.key} has several worlds, pick one with --world: ${names.join(', ')}` : `${this.root.key} has no world`,
        )
      }
      name = names[0]
    }
    const item = this.root.items.get(name)
    if (item?.kind !== 'world') throw new ApheresisError(`${this.root.key} has no world \`${name}\` (found: ${names.join(', ') || 'none'})`)
    return this.#world(item, [])
  }

  #world(item, stack) {
    if (stack.includes(item)) throw new WitError(`world \`${item.name}\` includes itself`, item.source, item.at)
    const world = {
      kind: 'world', name: item.name, pkg: item.pkg.id, id: qualify(item.pkg.id, item.name), docs: item.docs,
      imports: new Map(), exports: new Map(), types: [], uses: new Set(), typeNames: new Map(),
    }
    // Plain names in use. Types live on the import side.
    const taken = { imports: new Map(), exports: new Map() }
    for (const include of item.includes) this.#include(include, world, taken, item, stack)
    const scope = this.#typeScope(item, world, taken.imports)
    for (const [name, def] of scope) world.typeNames.set(name, def)
    for (const direction of ['imports', 'exports']) {
      const add = (entry, at) => this.#addExtern(world[direction], taken[direction], entry, item.source, at)
      for (const ext of item[direction]) {
        if (ext.kind === 'interface') {
          const iface = this.#interface(this.#lookup(ext.path, item, 'interface'))
          add({ kind: 'interface', name: iface.id, iface }, ext.at)
        } else if (ext.kind === 'inline') {
          const iface = this.#buildInterface({ ...ext, pkg: item.pkg, source: item.source, scope: item.scope }, ext.name, true)
          add({ kind: 'interface', name: ext.name, iface }, ext.at)
        } else {
          add({ kind: 'func', name: ext.name, func: this.#func(ext, scope, item) }, ext.at)
        }
      }
    }
    this.#addUsed(world, item)
    return world
  }

  /**
   * Bring in the interfaces that others take types from, as wasm-tools does: they
   * are imports, unless an exported interface uses one the world exports as well.
   */
  #addUsed(world, item) {
    const { imports, exports } = world
    const seen = new Set()
    const need = (iface, exporter) => {
      if (exporter && exports.has(iface.id)) {
        throw new WitError(
          `world \`${world.name}\` exports ${iface.id}, but its export ${exporter.id} gets types from there through an interface that isn't exported; export that one too`,
          item.source, item.at,
        )
      }
      if (seen.has(iface)) return
      seen.add(iface)
      for (const from of iface.uses) need(from, exporter)
      if (!imports.has(iface.id)) imports.set(iface.id, { kind: 'interface', name: iface.id, iface, implicit: true })
    }
    for (const { iface } of exports.values()) {
      for (const from of iface?.uses ?? []) if (!exports.has(from.id)) need(from, iface)
    }
    seen.clear()
    for (const from of world.uses) need(from)
    for (const { iface } of [...imports.values()]) for (const from of iface?.uses ?? []) need(from)
  }

  /** Copy another world into `world`. `with` renames plain names, never `ns:pkg/iface`. */
  #include({ path, renames }, world, taken, item, stack) {
    const target = this.#lookup(path, item, 'world')
    const included = this.#world(target, [...stack, item])
    const unused = new Set(renames.map((r) => r.from))
    const renamed = (name) => {
      unused.delete(name)
      return renames.find((r) => r.from === name)?.to ?? name
    }
    for (const [from, def] of included.typeNames) {
      const name = renamed(from)
      claim(taken.imports, name, item.source, path.at)
      world.typeNames.set(name, def)
      // Every inclusion resolves its own copy, so this one can move in. What
      // the other world got through `use` stays with its interface.
      if (def.owner === included) {
        Object.assign(def, { name, owner: world })
        world.types.push(def)
      }
    }
    for (const direction of ['imports', 'exports']) {
      for (const entry of included[direction].values()) {
        const name = renamed(entry.name)
        // Inline interfaces belong to this inclusion. Keep type owners and
        // generated namespaces in sync with the external name.
        if (entry.iface?.inline) Object.assign(entry.iface, { name, id: name })
        this.#addExtern(world[direction], taken[direction], { ...entry, name }, item.source, path.at)
      }
    }
    for (const name of unused) throw new WitError(`world \`${target.name}\` has no \`${name}\` to rename`, item.source, path.at)
  }

  #addExtern(map, taken, entry, source, at) {
    if (entry.name.includes(':')) {
      // Importing the same interface twice, usually through an include, is fine.
      const old = map.get(entry.name)
      if (old && (!old.implicit || entry.implicit)) return
      map.delete(entry.name)
    } else claim(taken, entry.name, source, at)
    map.set(entry.name, entry)
  }

  #lookup(path, from, kind) {
    let pkg = from.pkg
    let { name } = path
    if (path.package) pkg = this.#package(path.package, from.source, path.at)
    else if (!pkg.items.has(name) && from.scope.has(name)) return this.#lookup(from.scope.get(name), { ...from, scope: new Map() }, kind)
    const item = pkg.items.get(name)
    if (item?.kind !== kind) throw new WitError(`no ${kind} \`${name}\` in ${pkg.key}`, from.source, path.at)
    return item
  }

  #package(id, source, at) {
    const exact = this.packages.get(packageKey(id))
    if (exact) return exact
    const hint = id.version ? '' : ' (dependencies with a version must be named with it)'
    throw new WitError(`package ${packageKey(id)} was not found; put it in \`deps/\`${hint}`, source, at)
  }

  #interface(item) {
    const id = qualify(item.pkg.id, item.name)
    const done = this.#interfaces.get(id)
    if (done === null) throw new WitError(`interface \`${item.name}\` depends on itself`, item.source, item.at)
    if (done) return done
    this.#interfaces.set(id, null)
    const iface = this.#buildInterface(item, id, false)
    this.#interfaces.set(id, iface)
    return iface
  }

  #buildInterface(item, id, inline) {
    const iface = { kind: 'interface', name: item.name, id, pkg: item.pkg.id, inline, docs: item.docs, types: [], uses: new Set(), funcs: [] }
    const taken = new Map()
    const scope = this.#typeScope(item, iface, taken)
    for (const f of item.funcs) {
      claim(taken, f.name, item.source, f.at)
      iface.funcs.push(this.#func(f, scope, item))
    }
    return iface
  }

  /** Bind every type name visible in `item`, resolving definitions in dependency order. */
  #typeScope(item, owner, taken) {
    const scope = new Map()
    for (const use of item.uses) {
      const from = this.#interface(this.#lookup(use.path, item, 'interface'))
      if (use.names.length) owner.uses.add(from)
      for (const { name, as, at } of use.names) {
        const def = from.scope.get(name)
        if (!def) throw new WitError(`${from.id} has no type \`${name}\``, item.source, at)
        claim(taken, as, item.source, at)
        scope.set(as, def)
      }
    }
    const pending = new Map()
    for (const t of item.types) {
      claim(taken, t.name, item.source, t.at)
      pending.set(t.name, t)
    }
    const active = new Set()
    const define = (name, at) => {
      if (scope.has(name)) return scope.get(name)
      const t = pending.get(name)
      if (!t) throw new WitError(`unknown type \`${name}\``, item.source, at)
      if (active.has(name)) throw new WitError(`type \`${name}\` contains itself, which WIT doesn't allow`, item.source, t.at)
      active.add(name)
      const def = { kind: t.kind, name, owner, docs: t.docs }
      const type = (x) => this.#type(x, define)
      if (t.kind === 'alias') def.type = type(t.type)
      if (t.kind === 'record') def.fields = t.fields.map((f) => ({ ...f, type: type(f.type) }))
      if (t.kind === 'variant') def.cases = t.cases.map((c) => ({ ...c, type: c.type && type(c.type) }))
      if (t.kind === 'enum') def.cases = t.cases.map((c) => ({ ...c, type: null }))
      if (t.kind === 'resource') def.methods = t.methods
      if (t.kind === 'flags') {
        def.flags = t.flags
        if (t.flags.length > 32) throw new WitError(`flags \`${name}\` has more than 32 members`, item.source, t.at)
      }
      active.delete(name)
      scope.set(name, def)
      owner.types.push(def)
      return def
    }
    for (const [name, t] of pending) define(name, t.at)
    owner.scope = scope
    return scope
  }

  #func(f, scope, item) {
    const lookup = (name, at) => {
      const def = scope.get(name)
      if (!def) throw new WitError(`unknown type \`${name}\``, item.source, at)
      return def
    }
    const params = f.params.map((p) => ({ name: p.name, type: this.#type(p.type, lookup) }))
    return { name: f.name, docs: f.docs, async: f.async, params, result: f.result && this.#type(f.result, lookup) }
  }

  #type(t, lookup) {
    const go = (x) => x && this.#type(x, lookup)
    switch (t.kind) {
      case 'name': {
        const def = lookup(t.name, t.at)
        // Aliases vanish here: `type sku = string` is a string everywhere it's used.
        return def.kind === 'alias' ? def.type : def
      }
      case 'list':
      case 'option': return { kind: t.kind, elem: go(t.elem) }
      case 'result': return { kind: 'result', ok: go(t.ok), err: go(t.err) }
      case 'tuple': return { kind: 'tuple', types: t.types.map(go) }
      default: return t
    }
  }
}

export function qualify({ namespace, name, version }, item) {
  return `${namespace}:${name}/${item}${version ? `@${version}` : ''}`
}

/** The types directly inside `t`. */
export function children(t) {
  switch (t?.kind) {
    case 'alias': return [t.type]
    case 'list':
    case 'option': return [t.elem]
    case 'tuple': return t.types
    case 'record': return t.fields.map((f) => f.type)
    case 'result': return [t.ok, t.err].filter(Boolean)
    case 'variant': return t.cases.map((c) => c.type).filter(Boolean)
    default: return []
  }
}

/** What stops this type from being generated, or null. */
export function unsupportedType(t) {
  if (!t) return null
  if (t.kind === 'unsupported') return t.what
  if (t.kind === 'resource') return `resource \`${t.name}\``
  for (const c of children(t)) {
    const why = unsupportedType(c)
    if (why) return why
  }
  return null
}

export function unsupportedFunc(f) {
  if (f.async) return 'an `async func`'
  for (const t of [...f.params.map((p) => p.type), f.result]) {
    const why = unsupportedType(t)
    if (why) return why
  }
  return null
}

/** `resource \`r\``, and what is declared inside it. */
export function describeResource({ name, methods }) {
  const count = methods.length
  if (!count) return `resource \`${name}\``
  return `resource \`${name}\` with ${count} function${count > 1 ? 's' : ''} (${methods.map((m) => `\`${m.name}\``).join(', ')})`
}

/** An import can do without its resources. An export can't: the world promises them to the host. */
export function checkExports(world) {
  for (const { name, iface } of world.exports.values()) {
    const resource = iface?.types.find((t) => t.kind === 'resource')
    if (resource) throw new ApheresisError(`can't export ${name}: it defines ${describeResource(resource)}, and resources can't be bound`)
  }
}
