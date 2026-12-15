# Asset pipeline

All commands are idempotent; reruns skip unchanged work. After a fresh clone run `pnpm install && pnpm exec playwright install chromium && pnpm assets:all` before tests/game: runtime GLB/texture files (`assets/processed/`) and thumbnails are generated locally, not stored in Git. The committed registry lists expected paths. Downloads require network (~47 MB of source files), unless you already have cached archives.

| Command                                                    | Does                                                                                                                                                                            | Writes                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm assets:discover`                                     | Fetches each source page, verifies license text, resolves the public download (Kenney download id, GitHub commit + LICENSE.txt, Poly Haven API files). No archive download.     | `assets/manifests/downloads.json`                                                                    |
| `pnpm assets:download`                                     | Downloads (resume via HTTP Range on `.part`, retry with exponential backoff on network/429/5xx), SHA-256 (+ Poly Haven MD5 check), duplicate detection by hash, safe extraction | `assets/sources/<id>/`, `assets/raw/<id>/`                                                           |
| `pnpm assets:import`                                       | Selects files by per-pack rules, converts (Blender for FBX/OBJ/DAE/BLEND if present), normalizes to meters / Y-up / bottom-center pivot                                         | `assets/staging/<category>/*.glb`, `assets/manifests/import.json`                                    |
| `pnpm assets:optimize [--profile preview\|standard\|high]` | dedup, prune, resample, weld, meshopt (see profiles)                                                                                                                            | `assets/processed/...`, `assets/manifests/optimize*.json`                                            |
| `pnpm assets:validate`                                     | Khronos glTF-Validator on every processed GLB; non-zero exit on errors                                                                                                          | `assets/manifests/validation.json`                                                                   |
| `pnpm assets:thumbnails [--force]`                         | Renders 256 px WebP thumbnails from the processed GLBs in headless Chromium (WebGL)                                                                                             | `assets/thumbnails/*.webp`                                                                           |
| `pnpm assets:report`                                       | Builds the typed registry (Zod-validated), verifies rig families, licenses, pending list, Markdown report with disk usage                                                       | `assets/manifests/registry.json`, `pending-assets.json`, `assets/licenses/*`, `docs/asset-report.md` |
| `pnpm assets:all`                                          | All of the above in order                                                                                                                                                       |                                                                                                      |

`--only <sourceId>` limits discover/download/import/optimize to one source.

## Acquisition rules

- Only public, unauthenticated mechanisms the sites themselves use: Kenney's `/download-link/<id>` signed URL
  (same request the page's Download button makes, with the page cookie and referer), GitHub codeload archives
  pinned to a commit, Poly Haven's public API. Generic `User-Agent: Room404-asset-pipeline/0.1`.
- Anything needing a human (itch.io name-your-price dialog, Google Drive folders, logins, payment) is `method: manual`,
  recorded in `pending-assets.json`, and picked up from `assets/sources/manual/` once a person drops the file there.
- Signed URLs expire, so `downloads.json` stores the stable source page, not the token URL.

## Safe extraction (`tools/asset-pipeline/src/extract.ts`)

Rejects absolute paths, drive letters, `..` segments, entries resolving outside the destination, NUL bytes and
symlink entries (unix mode `S_IFLNK`); caps total uncompressed size at 4 GB. Tested with crafted hostile zips.

## Normalization (`importer.ts`)

- Static meshes: wrapped in a root node (scale = pack `unitScale`, translate to bottom-center), then flattened and
  transforms baked into vertices. Normals generated only when missing.
- Skinned/animated: only the wrapper scale is added; vertices, weights, inverse bind matrices, morph targets and
  clips are not modified.
- Extra scenes are dropped; one default scene remains.
- Blender (`tools/blender/convert_to_glb.py`) converts FBX/OBJ/DAE/BLEND to GLB without applying modifiers. Not
  needed for the current packs (all ship glTF). Detection: `BLENDER_BIN`, `blender` on PATH, default macOS/Windows paths.
  Install: macOS `brew install --cask blender`; Linux: distro package or blender.org tarball; Windows: `winget install BlenderFoundation.Blender`.

## Optimization profiles

| Profile            | Static meshes                                                            | Skinned meshes                                    | Textures       | Output                         |
| ------------------ | ------------------------------------------------------------------------ | ------------------------------------------------- | -------------- | ------------------------------ |
| preview            | dedup, prune, weld, simplify (ratio 0.5, error 0.01), quantize + meshopt | dedup, prune, resample, meshopt (no quantization) | resized to 256 | `processed/_profiles/preview/` |
| standard (runtime) | dedup, prune, weld, quantize + meshopt                                   | same as preview                                   | unchanged      | `processed/`                   |
| high               | dedup, prune, weld                                                       | dedup, prune, resample                            | unchanged      | `processed/_profiles/high/`    |

Triangle budgets (`TRIANGLE_BUDGETS`) only warn; nothing is simplified to meet them in standard/high.

KTX2/Basis: not applied. Every model texture in the current packs is a small palette atlas (Kenney colormap,
KayKit gradient) where block compression smears palette cells; Poly Haven floor maps are 1k JPG. Add a KTX2 step
(`toktx` + glTF Transform `toktx()`) when larger painted textures arrive.

## Registry

`assets/manifests/registry.json`, schema `RegistryEntry` in `packages/asset-core/src/schemas.ts`.
Per-asset `version` increments when that entry changes; registry `version` increments when anything changes.
`provenance` marks `measured` (bounds, stats), `source` (from the pack) and `authored` (interaction points/tags from
`configs/assets/overrides.json`). Authored data is never labelled measured.

## Validation results

Khronos glTF-Validator 2.0.0-dev.3.10: 0 errors on all processed files. 40 warnings
`NODE_SKINNED_MESH_NON_ROOT` on the 20 characters (2 meshes each); the same warnings exist in the original
Kenney files, three.js renders them correctly.
