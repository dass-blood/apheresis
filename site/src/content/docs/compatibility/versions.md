---
title: Node and Blood versions
description: "For apheresis 0.1.0, use Blood 0.0.25 and match the LLVM releases of Clang and wasm-ld."
---

For apheresis 0.1.0, use Blood 0.0.25 and match the LLVM releases of Clang and wasm-ld.

## Node requirements

The [package range](https://github.com/dass-blood/apheresis/blob/main/package.json) is `^20.19.0 || >=22.12.0`. The [CI matrix](https://github.com/dass-blood/apheresis/blob/main/.github/workflows/ci.yml) on 29 December 2026 runs unit tests with Node 26 across all six targets and Node 20 on Linux x64. Full Blood jobs run Node 26. The range includes Node 22.12+, but CI does not test each permitted version.

Standalone archives include their own Node runtime. An application importing the output still needs its host dependencies. The inventory checkout locks both jco and the WASI shim.

## Upgrade together

Blood is pre-alpha. The [tested release](https://github.com/anomalyco/blood/releases/tag/v0.0.25) determines the accepted symbol names, compiler flags and service syntax. Other versions are unverified.

1. Record `apheresis --version`, `blood --version`, `node --version`, `clang --version` and `wasm-ld --version`.
2. Keep the known working toolchain and lockfile available. Refresh bindings from the same world and review the diff.
3. Run [native and roundtrip tests](../../development/tests/) and type-check the consuming project. Rebuild the component and JS together.
4. If signatures or host types change unexpectedly, restore the previous toolchain and matching outputs before investigating.

Check the [current limits](../limitations/) before adopting another WIT feature.
