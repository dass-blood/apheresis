import { ApheresisError } from './errors.js'
import { signature } from './abi.js'
import { importSymbol, exportSymbol, postSymbol } from './names.js'
import { checkExports, unsupportedFunc } from './wit/resolve.js'

/** Every function a world crosses the boundary with, in declaration order. */
export function* worldFuncs(world, direction) {
  for (const entry of world[direction === 'import' ? 'imports' : 'exports'].values()) {
    if (entry.kind === 'func') yield { iface: null, module: null, name: entry.name, func: entry.func }
    else for (const func of entry.iface.funcs) yield { iface: entry.iface, module: entry.name, name: func.name, func }
  }
}

/**
 * The contract between generated Blood code and the component encoder: which C
 * symbol stands for which component-level name, and its core signature.
 */
export function linkTable(world) {
  checkExports(world)
  const table = { imports: new Map(), exports: new Map() }
  const add = (map, symbol, entry) => {
    if (map.has(symbol)) throw new ApheresisError(`${entry.name} and ${map.get(symbol).name} would share the symbol ${symbol}`)
    map.set(symbol, entry)
  }
  for (const { module, name, func } of worldFuncs(world, 'import')) {
    if (unsupportedFunc(func)) continue
    const { params, results } = signature(func, 'import')
    add(table.imports, importSymbol(module, name), { module: module ?? '$root', name, params, results })
  }
  for (const { module, name, func } of worldFuncs(world, 'export')) {
    if (unsupportedFunc(func)) continue
    const { params, results, retptr } = signature(func, 'export')
    const target = module ? `${module}#${name}` : name
    add(table.exports, exportSymbol(module, name), { name: target, params, results })
    if (retptr) add(table.exports, postSymbol(module, name), { name: `cabi_post_${target}`, params: ['i32'], results: [] })
  }
  return table
}
