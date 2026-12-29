# AGENTS.md

Guidance for coding agents and contributors. `CLAUDE.md` only imports this file.

The repository is the costume shop of the game for a browser: TypeScript, three.js r178, C compiled to WebAssembly. [README.md](README.md)
says what is where, [docs/api.md](docs/api.md) what a page can ask for.

```bash
bun install
bun run check && bun run test && bun run build    # what CI runs
bun run build:wasm                                # after a change in src/engine/wasm/*.c; needs clang-19 and wasm-opt
```

- `src/engine/gl/threeWebGL.js` is a changed copy of three.js r178's renderer. Do not raise the version of three without redoing it.
- The calculations are exact on purpose: no fast-math, no contraction, no relaxed SIMD.
- A page reads `.hmv4`, `.bundle.br` and plain bundles, in this order, file by file. Keep all three working.
- Keep the game's bundles, addresses of private hosts and local paths out of the repository. The only game content is the shader programs in
  `src/materials/official/generated`.
- Commit titles: `[Type] Imperative summary` (`[Feat]`, `[Fix]`, `[Refactor]`, `[Perf]`, `[Chore]`, `[Docs]`).
