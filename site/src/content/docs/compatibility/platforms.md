---
title: Supported platforms
description: "Apheresis tests the CLI on six platforms. Four also have Blood 0.0.25 binaries for the full build and runtime suite."
---

Apheresis tests the CLI on six platforms. Four also have Blood 0.0.25 binaries for the full build and runtime suite.

## Evidence for v0.1.1

The [CI run](https://github.com/dass-blood/apheresis/actions/runs/52633484762) and [release run](https://github.com/dass-blood/apheresis/actions/runs/52635955319) both passed on 29 December 2026 for [v0.1.1](https://github.com/dass-blood/apheresis/releases/tag/v0.1.1), revision [d37a475](https://github.com/dass-blood/apheresis/commit/d37a475ecea5d8bd803043a86438225c9ff68199).

| Platform | Unit and archive tests | Blood 0.0.25 build and roundtrip |
| --- | --- | --- |
| Linux glibc x64 | Passed | Passed |
| Linux glibc arm64 | Passed | Passed |
| macOS x64 | Passed | No Blood binary |
| macOS arm64 | Passed | Passed |
| Windows x64 | Passed | Passed |
| Windows arm64 | Passed | No Blood binary |

The release job unpacks a native build and runs the CLI without relying on Node on `PATH`. It does not install Blood. The full suite executes guest code and checks the JS output. No row above relies on a compile-only result.

## Split work across machines

On an Intel Mac or Windows arm64, use `bindgen` locally. Move the package and WIT to a tested Blood host for `build`. If a separate build already supplies the linked core module, `componentize` can run locally without Blood.

Other CPU, OS and libc combinations are unverified. Check the [version constraints](../versions/) and [archive names](../../installation/#use-a-standalone-archive).
