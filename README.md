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
docs/                   design doc, IR contract, competitive survey, extraction plan
```

## Requirements

- Unreal Engine 5.x editor (verified on 5.7; 4.27/5.0–5.6/5.8–5.9 branches are planned, see design doc §3.3)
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
export UE_ROOT="C:/Program Files/Epic Games/UE_5.7"     # optional, auto-detected if standard
export TSX2UMG_PROJECT="C:/path/to/Host/Host.uproject"  # optional, nearest .uproject upward otherwise
bun run bake --assets build/assets.json --report build/bake-report.json
bun run shot /Game/Generated/UI/WBP_MainMenu --out build/shots/umg_main-menu.png
bun src/cli.ts verify examples/main-menu.umg.tsx --assets build/assets.json   # check → ir → preview → bake → 两张图
```

Exit codes follow the report contract: `0` ok, `2` author-fixable, `3` execution failure.

## Design guarantees

- **Offline**: the IR is a build intermediate. It never enters `Content/`, never enters the package.
- **Deterministic**: the same page produces byte-identical IR; the baker fills widget-variable GUIDs itself so re-bakes are stable.
- **Generated is generated**: baked blueprints live in `/Game/Generated/UI` and are overwritten on re-bake; hand-editing them is not a supported workflow (same conclusion as UI Widget Builder).
- **No runtime**: plugin modules are `Type: Editor` only.

## Status

Working today: TSX → IR → WBP bake, texture/font import (CJK renders correctly), channel-B screenshot via `FWidgetRenderer`, and **dual-render acceptance** — `shot-web` (headless Edge) and `shot` (UMG) both driven by `bun src/cli.ts verify`, with colour matched to within 2/255.

Known gaps: four layout/metrics parity deltas between the web preview and the baked UMG (vbox child width semantics, ~130px content offset, button tint, font metrics); compression strategy for imported textures; `-Force` fingerprint check; channel for 4.27 / 5.0–5.6 / 5.9.

Pick up from [docs/HANDOFF.md](docs/HANDOFF.md) — it lists exact commands, engine API facts, and the "do not retry" list.

## License

Apache-2.0. See [LICENSE](LICENSE) and [PROVENANCE.md](docs/PROVENANCE.md) for the history of this repository.

