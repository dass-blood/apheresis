---
title: Five-minute quick start
description: "Build the bundled inventory component, run its JavaScript host and type-check the calls against the emitted declarations."
---

Build the bundled inventory component, run its JavaScript host and type-check the calls against the emitted declarations.

Use a [supported Blood host](../compatibility/platforms/), Git, Node 20.19+ on 20.x or 22.12+, npm, Blood 0.0.25, Clang and a matching `wasm-ld` on `PATH`. See [installation](../installation/) for setup. The commands below use a POSIX shell.

## Get the example

Start in an empty working directory. Skip this block if you already installed from source and are in the repository root.

```sh
git clone https://github.com/dass-blood/apheresis
cd apheresis
npm ci
```

## Build the component

From the repository root, enter [examples/inventory](https://github.com/dass-blood/apheresis/tree/main/examples/inventory). Stay there for the remaining commands. The package already includes `src/bindings.blood` and the guest layers. Point `--wit` at the whole folder so the resolver finds `wit/deps/`.

```sh
cd examples/inventory
node ../../bin/apheresis.js build --wit wit -o dist/inventory.wasm --js dist --map example:inventory/log@0.1.0=../log.js
```

Expected stderr excerpt on Linux x64 with Blood 0.0.25. The compiler also prints a temporary path. Size and file count can change with the toolchain.

```text
wrote dist/inventory.wasm (116947 bytes)
wrote 8 files to dist
```

`dist/inventory.wasm` is the WASI 0.2 component. The extra files include `inventory.js`, `inventory.core.wasm` and `inventory.d.ts`. The map resolves `../log.js` from **dist/inventory.js**. The repo installs the WASI shim for clock and random imports.

## Run the host

```sh
node main.js
```

First object on stdout

```text
{
  items: 2,
  units: 104n,
  value: 7500n,
  averagePrice: 72.11538461538461,
  tags: [ [ 'fastener', 1 ], [ 'glass', 1 ], [ 'steel', 1 ] ]
}
```

The host then finds a vial and orders 40 bolts. A second order asks for five vials when only four are available. Look for this caught exception farther down stdout.

```text
{ tag: 'out-of-stock', val: { sku: 'vial', wanted: 5, available: 4 } }
```

The order ID and UTC year vary. The host catches the shortage and exits 0.

## Check the TypeScript consumer

```sh
node ../../node_modules/typescript/bin/tsc -p ../../tests/types
```

Expect no output and exit 0. [consumer.ts](https://github.com/dass-blood/apheresis/blob/main/tests/types/consumer.ts) checks that the total is a `bigint`. It also checks that a string quantity is rejected.

## Recover from a missing output path

Try this incomplete command separately. It fails before compilation.

```sh
node ../../bin/apheresis.js build --wit wit
```

Stderr, exit 1

```text
error: missing -o OUT.wasm
```

Give `-o` a component filename. The `--js` directory alone cannot supply it.

```sh
node ../../bin/apheresis.js build --wit wit -o dist/inventory.wasm --js dist --map example:inventory/log@0.1.0=../log.js
node main.js
```

Both commands should exit 0. Compare the summary and shortage above.

## Clean up

After [trying the host calls](../guides/hosts/), remove only the example output you just built. Run this from `examples/inventory` in the fresh checkout.

```sh
rm -r dist
cd ../..
```

Next, [implement and test a guest layer](../guides/guests/).
