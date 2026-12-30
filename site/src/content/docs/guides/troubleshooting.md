---
title: Troubleshooting
description: "Match the first diagnostic to the step that failed. Retry from examples/inventory in the source checkout unless specified otherwise."
---

Match the first diagnostic to the step that failed. Retry from examples/inventory in the source checkout unless specified otherwise.

## `error: missing -o OUT.wasm`

`build` and `componentize` require a component filename even when writing JS. Retry with both paths.

```sh
node ../../bin/apheresis.js build --wit wit -o dist/inventory.wasm --js dist --map example:inventory/log@0.1.0=../log.js
```

## ``error: `blood` is not on PATH``

The CLI could not start the compiler. Install [Blood 0.0.25](../../installation/) and run `blood --version` in the same shell. Retry the build above. If your platform has no Blood binary, generate bindings locally and move compilation to a [supported host](../../compatibility/platforms/).

## ``error: `blood build` failed``

Read the preceding compiler output. If it names `wasm-ld`, verify `clang --version` and `wasm-ld --version`. Select a matching pair with `BLOOD_CC` and `BLOOD_WASM_LD`. Point the latter at the actual linker. The build supplies its own wrapper and refuses to start if `BLOOD_WASM_LD` is that wrapper.

On Windows, `wasm-ld: can't run` indicates that the wrapper could not launch the linker. If the diagnostic names `csc.exe` instead, check for the .NET Framework 4 compiler in `Microsoft.NET/Framework64/v4.0.30319` or `Microsoft.NET/Framework/v4.0.30319` under the Windows directory. Retry after fixing the reported executable.

If native `blood test` rejects `--allow-undefined`, remove that flag from the manifest’s common linker flags and use `apheresis build` for Wasm. Retry `blood test`.

## `is too close to`

WIT ignores case and dashes when it compares names, so `a-b` and `ab` cannot be fields, parameters or functions of the same item. Rename one of them. The diagnostic starts with the file, line and column of the second.

## `error: the module doesn't fit world`

The diagnostic lists mismatched imports and exports. Compare the actual and required signatures. For `it doesn't export cabi_realloc`, check that the bindings are compiled in and the [FFI symbols](../../concepts/componentization/#link-the-core-module) are permitted. For `wasi_snapshot_preview1`, remove Preview 1 calls such as `std.sys.Stdio` and use the build command’s `wasm32-unknown-unknown` target.

If WIT changed, refresh bindings and update the guest methods to match before rebuilding.

```sh
node ../../bin/apheresis.js bindgen wit -o src/bindings.blood
```

Repeat the first build command. Use the same `--world` selection for both steps.

## `error: the input is already a component`

You passed an encoded component to `componentize`. Use the original linked core module or [rebuild from the package](../../reference/cli/#build). The host can already use the component.

## `error: --map expects SPEC=TARGET`

Use one `=` between the import specifier and target. If Node later fails to resolve the logger, check that `../log.js` resolves from `dist/inventory.js`. Rebuild with the mapping above and retry `node main.js`.

For an unresolved failure, [report a small reproduction](../../development/contributing/).
