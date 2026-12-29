---
title: Run in a WASI 0.2 host
description: "Inventory is a library component. Its host supplies three imports, then calls stock operations or now."
---

Inventory is a library component. Its host supplies three imports, then calls stock operations or now.

## Run the tested Node path

Complete the [quick start](../../quickstart/). From `examples/inventory`, run `node main.js`. jco’s output loads the core Wasm, uses the mapped logger and resolves WASI through the preview2 shim. The [integration test](https://github.com/dass-blood/apheresis/blob/main/tests/inventory.test.js) exercises this path.

## Inspect the component first

From the same directory, use the installed wasm-tools package to print the embedded interface. This POSIX shell command reads the component file.

```sh
node --input-type=module <<'JS'
import { readFile } from 'node:fs/promises'
import { componentWit } from '@bytecodealliance/jco-transpile/wasm-tools'
console.log(await componentWit(await readFile('dist/inventory.wasm')))
JS
```

Expected stdout

```text
package root:component;

world root {
  import example:inventory/log@0.1.0;
  import wasi:clocks/wall-clock@0.2.8;
  import wasi:random/random@0.2.8;

  export now: func() -> u64;
  export example:inventory/stock@0.1.0;
}
```

The encoded world is named `root`. The interface names still carry their package versions. The `--map` setting changes JS imports only.

## Evaluate Wasmtime or Spin

The repository has no Wasmtime or Spin execution test. Use the printed world to evaluate a host before deploying.

| Host | What to check |
| --- | --- |
| Wasmtime embedding | Load `inventory.wasm` as a component. Supply the listed WASI interfaces and a custom logger with `write(level, message)`. Call `now` to check the clock, then compare `stock.summarize` with the quick start. |
| Spin | Compare the trigger’s required exports to the list above. Inventory exposes no HTTP handler. The resource types in `wasi:http/incoming-handler` block binding that export in 0.1.0. |

Inventory has no `wasi:cli/run` entry point. A command runner alone cannot supply its custom imports or select an export for you. Review [current limitations](../../compatibility/limitations/) before changing worlds.
