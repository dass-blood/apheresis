---
title: Installation
description: "Use npm in an existing project, Homebrew or Scoop for a command with its own Node runtime, or a source checkout for the inventory tutorial."
---

Use npm in an existing project, Homebrew or Scoop for a command with its own Node runtime, or a source checkout for the inventory tutorial.

## Check prerequisites

For npm and source installs, use Node `^20.19.0 || >=22.12.0` and npm. The [package manifest](https://github.com/dass-blood/apheresis/blob/main/package.json) excludes Node 21 and early 22.x. Install Git for a source checkout.

`bindgen` and `componentize` need no compiler. For `build`, put [Blood 0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25), Clang and `wasm-ld` on `PATH`. Match the LLVM versions. Blood ships binaries for [four platforms](../compatibility/platforms/).

| Host | Install the linker and compiler |
| --- | --- |
| Debian or Ubuntu | `sudo apt install clang lld` |
| macOS | `brew install llvm lld`. Add the LLVM bin directory to `PATH`. |
| Windows | `winget install LLVM.LLVM`. The wrapper needs .NET Framework 4 `csc.exe`. Native `blood test` also needs Visual Studio Build Tools. |

Check your shell before building.

```sh
blood --version
clang --version
wasm-ld --version
```

Look for Blood 0.0.25 and matching LLVM releases. If several versions are installed, set `BLOOD_CC` and `BLOOD_WASM_LD` to the matching executables.

## Install from npm

Install [@dass-blood/apheresis](https://www.npmjs.com/package/@dass-blood/apheresis) in your Node project.

```sh
npm install -D @dass-blood/apheresis
npx apheresis --version
```

For the inventory host in a separate project, also install `@bytecodealliance/preview2-shim` as a runtime dependency. The checkout already includes it for development.

## Install with Homebrew or Scoop

Both install the [standalone archive](#use-a-standalone-archive), so Node is included.

On macOS and Linux, use the [Homebrew tap](https://github.com/dass-blood/homebrew-tap).

```sh
brew install dass-blood/tap/apheresis
apheresis --version
```

On Windows, add the [Scoop bucket](https://github.com/dass-blood/scoop-bucket) first.

```powershell
scoop bucket add dass-blood https://github.com/dass-blood/scoop-bucket
scoop install apheresis
apheresis --version
```

## Install from source

In a directory where you can create `apheresis/`, run the following. The CLI runs directly from source.

```sh
git clone https://github.com/dass-blood/apheresis
cd apheresis
npm ci
node bin/apheresis.js --version
```

Expected version for any of these installs

```text
0.1.1
```

Continue with [the inventory checkout](../quickstart/#build-the-component).

## Use a standalone archive

Choose the archive for your CPU under [Releases](https://github.com/dass-blood/apheresis/releases). Check the file against `SHA256SUMS.txt`.

| Host | Archive for 0.1.1 |
| --- | --- |
| Linux glibc x64 | `apheresis-0.1.1-linux-x86_64.tar.gz` |
| Linux glibc arm64 | `apheresis-0.1.1-linux-arm64.tar.gz` |
| macOS x64 | `apheresis-0.1.1-macos-x86_64.tar.gz` |
| macOS arm64 | `apheresis-0.1.1-macos-arm64.tar.gz` |
| Windows x64 | `apheresis-0.1.1-windows-x86_64.zip` |
| Windows arm64 | `apheresis-0.1.1-windows-arm64.zip` |

Extract the archive and add its `bin` directory to `PATH`. Keep `node` and `lib` next to `bin`. For example, from the download directory on Linux x64, run

```sh
tar -xzf apheresis-0.1.1-linux-x86_64.tar.gz
export PATH="$PWD/apheresis-0.1.1-linux-x86_64/bin:$PATH"
apheresis --version
```

Expect `0.1.1`. Windows uses `bin/apheresis.cmd`. The bundled runtime runs the CLI. To run `node main.js` in the [quick start](../quickstart/), have Node available in your shell too.
