// Two kinds of names: Blood identifiers for people, and core wasm symbols that
// `componentize` later swaps for the ones the Component Model wants.

// Checked against Blood 0.0.25 by compiling each word as a field, a parameter,
// a function and a service operation.
const RESERVED = new Set(
  `break const continue defer else ensures enum errdefer false fn for if let loop match move mut
   namespace priv recur region requires return self struct test true while`.split(/\s+/),
)

export const isReserved = (id) => RESERVED.has(id)

const raw = (id) => (isReserved(id) ? `r#${id}` : id)

/** `unit-price` -> `unit_price` */
export const snake = (name) => raw(name.toLowerCase().replaceAll('-', '_'))

/** `unit-price` -> `UnitPrice`; `HTTP-status` -> `HttpStatus`. Blood refuses to declare `Self`, even as `r#Self`. */
export const camel = (name) => {
  const id = name.split('-').map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('')
  return id === 'Self' ? 'Self_' : id
}

/**
 * Blood only accepts C identifiers in `@export` and `extern service`, so
 * `example:shop/stock@0.1.0` `find-item` becomes
 * `example__shop__stock__0_1_0__find_item`.
 */
function mangle(module, func) {
  return [module, func].filter(Boolean).join('#').replace(/[:/@#]/g, '__').replace(/[^A-Za-z0-9_]/g, '_')
}

export const importSymbol = (module, func) => `wit_import__${mangle(module, func)}`
export const exportSymbol = (module, func) => `wit_export__${mangle(module, func)}`
export const postSymbol = (module, func) => `wit_post__${mangle(module, func)}`
