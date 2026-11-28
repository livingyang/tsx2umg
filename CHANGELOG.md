# Changelog

## 0.2.0 — 2026-11-28

First standalone release of TSX2UMG: the pipeline extracted from `livingyang/puerts-web` and rehomed.

**Pipeline (C++ editor plugin, `Plugins/TSX2UMG`)**

- `umg-ir/1` → `UWidgetBlueprint`: 9 widget classes (CanvasPanel / VerticalBox / HorizontalBox / Overlay / SizeBox / Button / Image / TextBlock / Spacer), canvas slots + box slots, styles, brushes, localizable text.
- Asset import without the asset-import subsystem: textures through `AssetImportTask` + `UTextureFactory` (no mipmaps, `TC_Default`), fonts by building `UFontFace` directly (`InitializeFromBulkData` + `CacheSubFaces`) because `UFontFileImportFactory` needs `GEditor` and crashes under commandlet.
- Commandlet `-run=TSX2UMG` with `-Ir / -Assets / -Out / -Report / -Force`; always writes `tsx2umg-report/1`; exit codes 0 / 2 / 3.
- Channel-B screenshot: `TSX2UMG.Shot` automation test wrapping the widget in an `SConstraintCanvas` and rendering through `FWidgetRenderer`.
- Version adapters isolated in `TSX2UMGCompat.cpp`; `.uplugin` carries no `EngineVersion`, loads at `Default` phase.

**Author side (`tools/tsx2umg`, Bun)**

- Restricted TSX: lowercase tags only, whitelist exported as `JSX.IntrinsicElements` from the runtime module; unknown tags and wrong props are `tsc` errors.
- CLI: `check / ir / preview / bake / shot / verify`, exit codes matching the bake report contract.
- DOM-based static preview (`position:absolute` + `calc()`), including the point-anchor width rule (`right - left`, not `(MaxX-MinX)%`).
- Replaced the Node era transpile step: Bun evaluates TSX natively, so `compile.ts` (transpileModule + temp `.mjs` + specifier rewriting) is gone; one tsconfig serves both Bun and `tsc` (paths map `jsx-runtime` **and** `jsx-dev-runtime`).
- Engine/project discovery instead of hard-coded paths: `UE_ROOT` / `TSX2UMG_PROJECT`, else standard install dirs and the nearest `.uproject` upward.
- Unit tests on `bun test`: IR shape, determinism, localizable keys, and eight `check` error cases.

**Repo**

- `Host/Host.uproject`: minimal bake host (no Source, no Content); plugin reached through a junction created by `scripts/link-host.ps1`.
- Apache-2.0, CI for the author side and a guard that version macros stay in the compat file.
- `docs/landscape.md`: survey of Figma2UMG, UI Widget Builder, Pencil2UMG, LLMDynamicUI, UMGBridge, Figma2Unreal, with the four points that separate this project.

**Known gaps**

- Screenshot path samples the background brush as flat 0.5-alpha gray (resource not sampled by the renderer).
- Imported `UFontFace` renders CJK as `BASIC LATIN` boxes; needs a runtime `UFont` with a composite fallback.
- `-Force` parsed but not wired into the overwrite decision; report stats `variables` still counts contracts.
- Compatibility branches for 4.27 and 5.0–5.6 / 5.8–5.9 exist only for 5.7.
