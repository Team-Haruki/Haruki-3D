# Costume shop API

The package renders one character in a costume the way the game's costume shop does. It owns reading the content, assembling the
character, animation, spring bones, camera and WebGL rendering. The page owns layout, controls, loading indicators and what it tells
the user when something fails.

It reads the game's original bundles from a host (a raw-bundle mirror, see [below](#runtime-asset-contract)); nothing is converted.

## Browser Requirements

- a modern Chrome, Firefox, or Safari release
- WebGL 2
- ES modules, `fetch`, WebAssembly, and `requestAnimationFrame`

Check for WebGL 2 before creating the kernel and tell the user when it is missing.

## Install And Import

Build or consume the package with an ESM-aware bundler. Deploy the generated
JavaScript and WASM assets together.

```ts
import {
  createHaruki3DKernel,
  previewLightDefaults,
  type Haruki3DKernel,
  type Haruki3DKernelOptions,
  type HarukiRenderRecipe,
} from "haruki-3d-engine";
```

`haruki-3d-engine/costume_shop` is the same entry.

## Minimal Integration

```html
<div id="viewer">
  <canvas id="pjsk-3d"></canvas>
</div>
```

```css
#viewer {
  width: 100%;
  aspect-ratio: 7 / 5;
}

#pjsk-3d {
  display: block;
  width: 100%;
  height: 100%;
}
```

```ts
import { createHaruki3DKernel } from "haruki-3d-engine";

const canvas = document.querySelector<HTMLCanvasElement>("#pjsk-3d")!;
const host = document.querySelector<HTMLElement>("#viewer")!;

const kernel = createHaruki3DKernel({
  canvas,
  // The game's AssetBundleInfo, original bundles and master rows, from wherever the host keeps them.
  content: {
    assetBundleInfo: "/raw-bundles/jp/android/catalogs/7.1.0.60.msgpack",
    provideBundle: (bundle) => `/raw-bundles/jp/android/bundles/${bundle.bundleName}.bundle?h=${bundle.hash}`,
    provideMasterData: (characterId) => myMaster.costumeRows(characterId),
    archiveBackgroundBaseUrl: "/assets/pjsk-3d/jp/",
  },
});

const resize = () => {
  const { width, height } = host.getBoundingClientRect();
  kernel.resize(width, height);
};
const observer = new ResizeObserver(resize);
observer.observe(host);
resize();

await kernel.prepare({
  roleId: "14:theme_park",
  bodyCostume3dId: 28,
  headCostume3dId: 114,
  hairCostume3dId: 214,
  headOptionalCostume3dId: null,
});
await kernel.load({
  roleId: "14:theme_park",
  bodyCostume3dId: 28,
  headCostume3dId: 114,
  hairCostume3dId: 214,
  headOptionalCostume3dId: null,
});
kernel.play();

// On page/component disposal:
// observer.disconnect();
// kernel.destroy();
```

`load()` resolves after the selected character has been assembled and one
initial frame has been rendered. Call `play()` afterwards to start continuous
animation.

## Public API

### `createHaruki3DKernel(options)`

```ts
type Haruki3DKernelOptions = {
  canvas: HTMLCanvasElement;
  content: HarukiCostumeShopContent;
  initialLight?: PreviewLightState;
  background?: "transparent" | "archive";
};
```

| Field | Meaning |
| --- | --- |
| `canvas` | Caller-owned canvas used for WebGL output. |
| `content` | The game content the kernel reads, supplied by the host (see below), for exactly one region. |
| `initialLight` | Ignored (kept for existing callers): the official programs are lit by the CostumeShop studio rig. |
| `background` | Canvas background; see `kernel.setBackground`. Defaults to `"transparent"`. |

`content` is fixed for the lifetime of the kernel. To switch region or game
version, destroy the old kernel and create a new one with the new content.

#### Content

The kernel takes original game content; how it is stored, cached
or proxied is the host's choice. Nothing is packed or converted for the kernel.

```ts
type HarukiCostumeShopContent = {
  assetBundleInfo:
    | HarukiOriginalBytesSource
    | ((context: { signal: AbortSignal }) => HarukiOriginalBytesSource | Promise<HarukiOriginalBytesSource>);
  provideBundle(
    bundle: HarukiOriginalAssetBundleElement,
    context: { version: string; signal: AbortSignal }
  ): HarukiOriginalBytesSource | Promise<HarukiOriginalBytesSource>;
  provideMasterData(characterId: number): HarukiCostumeMasterData | Promise<HarukiCostumeMasterData>;
  archiveBackgroundBaseUrl?: string;
  cache?: { bundleBytes?: number; partBytes?: number };
};
// Bytes, or a URL the kernel fetches.
type HarukiOriginalBytesSource = ArrayBuffer | ArrayBufferView | Blob | Response | string | URL;
```

| Field | Meaning |
| --- | --- |
| `assetBundleInfo` | The version's AssetBundleInfo as the game API returns it: decrypted MessagePack (JP / EN) or `AssetBundleInfoNew.json` (ROW). Read once (a function is asked then, and again only after the worker had to be started anew); its names answer the game's `ExistsBundleFile`, its rows go to `provideBundle`. |
| `provideBundle` | One original bundle, by its AssetBundleInfo row: decrypted UnityFS, or the game's encrypted CDN bytes (told apart by the first bytes), or a URL serving either. Transport compression must already be removed (the browser does for `Content-Encoding`). Asked once per bundle while the kernel keeps it. |
| `provideMasterData` | The master rows a character's load reads. Asked once per character (the loaded one, and the character of a `motionRoleId`) while the kernel keeps them (the last few characters). |
| `archiveBackgroundBaseUrl` | Where `ui/archive-background/*` is served, for the `"archive"` background only. |
| `cache` | How much is kept to use again without asking the host, in bytes; the least recently used goes first. `bundleBytes`: opened bundles in the worker (default 384 MB). `partBytes`: built parts with their textures on the page (default 128 MB). What a model on screen uses stays with it. |

`HarukiCostumeMasterData` holds the original rows of `gameCharacters`,
`gameCharacterUnits`, `gameCharacterUnit3dMotions`, `character3ds`, `costume3ds`,
`costume3dModels`, `costume3dModelNotAvailablePatterns` and
`costume3dModelDefaultHairs` (plus an optional `version`). The host may give
whole tables or only the asked character's rows: its `costume3ds` and their
`costume3dModels`, its `character3ds` rows and the costumes they name, the head /
hair patterns of its heads, and all rows of the three small character tables.
The kernel keeps only that character's rows.

`createMirrorContent(baseUrl, options?)` (from `haruki-3d-engine/costume_shop`)
builds a content from URLs laid out like the raw-bundle mirror (see
[Runtime Asset Contract](#runtime-asset-contract)); the example page
uses it. Its `fetch` option reads `current.json` and the master
rows instead of the page's `fetch`, for a host with another route to the tree.

The kernels and part lists on one content object share its worker, catalog and
kept parts, which outlive a kernel. `releaseCostumeShopContent(content)` (from
`haruki-3d-engine/costume_shop`) ends them when nobody needs the content any more:
destroy its kernels first; requests still waiting fail. A later use of the same
object starts afresh.

### `kernel.load(recipe)`

`prepare(recipe)` performs the same package download, decode, assembly, and
GPU preparation without rendering the initial frame. A following `load()` of
the same recipe reuses that completed preparation. Call it while the surrounding
page is loading when the next preview is already known.

```ts
type HarukiRenderRecipe = {
  roleId: string;
  bodyCostume3dId: number;
  headCostume3dId: number;
  headPackagePath?: string | null;
  hairCostume3dId: number;
  headOptionalCostume3dId?: number | null;
  motionRoleId?: string | null;
  motionType?: "costume" | "result" | "preview" | null;
  hairFromCharacterId?: number | null;
  hairFromCostume3dId?: number | null;
  headFromCharacterId?: number | null;
  bodyFromCharacterId?: number | null;
  bodyFromUnit?: string | null;
  bodyFromCostume3dId?: number | null;
};
```

| Field | Meaning |
| --- | --- |
| `roleId` | Runtime role in `<characterId>:<unit>` form, for example `14:theme_park`. |
| `bodyCostume3dId` | Exact body `costume3dId` from the selected runtime registry. |
| `headCostume3dId` | Exact head/accessory `costume3dId` from the selected runtime registry. |
| `headPackagePath` | Exact registry package path when a raw head ID has multiple independent sources. |
| `hairCostume3dId` | Exact hair `costume3dId` from the selected runtime registry. |
| `headOptionalCostume3dId` | Optional separately mounted head accessory, or `null`. |
| `motionRoleId` | Role whose motion plays, in `roleId` form, or `null` for the character's own. |
| `motionType` | `"costume"` (default): the CostumeShop display motion (31 roles). `"result"`: the Live result motion (56 character units). `"preview"`: the near-still ladies / mens loop (56 character units). |
| `hairFromCharacterId` | Experimental, not a game feature: wear a hairstyle of this character instead of `hairCostume3dId`, recoloured with the colours of the role character's own default hair and fitted to the role's face. `null` (default): off. |
| `headFromCharacterId` | Experimental: `headCostume3dId` is a complete head (`head_and_hair`, a character's exclusive head set) of this character, built as a borrowed hair (its hair recoloured, its accessory meshes `Acc` as they are). `null` (default): a head of the role. |
| `bodyFromCharacterId` | Experimental: wear this character's default outfit (its `character3ds` preset body) instead of `bodyCostume3dId`, in that character's figure (the game ships a character's own outfits in its figure only); skin colours and height stay the role's: a character's own outfit paints its bare skin in its owner's skin colours on its textures, so texels near the lender's skin colours (`gameCharacterUnits` default / shadow1 / shadow2) take the role's (`src/original/skinRecolor.ts`). `null` (default): off. |
| `bodyFromUnit` | With `bodyFromCharacterId`: the unit whose default outfit (that role's preset body; Miku has one per unit, as `listDefaultOutfits` lists them). `null` (default): the character's own unit. |
| `bodyFromCostume3dId` | With `bodyFromCharacterId`: which of that unit's default outfits (a body `costume3dId`, as `listDefaultOutfits` lists them, e.g. a second default outfit `body_default_01_v2`). `null` (default): the unit role's preset body. |
| `hairFromCostume3dId` | With `hairFromCharacterId`: which of its hairs (a hair `costume3dId` of that character's role, as `listRoleParts` lists it); `null` (default): its default hair. |

`hairFromCharacterId` builds a part of its own (`costume3dId` `-<donor hair costume3dId>`, package path
`borrowed-hair:...`, `src/original/borrowedHair.ts`): the donor hair bundle (its hierarchy, Hair mesh, spring bones
and hair controller, untouched, so its SpringBone runs as the donor's) with the role's own Face mesh, face materials
and eye controller put back, the Face mesh's bones rebound by path. It is assembled the way a hair bundle joins its own
face and hair: a Face mesh's skin ends in an open outer edge that runs all the way under the Hair mesh's cap (the cap
stands in for the scalp), so the role's face takes the donor face's outer edge (`src/original/faceConform.ts`: each
outer edge vertex moves to the donor's edge in the same order along it, the skin within 2 cm follows and fades out, and
the eyes, nose, mouth and cheeks and the neck seam stay). The donor's ears replace the role's: the hair is cut out around
them, and no two characters' ears have the same outline. Where the donor has skin and the role's face has none (the nape
of a character whose own hair covers it, the corners between two edge vertices), the donor's skin is added to the Face
mesh. Added skin and ears use the role's atlas, on which every character's face lies alike. The Hair mesh moves out or in
where the role's face (its own skin island, not the ears) still reaches farther or less far than the donor's.
The face's colour texture is redrawn around the new hair (`src/original/faceHairShadow.ts`): the forehead's painted bang
shadow from the hair's geometry (a face texel is under the bangs when the hair at its angle and height
around the head's vertical axis lies farther out), at the strength the role's own painted shadow has at that height;
the sides (temples, behind the ears) and the rest in the role's skin colour; the ear and small islands as painted.
The Hair material's `_MainTex` / `_ShadowTex` are copies of the donor's atlas, recoloured where the hair lies
(`src/original/hairRecolor.ts`; only the borrowed Hair mesh samples them). A hair is painted in a darker and a main
flat tone with lines and highlights on them, and its `_ValueTex` (blue: 0 or 0.5) tells the two apart. The donor's own
flat colours, its dyes included, become the role's two, taken the same way from its default hair; lines and highlights
keep their lightness relative to them, no brighter than the role's own highlights. The colour is the role's alone; a
role whose default hair runs from one colour to another (roots to tips, left to right) keeps that on the borrowed hair.
Ornaments modelled into the Hair mesh keep their own colours (`src/original/hairOrnaments.ts`): small pieces in a
colour the hair has none of that have a hole through them (a hair tie, a buckle) or stand apart from the hair (An's
stars, rings), and clips, which the value texture marks. Streaks and under layers in another dye are hair and take the
role's colours, as do ties in the hair's own colour.
Skin painted on the hair (a hairline's gaps) takes the role's skin colour.
Hosts should offer donors of the same head group only (the game's genders, `secret` with `female`).

`motionRoleId` picks the motion independently of the character, `motionType` which of its motions plays. The engine
names the bundle as the game does when it plays a motion: `AssetBundleNames.GetModel3DMotionBundleName` (7.1.0 RVA
`0x6222F9C`, `src/unity/model3dMotion.ts`) on the host's master rows and the AssetBundleInfo
(`AssetBundleManager.ExistsBundleFile`), falling back to `model3d/motion/result/01` when the named bundle does not
exist:

| `motionType` | Bundle | Units |
| --- | --- | --- |
| `"costume"` | `character/motion/costume_setting/` + a random `gameCharacterUnit3dMotions` costume_setting row of the unit (one each today, `01_00`..`31_00`) | the 31 CostumeShop roles |
| `"result"` | `model3d/motion/result/{MasterGameCharacterUnit.id:00}` | all 56 |
| `"preview"` | `character/motion/costume_setting/ladies` when the character's `figure` is `ladies` or `girls`, else `mens` | all 56 |

All three play alike: `motion` then `motion_loop`, `face` then `face_loop`; the preview bundles have only the loops
and start on them (`ChangeMotionWithLoop` falls back to the loop when the intro clip does not load). `"result"` and
`"preview"` also take the virtual singers in the other units (for example `"22:street"`), which have no CostumeShop
role; `"costume"` on such a unit is an error (the game has no row for it). Loading the same parts with a different
`motionRoleId` or `motionType` keeps the model and restarts the face and body motion, as the game's PlayMotion does
when the bundle changes (the same bundle keeps playing).

All part IDs are positive integer runtime IDs. They are not the normalized
outfit, accessory, hair, or color IDs accepted by Haruki Bot commands. A
product backend should resolve user-facing selections into one complete
`HarukiRenderRecipe`; the browser should not reimplement masterdata grouping,
color selection, role aliases, or head/hair compatibility.

#### A head accessory alone

To view only a head accessory's model, load the accessory recipe instead of a character recipe:

```ts
type HarukiHeadOptionalRecipe = {
  kind: "head_optional";
  roleId: string;                  // the accessory's role, e.g. "21:piapro"
  headOptionalCostume3dId: number; // its head_optional costume3dId in that role's registry
};

await kernel.load({ kind: "head_optional", roleId: "21:piapro", headOptionalCostume3dId: 11129 });
```

The kernel reads the character's master rows and then only that accessory's original bundle (plus the
shader bundle and the texture bundles it depends on); no body, face, hair or motion bundle is downloaded or built.
The accessory is shown in its authored pose: its prefab root is not mounted on a head, so the per-face
`CharacterAccessoryTransformController` adjustment does not apply, and its spring bones and constraints do not run.
It is scaled to the role's character size, centred at the origin and framed like the `"head_optional"` part display
(the view yaw orbits it; zoom and height offset apply), whatever the part display is. `prepare()` accepts the same recipe. A following character
recipe loads the full character again. An unknown or ambiguous accessory ID rejects and keeps what is shown.

`headPackagePath` is required when independent head or accessory sources share
the same raw ID. Ambiguous IDs are rejected instead of selecting a source by
registry order.

`load()` is the single character mutation seam:

- the first recipe loads the role package and selected parts;
- a same-role recipe preserves compatible animation playback and rebuilds the
  complete character/SpringBone graph with the new parts;
- a cross-role recipe releases the previous role and reconstructs the new one;
- recipe mutations are serialized at the character-mutation boundary, while
  queued intermediate selections are superseded by the newest request;
- if a newer request arrives while the current one is still downloading, the
  stale request is aborted before it mutates the character hierarchy.

Callers do not choose between the underlying loader, wardrobe, composer, or
model-combine paths.

### Lifecycle Methods

```ts
interface Haruki3DKernel {
  load(recipe: HarukiRenderRecipe): Promise<void>;
  play(): void;
  pause(): void;
  resize(width: number, height: number): void;
  setViewYawDegrees(degrees: number): void;
  setViewZoom(zoom: number): void;
  setViewHeightOffset(metres: number): void;
  setBackground(background: "transparent" | "archive"): Promise<void>;
  captureImage(options?: { height?: number }): Promise<Blob>;
  setPartDisplay(display: "all" | "head_optional"): void;
  destroy(): Promise<void>;
}
```

- `setViewYawDegrees(degrees)` turns the view about the character (the CostumeShop CameraRoot; the character and its
  spring bones stay put). `setViewZoom(zoom)` (clamped to 0.5..3): 1 is the game's initial view (its nearest zoom, the
  upper body); below 1 the camera follows the game's zoom out, to its farthest view (the whole character) at 0.5;
  above 1 it moves closer than the game allows (2 is twice as close). `setViewHeightOffset(metres)` slides it up or
  down from the starting view (the head) within the game's camera limits at that zoom (down to the feet at 1, none at
  0.5; closer than 1 the limits widen by the frame height lost, so the frame's edges reach as far as at 1:
  `studioViewHeightRange(zoom)`); a zoom change re-clamps it. Both return the framing applied
  (`{ zoom, heightOffset }`). `studioViewFrameHeight(zoom)` is the frame's height in metres at the character, for
  turning a drag into metres. The view is kept across loads. Each renders a frame while paused.

- `setBackground(background)`:
  - `"transparent"` (the default) clears the canvas to alpha 0, so the page or a later compositing step shows
    through. Use it for screenshots and other reuse of the image; give the page a white background for a white one.
  - `"archive"` draws the background inside the character archive's costume viewer panel: a white base, the
    `bg_sekai` gradient, triangle fragments bursting out from the centre and a pulsing blue glow, ported from the
    7.1.0 prefab and played from a fixed seed. The panel is scaled to the canvas height and centred on the character.
    It loads `ui/archive-background/*` from `content.archiveBackgroundBaseUrl`; the canvas is opaque.

- `setPartDisplay(display)` chooses what is put in the space (type `HarukiPartDisplay`):
  - `"all"` (the default) is the whole character.
  - `"head_optional"` takes the recipe's head accessory (`headOptionalCostume3dId`) off the character and puts it
    in the space on its own: its bounding-sphere centre at the world origin, with the orientation it had on the
    character in the displayed pose. The rest of the character is not drawn and no longer moves the accessory; the
    accessory keeps its own spring bones, materials and the CostumeShop studio lighting. The camera frames the
    accessory and orbits it with `setViewYawDegrees`; `setViewZoom` brings the camera closer, and
    `setViewHeightOffset` moves the view by the share of the frame it moves the full-body view (its metres scaled by
    the ratio of the two camera distances). The camera preset's own framing (and the CostumeShop viewer's zoom) does
    not apply.
  - The display is kept across `load()` calls; the accessory is taken off again after every load. Set it before
    `load()` so the full character is never shown. A recipe without a head accessory draws nothing in this display.
    Switching back to `"all"` puts the accessory back on the head.
  - The full recipe is still required: the accessory is shown as worn (attach node, per-face position adjustment,
    spring bones). To load the accessory model without the character, use a `kind: "head_optional"` recipe
    (see "A head accessory alone").

  ```ts
  kernel.setPartDisplay("head_optional");
  await kernel.load({ ...recipe, headOptionalCostume3dId: 11129 });
  kernel.play();
  ```

- `play()` starts the render loop and advances the runtime in fixed 60 Hz
  steps. Repeated calls are harmless.
- `pause()` stops scheduling frames without releasing the loaded character.
- `resize(width, height)` accepts CSS-pixel dimensions and renders one frame. The canvas buffer is the viewer's
  device pixels (device pixel ratio capped at 3).

The engine has two camera presets: `studio`, the game's ModelRenderStudio camera shown through a viewer layout
(`archive`, the default, or `costume-shop`: the CostumeShop screen's viewer with the game's gestures), and `capture`,
fixed framings of other tools (`cameraProfile`). The former names `costume-viewer` and `default` read as
`studio` / `archive`, and `costume-shop` as `studio` / `costume-shop`; the hand-fitted `default` framing is gone.

The kernel shows the character as the game's character archive costume viewer does (`studio`, layout `archive`):
the CostumeShop studio camera (fov 25, level view; `ModelRenderStudioConfig.costumeViewer` equals the CostumeShop's
setting) renders into a square texture, drawn centred and as high as the canvas (the archive page's
`ModelTexture`, AspectRatioFitter height-controls-width). The game renders that texture at 1024 x 1024 and its
RawImage scales it bilinearly; the kernel renders it at twice the square's device pixels (up to 2048) and box-filters
it down to them, so camera, framing and the world-space outline keep the game's proportions while the picture
resamples cleanly at any size. The outline is the game's: the studio camera's renderer (index 0,
SceneSekaiRenderer) draws the SekaiOutline pass with SekaiCharacterOutlineFeature's widths, coloured half the shaded
surface (the character ambient light's outlineColor (0, 0, 0, 1), outlineBlending 0.5), so it reads as a darker tone
of each part rather than black. The view starts at the game's initial zoom (nearest: the upper body); `setViewZoom`
below 1 runs along the game's zoom to its farthest view at 0.5 (the whole character), above 1 moves closer. The
ShadowTexture the game draws 35 canvas units to the right is left out.
- `captureImage({ height })` renders the current frame off screen as a PNG `height` pixels high (default 2048, 256 up
  to 4096 and the GPU's texture size; the width follows the canvas): the same layout, background (transparent stays
  transparent, straight alpha) and supersampling as the canvas. The canvas is not touched. Archive layout only.
- `destroy()` is idempotent and returns one shared promise. It stops rendering
  immediately, waits for any in-flight load, then releases Three.js, WebGL,
  texture, geometry, animation, and SpringBone resources. Await it when the
  caller needs deterministic cleanup.

The canvas and its CSS remain caller-owned. The kernel does not install a
`ResizeObserver`, pointer handlers, OrbitControls, page visibility handlers,
or product UI.

For page visibility handling, pause only when the product wants to stop
animation work:

```ts
document.addEventListener("visibilitychange", () => {
  if (document.hidden) kernel.pause();
  else kernel.play();
});
```

Calls that mutate the loaded character are serialized inside the engine.
Concurrent `prepare()` calls for the exact same recipe share one request, and
a failed preparation can be retried. The current public API does not advertise
request cancellation or byte-level progress because an aborted fetch alone
cannot safely roll back a partially applied character mutation.

## Runtime Asset Contract

The kernel reads only what `content` supplies: the AssetBundleInfo, the original
bundles it asks for, and master rows. When a role loads, the module worker builds
the role's part list from that character's master rows, resolving each costume to
its bundles as the game's `AssetBundleNames` does against the AssetBundleInfo
(`src/unity/costumeIndex.ts`), then builds parts, textures and motion clips from
the bundles the host returns. Bundles a part depends on are asked for by their own
AssetBundle dependencies. A load asks for, for example: the body, face and
accessory bundles of the selection, `face/common`, `shader/live`,
`model3d/motion/common/default` and the motion bundle; switching motion asks for one
more bundle.

### Raw-bundle mirror layout

`createMirrorContent(baseUrl)` reads a tree laid out like
the raw-bundle mirror (`raw-bundles/<region>/android/`, kept in sync by
`rawsync.py`), with the master tables and the archive background next to it:

- `current.json`: the synced version; its `catalog` names the AssetBundleInfo and its `costumeCatalog` (read first
  when present) the CostumeShop cut of it
- `catalogs/<assetVersion>.msgpack`: the decrypted AssetBundleInfo; `catalogs/<assetVersion>.costume.msgpack` the
  same cut to the kernel's bundles (character models and their music items, the CostumeShop / preview / result
  motions, `model3d/motion/common/default`, `shader/live`) and their dependencies, each row to `bundleName`, `hash`,
  `crc`, `fileSize` and `dependencies` (jp: 6 MB instead of 36 MB)
- catalogs and master slices also come as `<file>.zst` / `<file>.gz` beside the file, for a server's precompressed
  responses (`Content-Encoding`; the browser decodes them); bundles keep the game's LZ4 blocks and have none
- `bundles/<bundle name>.bundle`: decrypted UnityFS, fetched with `?h=<AssetBundleInfo hash>` (the mirror overwrites
  a file in place, so the hash keys the HTTP cache; a Nuverse row has no hash and is keyed `crc<crc>-<fileSize>`)
- `<folder>/<bundle name>-<crc>-<size>.hmv4`, optional, with `"packedFiles": "<folder>/"` in `current.json`: the same bundles
  packed. The names follow from the catalog and never change their content (`immutable`)
- `<folder>/<bundle name>-<crc>-<size>.bundle.br`, optional, with `"packedBundles": "<folder>/"` in `current.json`: the older
  smaller copies, the blocks unpacked and the whole file in Brotli (serve them with `Content-Encoding: br`)

A mirror may have both kinds, one or none, also in the same folder. For each bundle the kernel takes the `.hmv4` file, else the
`.bundle.br` file, else the bundle itself, so a host can move from one kind to the other file by file.

- `master/<table>.json`: the region's haruki-sekai-master files (the eight tables above, read whole once)
- `ui/archive-background/{bg_sekai,tex_sekai_v2_02,tex_transition_01}.png`, only for the `"archive"` background:
  three pictures of the game's player data

The mirror's scope must include `character/motion/costume_setting/` for the Costume and Preview motions.

The en / tw / kr / cn trees are complete and carry the region's own catalog (its parts, presets and dependencies), but
hold only the CostumeShop families, and every bundle jp's tree already has is a hard link to jp's file rather than a
second copy. The Nuverse builds (tw / kr / cn, Unity 2022.3.62) share jp's `shader/live` object ids (the same CAB,
the same 75 Shader path ids), so a region's own costume reads jp's shader bundle as it does its own.

### Static Server Headers

Same-origin hosting is the simplest deployment. For a separate asset origin,
allow the web origin with CORS.

For a mirror tree served to the kernel, `current.json`, the catalogs and the master tables change in place with each
game or masterdata update, so they are revalidated; bundles are requested with their hash and use the asset cache. Use
these response headers:

| File | `Content-Type` | Cache policy |
| --- | --- | --- |
| `.js` / `.mjs` | `text/javascript` | `public, max-age=2592000` |
| `.wasm` | `application/wasm` | `public, max-age=2592000` |
| `current.json`, `catalogs/*`, `master/*` | any | revalidate |
| `bundles/**/*.bundle` | any | `public, max-age=2592000` |
| `**/*.hmv4`, `**/*.bundle.br` (`Content-Encoding: br`) | any | `public, max-age=31536000, immutable` |
| entry HTML | `text/html` | revalidate |

Compress the catalog and master tables in transit (`Content-Encoding`); the browser decodes it.

Use stable per-region runtime URLs and the browser's normal HTTP cache:

```text
/assets/pjsk-3d/<region>/
```

The asset host may additionally provide `ETag` or `Last-Modified`. The kernel
does not create IndexedDB, Cache Storage, a service worker, or a second
persistent asset cache. Browser storage and eviction remain the browser's
responsibility.

## Error Handling

Creation throws synchronously for a missing `content` or a WebGL setup
failure. `load()` rejects for invalid recipes, missing runtime files,
incompatible parts, ambiguous head sources, decode failures, or WebGL/runtime
errors.

```ts
try {
  await kernel.load(recipe);
  kernel.play();
} catch (error) {
  kernel.pause();
  showViewerError(error instanceof Error ? error.message : String(error));
}
```

Error strings are diagnostic and may change. Map them to stable product error
codes in the product backend or UI boundary instead of treating English text
as an API enum. A later valid `load()` may retry the kernel; destroy and
recreate it after a WebGL context loss or runtime-version switch.

## Costume Picker: `listRoleParts(content, roleId)`

From `haruki-3d-engine/costume_shop`. Returns what the kernel builds a role from, without loading any bundle, sharing
the kernel's worker for the same `content` object: `role` (the `character3ds` preset: `bodyCostume3dId`,
`headCostume3dId`, `hairCostume3dId`, with height and skin colors) and `parts`, one per costume of the role (the
character's own costumes, as the game lists them: another character's costume that some `character3ds` row reuses stays
loadable for that preset but is not listed) with
`costume3dId`, `characterId`, `partType` (`body`, `head`, `hair` or `head_optional`), `status` (`"ready"` when its bundle is in the
AssetBundleInfo, `"empty"` for an empty accessory slot, `"missing"`), `packagePath` (the recipe's `headPackagePath`
when one head id has two sources), `headCostume3dAssetbundleType`, `name`, `colorId`, `colorName`,
`costume3dGroupId` and `thumbnailAssetbundleName`. Also `units`, the character's units in `gameCharacterUnits` order
(each a role `<characterId>:<unit>`; as in the game's CostumeShop only Miku, `supportUnitType` "full", has six, with
their own models, preset and motion; every other character, the other Virtual Singers included, only its own), and
`notAvailablePatterns`, the `{ headCostume3dId, hairCostume3dId }` pairs of the role's unit that cannot be worn
together (`costume3dModelNotAvailablePatterns`), and `defaultHairs`, the `{ headCostume3dId, hairCostume3dId }` hair each
head of the role's unit brings (`costume3dModelDefaultHairs`, the game's `GetMasterCostume3dModelDefaultHair`: what the
hair turns to when a head that overrides it is worn). And `motions`, every motion the content has for any role, as a recipe takes it:
`{ motionType, motionRoleId, characterId, unit, figure }` for each unit's CostumeShop (`"costume"`) and Live result
(`"result"`) motion whose bundle the AssetBundleInfo lists, in `gameCharacterUnits` order, then the two `"preview"` loops
(`figure` `"ladies"` / `"mens"`, named by the first unit of that figure). And `sources`, the master data's optional
`costume3dSources` rows of the character handed on as they are (`HarukiCostumeSource`: `costume3dId`, `source`,
`cardSupply`, `originCharacterId`, `year`, `regions`, `releaseAt`; the Haruki mirror's slices carry them for the Toolbox's costume
filters, the kernel does not read them), empty when the host gives none.

## Borrowed Outfits: `listDefaultOutfits(content, characterId)`

From `haruki-3d-engine/costume_shop`. A character's default outfits for the recipe's `bodyFromCharacterId` /
`bodyFromUnit` / `bodyFromCostume3dId`, its own unit first: per unit the CostumeShop offers it (Miku's six, every other
character its one), the unit role's `character3ds` preset body (`preset: true`), then the unit's other default outfits by
id (the bodies named `body_default_*`: the second default outfits such as `body_default_01_v2`, one per unit for Miku,
several for the other Virtual Singers). Each `{ unit, bodyCostume3dId, preset, name, thumbnailAssetbundleName }`.
Shares the kernel's worker and role indexes for the same `content`.

For a server that serves one character's master rows at `master/characters/<id>.json` next to a mirror tree (the
Toolbox backend's `/api/misc/costume3d/<region>/`), use `createMirrorContent(baseUrl, { masterLayout: "characters" })`.

