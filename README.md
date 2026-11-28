# TSX2UMG

[![ci](https://github.com/livingyang/tsx2umg/actions/workflows/ci.yml/badge.svg)](https://github.com/livingyang/tsx2umg/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Bake typed TSX templates into **native UMG Widget Blueprints** — offline, no runtime, no Figma, no Python.

You write a page as restricted TSX (`.umg.tsx`). The tags are a whitelist, so a tag or prop UMG cannot bake is a **TypeScript compile error**, not a runtime failure. The page compiles to `umg-ir/1`, and a single C++ editor plugin bakes that IR into `WBP_*.uasset` plus auto-imported Texture / FontFace assets. The shipped game contains no JS, no CEF, no JSON parser: nothing knows the UI was authored as TSX.

```tsx
// examples/main-menu.umg.tsx
<canvas>
  <image name="Img_Bg" anchors="fill" src="T_Bg" stretch="fill" />
  <text name="Txt_Title" anchors="top-left" offsets={[0, 120, 1920, 220]} text="TSX2UMG" size={72} justify="center" />
  <vbox name="Box_Actions" anchors="bottom-center" offsets={[-200, -260, 200, -120]}>
    <button name="Btn_Start"><text text="Start" textKey="mainmenu.start" /></button>
  </vbox>
</canvas>
```

## Why this exists

Design-tool pipelines (Figma/PSD/`.pen`) translate pixels into widgets; LLM pipelines (`.llmui`) translate JSON into widgets. Both let you write something the baker will only reject **after** a UE launch. TSX2UMG moves that check into the editor: the whitelist *is* `JSX.IntrinsicElements`, so typos surface in `tsc` and in `bun run check` in milliseconds.

See [docs/landscape.md](docs/landscape.md) for the survey of existing projects and the exact differences (Figma2UMG, UI Widget Builder, LLMDynamicUI, UMGBridge, Pencil2UMG).

## Layout

```
Plugins/TSX2UMG/        C++ editor plugin: IR -> WidgetBlueprint, asset import, screenshot test
tools/tsx2umg/          Bun workspace: JSX runtime, check, preview, CLI, unit tests
Host/Host.uproject      Minimal host project for baking (no C++, no content required)
docs/                   design doc, IR contract, competitive survey, extraction plan — plus the Pages site
docs/index.html         generated comparison viewer (`bun run site`), docs/previews/ its screenshots
```

## Requirements

- Unreal Engine editor: **4.27 (4.27.2) is the verified daily-dev target**; 5.7 keeps its code path but the host project is pinned to 4.27. 5.0–5.6 / 5.9 are not adapted (see design doc §3.3)
- Visual Studio 2022 works for 4.27 as-is (verified with MSVC 14.43 — only a "newer than VS2019" warning)
- [Bun](https://bun.sh) ≥ 1.3 for the author-side toolchain

The plugin itself does not need Bun, Node, Python or any third-party plugin.

## Quick start

```bash
cd tools/tsx2umg
bun install
bun run typecheck                 # tsc --noEmit: whitelist + prop types
bun run check                     # type check + IR validation, same errors the baker enforces
bun run ir                        # -> build/main-menu.ir.json
bun run preview                   # -> build/preview/main-menu.html (static DOM preview)
```

Baking needs an engine and a project. First make the repo-root plugin visible to `Host/`
(UE only scans `<Project>/Plugins`; this creates a junction/symlink, nothing is copied):

```bash
pwsh scripts/link-host.ps1        # Windows
./scripts/link-host.sh           # macOS / Linux
pwsh scripts/make-fixtures.ps1   # optional: gradient PNG + local TTF -> build/art
```

Then discovery, not configuration:

```bash
export UE_ROOT="C:/Program Files/Epic Games/UE_4.27"    # optional, auto-detected if standard
export TSX2UMG_ENGINE=4.27                              # optional pin; discovery otherwise prefers the newest install
export TSX2UMG_PROJECT="C:/path/to/Host/Host.uproject"  # optional, nearest .uproject upward otherwise
bun run bake --assets build/assets.json --report build/bake-report.json
bun run shot /Game/Generated/UI/WBP_MainMenu --out build/shots/umg_main-menu.png
bun src/cli.ts verify examples/main-menu.umg.tsx --assets build/assets.json   # check → ir → preview → bake → 两张图
bun run site                       # build/shots → docs/ = the Pages site (Web vs UMG comparison)
```

Exit codes follow the report contract: `0` ok, `2` author-fixable, `3` execution failure.

## Comparing Web and UMG

`docs/` is the GitHub Pages root. `bun run site` copies every `{web,umg}_<slug>.png` pair from
`build/shots/` into `docs/previews/` and writes a self-contained `docs/index.html`: **side by side**,
**slider** (drag the divider) and **diff** (per-pixel subtraction, amplified ×4, with the mean |Δ|
and the share of pixels above 8 computed live in the browser). No framework, no CDN, no build step —
what is committed is exactly what Pages serves. Deep links: `?page=<slug>&mode=side|slider|diff&split=<0-100>`.

## Design guarantees

- **Offline**: the IR is a build intermediate. It never enters `Content/`, never enters the package.
- **Deterministic**: the same page produces byte-identical IR; the baker fills widget-variable GUIDs itself so re-bakes are stable.
- **Generated is generated**: baked blueprints live in `/Game/Generated/UI` and are overwritten on re-bake; hand-editing them is not a supported workflow (same conclusion as UI Widget Builder).
- **No runtime**: plugin modules are `Type: Editor` only.

## Status

Working today: TSX → IR → WBP bake, texture/font import (CJK renders correctly), channel-B screenshot via `FWidgetRenderer`, and **dual-render acceptance** — `shot-web` (headless Edge) and `shot` (UMG) both driven by `bun src/cli.ts verify`, with colour matched to within 2/255. The whole chain is verified end-to-end on **4.27.2**; `Host/Host.uproject` is pinned to `4.27`, and the per-generation differences live in `TSX2UMGCompat.cpp` only (the G3/5.7 path is kept in the same file but is no longer the host's target).

**Twenty-two widget types** are whitelisted and bake end-to-end: `canvas vbox hbox overlay grid uniformgrid wrap scroll switcher sizebox scalebox border button checkbox slider spinbox progress image text richtext spacer`, plus `<wbp ref="Card" />` for sub-widget instances. `examples/controls-gallery.umg.tsx` instantiates every plain tag in a single page and `examples/component-host.umg.tsx` places sub-widgets four different ways; `bun src/cli.ts verify <page>` produces the two comparison screenshots for either.

Known gaps: `CheckBox`/`Slider` keep the engine's default Slate skin (behaviour matches, look does not); `<richtext>` needs an explicit `font` (no Slate fallback face, and no inline markup without a style row set); sub-widget instances cannot take blueprint-variable props yet; `list/tile/tree/combo/retainer/blur` are still out of the whitelist (the first three need an entry widget and a runtime item source, which offline baking cannot provide); `Overlay` layers intentionally overlap; compression strategy for imported textures; `-Force` fingerprint check; channel for 4.27 / 5.0–5.6 / 5.9.

Layout parity used to be "close but not equal"; the 2026-11-28 pass closed the long-standing deltas (canvas offset semantics — `UCanvasPanelSlot` stores width/height, not right/bottom edges; vbox child width; button tint — `SetBackgroundColor` is a multiplier over a gradient brush; font metrics — `FSlateFontInfo::Size` is points, not pixels) and made progress bars and buttons draw from flat brushes so 4.27 and 5.x bake the same look. Remaining per-pixel distance is text antialiasing plus the two engine-skin widgets (`CheckBox`, `Slider`). The `main-menu` page measures 1.53/255 mean channel difference with 1.4% of pixels off.

Pick up from [docs/HANDOFF.md](docs/HANDOFF.md) — it lists exact commands, engine API facts, and the "do not retry" list.

## License

Apache-2.0. See [LICENSE](LICENSE) and [PROVENANCE.md](docs/PROVENANCE.md) for the history of this repository.

