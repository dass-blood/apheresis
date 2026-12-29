---
title: Call from TypeScript and JavaScript
description: "Use --js to write a JavaScript module and TypeScript declarations from the same component."
---

Use --js to write a JavaScript module and TypeScript declarations from the same component.

## Connect the host

Start in `examples/inventory` after [installing from source](../../installation/#install-from-source) with the Blood build tools. Use the local CLI.

```sh
node ../../bin/apheresis.js build --wit wit -o dist/inventory.wasm --js dist --map example:inventory/log@0.1.0=../log.js
```

Apheresis uses `@bytecodealliance/jco-transpile`. No separate jco CLI is required. The import specifier on the left of `=` includes the WIT version. The target on the right is relative to the emitted JavaScript module.

The imported `log` interface needs a named `write` export. Here is [log.js](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/log.js) with its comment omitted.

```js
export const lines = []

export function write(level, message) {
  lines.push(`${level}: ${message}`)
}
```

A standalone imported function instead needs a default export. Repeat `--map` for additional imports. WASI imports use `@bytecodealliance/preview2-shim`, which must be resolvable from the host project.

## Read the declarations

The default module exposes `now` and `stock`. From `dist/interfaces/exports/example-inventory-stock.d.ts`, with comments and other declarations omitted

```ts
export function summarize(items: Array<Item>): Summary;
export function find(items: Array<Item>, text: string): Item | undefined;
export function placeOrder(items: Array<Item>, order: Array<Line>): Receipt;
export function parseCsv(text: string): Array<Item>;
```

The checked-in [consumer](https://github.com/dass-blood/apheresis/blob/main/tests/types/consumer.ts) imports the module from `tests/types`. Its first calls are

```ts
import { now, stock } from '../../examples/inventory/dist/inventory.js'

const items = stock.parseCsv('nut,Hex nut,80,10')
const total: bigint = stock.summarize(items).value
const where: string | undefined = stock.find(items, 'nut')?.location
const seconds: bigint = now()
```

From `examples/inventory`, run the strict, no-emit TypeScript check and the JavaScript host.

```sh
node ../../node_modules/typescript/bin/tsc -p ../../tests/types
node main.js
```

The check exits 0 silently. The host prints a summary, orders and log lines. The two programs use different input items.

## Handle an order error

A WIT function returning `result<receipt, order-error>` returns the receipt on success and throws the error payload on failure. In [main.js](https://github.com/dass-blood/apheresis/blob/main/examples/inventory/main.js), an order exceeds the stock by one vial.

```js
try {
  stock.placeOrder(items, [{ sku: 'vial', quantity: 5 }])
} catch (e) {
  console.log(e)
}
```

Output from this call

```text
{ tag: 'out-of-stock', val: { sku: 'vial', wanted: 5, available: 4 } }
```

Inspect `tag` before accessing `val`. The `empty-order` case has no payload. Treat a trap separately and discard that instance.

## Control instantiation

Use `--instantiation async` or `--instantiation sync` for an exported `instantiate` function. Supply the core module loader and imports according to the resulting declarations. The [roundtrip test](https://github.com/dass-blood/apheresis/blob/main/tests/roundtrip.test.js) passes an async loader, an import object and an instantiation callback that captures guest memory.

Next, [inspect the component contract](../runtimes/) before choosing another runtime.
