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

- Unreal Engine editor: **4.27 (4.27.2)** and **5.7** are both verified end-to-end, each with its own host project (`Host/` → 4.27, `Host57/` → 5.7). 5.0–5.6 / 5.9 are not adapted (see design doc §3.3)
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
pwsh scripts/make-fixtures.ps1   # optional: gradient PNG + 9-slice card PNG + local TTF -> build/art
```

Then discovery, not configuration:

```bash
export UE_ROOT="C:/Program Files/Epic Games/UE_4.27"    # optional, auto-detected if standard
export TSX2UMG_ENGINE=4.27                              # optional pin; discovery otherwise prefers the newest install
export TSX2UMG_PROJECT="C:/path/to/Host/Host.uproject"  # optional, nearest .uproject upward otherwise
bun run bake --assets build/assets.json --report build/bake-report.json
bun run shot /Game/Generated/UI/WBP_MainMenu --out build/shots/4.27/umg_main-menu.png
bun src/cli.ts verify examples/main-menu.umg.tsx --assets build/assets.json   # check → ir → preview → bake → 两张图
bun src/cli.ts verify examples/components/stat-card.umg.tsx --component        # 组件页：/Game/Generated/UI/Components
bun run site                       # build/shots → docs/ = the Pages site (Web vs UMG comparison)
bun run accept                     # 八页重出 + 重建站点 + 对比基线门禁（exit 2 = 布局回归）
bun run site:check                 # 只查已提交的 docs/（无引擎，CI 用）
```

Exit codes follow the report contract: `0` ok, `2` author-fixable, `3` execution failure.

## Comparing Web and UMG

`docs/` is the GitHub Pages root. `bun run site` copies every `{web,umg}_<slug>.png` pair from
`build/shots/<engine>/` into `docs/previews/<engine>/<slug>/` and writes a self-contained
`docs/index.html`: **side by side**, **slider** (drag the divider) and **diff** (per-pixel subtraction,
amplified ×6). The engine selector follows the directories on disk (`4.27`, `5.7`, …), so the same
page can be compared across engines without any build-time switch.

The diff view is a diagnostic, not just a picture: a threshold box (0–64, default 8) redraws with only
the pixels above it, two profile canvases show how many pixels per column/row miss the threshold
(a peak is the row where a widget is off), and a best-shift search reports the translation that
minimises the difference — a large drop means the whole page is offset, a small one means the
difference is local. Every page also carries its known gaps, and the baseline numbers from build time
are shown next to the live measurement.

`bun run accept` is the gate: it re-renders the eight acceptance pages on both channels, rebuilds the
site from those screenshots, and asserts each page against `tools/tsx2umg/accept-baseline.json`
(`mean` and `>threshold` share, plus a small cross-machine tolerance). Any structural change — a
widget that moved, a rescaled font, a changed brush — pushes past the tolerance and the command
exits `2`. `--no-verify` reuses the screenshots already on disk; `--update` re-records the baseline;
`--ci` checks only the committed site (manifest ↔ files ↔ viewer, no external script/CSS,
`.nojekyll`, baseline coverage, size budget) and runs in CI.

No framework, no CDN, no build step — what is committed is exactly what Pages serves. Opening
`docs/index.html` straight from disk works for side-by-side and slider; the diff view needs
`http(s)` because a `file://` image taints the canvas (the viewer says so instead of failing silently).
Deep links: `?engine=<ver>&page=<slug>&mode=side|slider|diff&split=<0-100>&t=<threshold>`.

## Design guarantees

- **Offline**: the IR is a build intermediate. It never enters `Content/`, never enters the package.
- **Deterministic**: the same page produces byte-identical IR; the baker fills widget-variable GUIDs itself so re-bakes are stable.
- **Generated is generated**: baked blueprints live in `/Game/Generated/UI` and are overwritten on re-bake; hand-editing them is not a supported workflow (same conclusion as UI Widget Builder).
- **No runtime**: plugin modules are `Type: Editor` only.

## Status

Working today: TSX → IR → WBP bake, texture/font import (CJK renders correctly), channel-B screenshot via `FWidgetRenderer`, and **dual-render acceptance** — `shot-web` (headless Edge) and `shot` (UMG) both driven by `bun src/cli.ts verify`, with colour matched to within 2/255. The whole chain is verified end-to-end on **4.27.2** and **5.7**; `Host/Host.uproject` is pinned to `4.27`, `Host57/Host57.uproject` to `5.7`, and each keeps its own `Content/Generated` so a newer bake can never overwrite the older assets. Both binaries coexist (`UE4Editor-TSX2UMG.dll`, `UnrealEditor-TSX2UMG.dll`); the per-generation differences live in `TSX2UMGCompat.cpp` only.

**Twenty-two widget types** are whitelisted and bake end-to-end: `canvas vbox hbox overlay grid uniformgrid wrap scroll switcher sizebox scalebox border button checkbox slider spinbox progress image text richtext spacer`, plus `<wbp ref="Card" />` for sub-widget instances. `examples/controls-gallery.umg.tsx` instantiates every plain tag in a single page and `examples/component-host.umg.tsx` places sub-widgets four different ways; `bun src/cli.ts verify <page>` produces the two comparison screenshots for either.

Sub-widget instances take **per-instance `props`**: `<wbp ref="StatCard" props={{ CardValue: { text: '12.4k' }, CardLabel: { color: '#6FB3FFFF' } }} />`. Nothing runs at runtime here, so the CLI bakes a *variant* of the component (`WBP_StatCard__<hash6>`, hash of the props JSON) with the overrides applied to the named children, and identical props collapse into one asset. The baker and the preview both treat the variant as an ordinary component — a reference is still a reference. See [docs/web-to-umg-design.md §4.6.1](docs/web-to-umg-design.md).

Known gaps: `CheckBox` / `Slider` / `SpinBox` are pinned to one flat spec instead of the engine's per-generation skin — a checkbox that only changes colour (a tick glyph would need an imported texture), a slider with a track and a square thumb (UMG has no "filled" segment, so the preview must not draw one), and a spin box whose background is flat but whose arrows and inner text field stay the engine's; `<richtext>` needs an explicit `font` (no Slate fallback face, and no inline markup without a style row set); instance `props` cover only `text` and `color` literals (no size, no runtime variable — this pipeline bakes no graphs); inline fonts are never subsetted (no Python, no third-party binaries), so a CJK face lands in the package as 10 MB+ and the importer only warns above 512 KB; `list/tile/tree/combo/retainer/blur` are still out of the whitelist (the first three need an entry widget and a runtime item source, which offline baking cannot provide); `Overlay` layers intentionally overlap; `-Force` fingerprint check; channel for 4.27 / 5.0–5.6 / 5.9.

Brush gaps worth knowing before you author art: nine-slice lives in `brush.margin`, which is a **texture fraction (0–1)** — `0.25` on a 64px texture is a 16px corner, `16` silently saturates Slate's UV math (four corners flood the widget, the middle disappears); `drawAs="border"` gets baked but has no tintable CSS equivalent, so `check` reports it as a non-fatal `W_IR_SCHEMA`; the preview's nine-slice path is `-webkit-mask-box-image`, so non-Chromium browsers fall back to `border-image` (geometry holds, tint does not); a `<border>` brush with `drawAs`/`margin` is still ignored by the baker — nine-slice cards go on `<image>`.

Layout parity used to be "close but not equal"; the 2026-11-28 pass closed the long-standing deltas (canvas offset semantics — `UCanvasPanelSlot` stores width/height, not right/bottom edges; vbox child width; button tint — `SetBackgroundColor` is a multiplier over a gradient brush; font metrics — `FSlateFontInfo::Size` is points, not pixels) and made progress bars, buttons, checkboxes, sliders and spin boxes draw from flat brushes so 4.27 and 5.x bake the same look. Remaining per-pixel distance is text antialiasing, the spin box's inner text field (its own engine style), and whatever the flat spec deliberately leaves out (see the brush gaps above).

Measured at full resolution, threshold 8, eight pages × two engines: `main-menu` 1.48/255 (1.31% of pixels off), `component-host` 7.56 (5.96%), `controls-gallery` 6.09 (6.61%), `nine-slice` 0.37 (0.77%), and the two component pages `stat-card` 9.90 (8.56%) / `stat-pair` 9.73 (8.41%), with the two probes at 0.00 (0.00%) and 3.12 (1.96%). `component-host` moved up from 6.66/5.19 because the page grew a third card (two of them `props` variants) — the page mean is area-weighted and text antialiasing is the floor; the pixels themselves are unchanged elsewhere. The 4.27 and 5.7 numbers differ only in the second decimal — the residual gap is web-vs-UMG text/shape rendering, not engine-vs-engine drift.

Where that residual comes from is no longer a guess: `examples/anchor-probe.umg.tsx` puts five solid squares at exactly known canvas rects and measures **0.00 / 0.00%** on both channels and both engines, so the render target, the DPI scale and the root inset are exact — one design pixel is one image pixel. The difference is glyph rasterization: `examples/text-probe.umg.tsx` (text only) measures 3.12 / 1.96%, and per-string measurement shows UMG glyphs start within 0-1px of the browser's but are **2–5% smaller** (Slate's hinting vs the browser's raster). A page-level best-shift of (8,4) is text edges chasing each other, not a translation. Comparing the 4.27 and 5.7 UMG renders directly gives mean 0.000–0.128.

Nine-slice is measured too, not eyeballed: `examples/nine-slice.umg.tsx` puts one 64px rounded card texture at four widget sizes (180×90 / 260×250 / 420×60 / 420×80) in four tints, plus a plain-stretch control and two cases *smaller* than twice the corner (`CardTiny` 24×24, `CardSquat` 96×18), and lands at **0.37 / 0.77%** — identical on 4.27 and 5.7. Corners stay 16px at every size, in both the UMG bake and the browser preview, because both consume the same fraction-to-pixel conversion; and when the widget is smaller than 2×the corner both sides clamp the corner to `min(w,h)`, so 24×24 becomes one rounded blob and 96×18 a pill on both channels.

Pick up from [docs/HANDOFF.md](docs/HANDOFF.md) — it lists exact commands, engine API facts, and the "do not retry" list; [docs/ROADMAP.md](docs/ROADMAP.md) is the prioritised list of what is left.

## License

Apache-2.0. See [LICENSE](LICENSE) and [PROVENANCE.md](docs/PROVENANCE.md) for the history of this repository. No binaries ship — no fonts, no images, no `.uasset` — so there is no third-party asset licence to carry; [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) explains the one exception (the fixture font is the host machine's own Arial, never committed) and what to do if you bake an OFL face.


