# Haruki-3D

The costume shop of the game for a browser: one character in any of their costumes, drawn with the game's own shader programs, its
spring bones and its animations. Nothing is converted beforehand: the page reads the game's original bundles from a host.

This repository holds just that. No songs, no stage, no capture service.

```bash
bun install
bun run build       # dist/haruki-3d-engine-costume-shop.js and its types
bun test            # no game content needed
HARUKI_MIRROR=https://assets.example/raw-bundles/jp/android/ bun run dev    # example/: choose character, costume, hair, accessory
```

```ts
import { createHaruki3DKernel, createMirrorContent } from "haruki-3d-engine/costume_shop";

const content = await createMirrorContent("https://assets.example/raw-bundles/jp/android/", { masterLayout: "characters" });
const kernel = createHaruki3DKernel({ canvas, content });
kernel.resize(canvas.clientWidth, canvas.clientHeight);
await kernel.load({ roleId: "21:piapro", bodyCostume3dId: 42, headCostume3dId: 121, hairCostume3dId: 221, headOptionalCostume3dId: null });
kernel.play();
```

Everything the page can ask for is in [docs/api.md](docs/api.md).

## The files it reads

A host names its smaller copies in `current.json`. While hosts move from one kind to the other, all of these work, also mixed; for each
bundle the first one that is there is taken:

| File | `current.json` | |
| --- | --- | --- |
| `<name>-<crc>-<size>.hmv4` | `"packedFiles": "<folder>/"` | packed, the smallest |
| `<name>-<crc>-<size>.bundle.br` | `"packedBundles": "<folder>/"` | Brotli, sent with `Content-Encoding: br` |
| `bundles/<name>.bundle` | | the bundle itself |

## Where things are

| Folder | |
| --- | --- |
| `src/costume_shop` | the entry, the studio, its camera, lights and backgrounds |
| `src/content` | reading the host: catalog, master rows, the kinds of files above |
| `src/unity` | the bundles: files, meshes, textures, clips, which bundle a costume is in |
| `src/parts`, `src/original` | putting body, face, hair and accessory together; borrowed hair |
| `src/engine` | animation, spring bones, constraints and the renderer |
| `src/engine/wasm` | the calculations in C (`build-wasm.sh`), and the decoder of packed files |
| `src/engine/gl` | three.js r178's WebGL renderer, changed to do less for each frame |
| `src/materials/official/generated` | the game's shader programs the characters need |

## Before 2026-12-26

The repository used to hold a converter to runtime packages (`exporter/`), the engine that read them with its capture service (`engine/`)
and their format (`contract/`). They are in the history up to `4de92e6`; the images on GHCR are no longer built.

## License

MIT, see [LICENSE](LICENSE); [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) names what is not covered by it.
