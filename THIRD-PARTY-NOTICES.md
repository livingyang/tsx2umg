# Third-party notices

The plugin and the tooling in this repository ship **no binary assets**: no `.ttf`/`.otf`, no `.png`,
no `.uasset`. Everything that ends up in a widget blueprint is generated from source at bake time.

## Fonts

| What | Where it comes from | License position |
|---|---|---|
| Fixture font (`F_Title_Face` in the acceptance pages) | The host machine's own font, copied by `scripts/make-fixtures.ps1` from `%WINDIR%\Fonts\arial.ttf` into `build/art/title.ttf` (git-ignored), overridable with `$env:TSX2UMG_FONT` | **Not redistributed.** Arial is not open-licensed, so the file never enters the repository; each machine bakes with whatever face it already has installed. |
| A font you choose to bake | `TSX2UMG_FONT=<path>` | Yours to declare. |

### If you bake an OFL font

Because the repository carries no font files, there is nothing to accompany with an license text
today. When you point the pipeline at an SIL Open Font License face (Inter, Noto Sans, Source Han
Sans, …), the license obligations are yours to satisfy per OFL §1–§3:

1. Keep the font's own `OFL.txt` (or `LICENSE`) next to wherever you store the font **outside** this
   repository, and ship it with the built game.
2. If you bake a **subset**, OFL §3 asks you to rename it: a modified/subsetted font must not use the
   Reserved Font Name. Concretely, name the baked asset something like `F_InterSubset`, not
   `F_Inter`.
3. Do not commit the font file into this repo; add it to `.gitignore` alongside `build/art/`.

The importer prints a warning when an inline font exceeds 512 KB so the size cost stays visible
(see `docs/ROADMAP.md` §4.3 for why subsetting is not bundled: the pipeline forbids Python and
third-party binaries, so `pyftsubset`/`fonttools` cannot be part of it).

## Engine content

The plugin reads engine styles (`FCheckBoxStyle`, `FSliderStyle`, `FSpinBoxStyle`, default fonts) at
bake time. Nothing engine-owned is copied into this repository.

## Python / third-party binaries

None. The author side is TypeScript + Bun; the baker is a pure C++ editor plugin. The only external
programs invoked are the engine's own `UnrealEditor-Cmd.exe` and a local Chromium/Edge for the web
side screenshots.
