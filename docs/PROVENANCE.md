# Provenance

This repository was extracted from `livingyang/puerts-web` with history preserved, then rearranged.

- Source repository: `livingyang/puerts-web` (private at extraction time)
- Source tag: `v0.2.0` (`"TSX2UMG M0/M1 + author-side TSX workspace, ready for extraction"`)
- Extracted paths: `PuertsWebDemo/Plugins/TSX2UMG`, `tsx2umg/`, `docs/web-to-umg-design.md`, `docs/landscape.md`, `docs/tsx2umg-extraction-plan.md`
- Path rewrites: `PuertsWebDemo/Plugins/TSX2UMG` → `Plugins/TSX2UMG`; `tsx2umg/` → `tools/tsx2umg/`
- Extraction tool: `git-filter-repo`
- Date: 2026-11-28

What was **not** carried over, on purpose:

| Left behind | Why |
|---|---|
| `PuertsWebDemo` project itself (`Config/`, hand-made `Content/UMG`, Puerts plugins) | Host project; this repo ships `Host/Host.uproject` instead |
| `Content/Generated/UI/**` `.uasset` files | Bake output; regenerated, never committed |
| `art/*.ttf` | Arial has no redistribution right; fixtures use the locally installed font via `TSX2UMG_FONT` |
| `build/umg/**` reports, logs, screenshots | Build artifacts |

The extraction plan that drove this move is kept as [docs/extraction-plan.md](docs/extraction-plan.md) — read it as a decision record, not as a to-do list.
