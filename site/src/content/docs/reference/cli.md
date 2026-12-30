---
title: CLI reference
description: "Use bindgen for Blood source, componentize for a linked core module, or build for compilation and component encoding together."
---

Use bindgen for Blood source, componentize for a linked core module, or build for compilation and component encoding together.

Commands below assume `apheresis` is on `PATH`. For a local npm install use `npx apheresis`. From the repository root use `node bin/apheresis.js`. Syntax uses brackets for optional arguments.

## Help and version

| Invocation | stdout |
| --- | --- |
| `apheresis`, `apheresis help`, `apheresis -h`, `apheresis --help` | Full usage |
| A known subcommand with `-h` or `--help` | Same full usage |
| `apheresis -V` or `apheresis --version` | `0.1.1` for this revision |

## bindgen

```text
apheresis bindgen WIT -o OUT.blood [--world NAME] [--namespace NS] [--guest NS]
```

Read one WIT file or package folder and write one Blood file. No compiler is required.

| Input | Requirement or default |
| --- | --- |
| `WIT` | Required positional path. Use the directory to load `deps/`. |
| `-o`, `--output` | Required Blood file. Parent directories are created. |
| `--world` | Select a root world by name. Omit only when the package has exactly one. |
| `--namespace` | Prefix for the bindings. Defaults to `bindings`. |
| `--guest` | Namespace for the layers you implement. Defaults to `guest`. |

For both namespaces use dot-separated segments matching `[a-z_][a-z0-9_]*`, without Blood keywords. The command prints warnings for skipped imports, then `wrote` and an `implement: pub layer` line per required layer on stderr. Unsupported exports fail.

Example from the repository root

```sh
apheresis bindgen examples/inventory/wit -o examples/inventory/src/bindings.blood
```

## componentize

```text
apheresis componentize CORE.wasm --wit WIT -o OUT.wasm [--world NAME] [JS OPTIONS]
```

Supply exactly one linked wasm32 core module with the [expected symbols](../../concepts/componentization/). No compiler is required. The command checks signatures, renames symbols and writes a component. An encoded component as input fails with `error: the input is already a component`.

| Input | Requirement or default |
| --- | --- |
| `CORE.wasm` | Required positional path to the core module |
| `--wit` | Required file or directory used for binding |
| `-o`, `--output` | Required component filename |
| `--world` | Defaults to the only world. Required if several exist. |

Example from the [README](https://github.com/dass-blood/apheresis#without-apheresis-build), after linking the greeter core module with unresolved imports allowed

```sh
apheresis componentize core.wasm --wit greeter.wit -o greeter.wasm
```

## build

```text
apheresis build [PACKAGE_DIR] --wit WIT -o OUT.wasm [--world NAME] [--dev] [JS OPTIONS]
```

Use [the Blood toolchain](../../installation/). This command compiles existing bindings. Run `bindgen` again after changing WIT.

| Input | Requirement or default |
| --- | --- |
| `PACKAGE_DIR` | Optional positional directory, default `.`. Must contain `package.blood` with a quoted `name` directly inside `Package { }`. |
| `--wit` | Required WIT file or package directory |
| `-o`, `--output` | Required component filename |
| `--world` | Select a world by name. Defaults to the only world. |
| `--dev` | Off by default. Passes `--dev` to `blood build` when set. |

Only the child compiler runs in `PACKAGE_DIR`. Resolve relative WIT and output paths from the shell’s current directory. For example, from `examples/inventory` run

```sh
apheresis build --wit wit -o dist/inventory.wasm --js dist --map example:inventory/log@0.1.0=../log.js
```

`BLOOD_CC` selects Clang. Set `BLOOD_WASM_LD` to override `wasm-ld`. The [linker wrapper](../../concepts/componentization/#link-the-core-module) adds `--allow-undefined` during this build.

## JS options

Both `componentize` and `build` accept these options.

| Option | Default and effect |
| --- | --- |
| `--js DIR` | Omitted by default. Write the ES module, TypeScript declarations and supporting core Wasm to this directory. |
| `--name NAME` | Defaults to the world name. Controls the JS output basename independently of `-o`. It has to be a plain file name, without `/` or `\`. |
| `--map SPEC=TARGET` | No user mappings by default. Repeat for multiple imports. The first `=` separates specifier and target. The last duplicate key wins. |
| `--instantiation MODE` | By default the module instantiates on import. Use `async` or `sync` to export `instantiate`. |

`--name`, `--map` and `--instantiation` do not enable JS output by themselves. Invalid maps or modes still fail validation. See [host import resolution](../../guides/hosts/).

## Streams and exit status

| Status | Meaning |
| --- | --- |
| `0` | Success, including help, version and binding runs with warnings |
| `1` | CLI error, invalid WIT, I/O error, failed compiler or encoding failure |

Help and version go to stdout. Other commands write files and report progress on stderr. `build` sends both compiler streams to stderr. On successful encoding expect `wrote PATH (N bytes)`, followed by `wrote N files to DIR` if JS was requested. The component is written before transpilation, so a failed run can leave it on disk. Check status before consuming [outputs](../files/).

Errors begin with `error:`. For example, `apheresis bindgen wit` reports `error: missing -o OUT.blood`. `build` checks its options and the WIT before it starts the compiler. Unexpected exceptions include a stack trace. See [the parser](https://github.com/dass-blood/apheresis/blob/main/src/cli.js) and [exit handler](https://github.com/dass-blood/apheresis/blob/main/bin/apheresis.js).
