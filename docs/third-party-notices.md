# Third-party notices

Attribution for third-party assets and libraries redistributed in this repository or in the built Finance-OS application. Update this file whenever an icon set, font, or vendored asset is added or removed.

## Pixel Icon Library (HackerNoon)

Finance-OS vendors a curated subset of the Pixel Icon Library, the catalogue published as "Pixel Icon" on <https://www.shadcn.io/icons/pixel>.

- Creator: HackerNoon
- Project: [Pixel Icon Library](https://github.com/hackernoon/pixel-icon-library) — <https://pixeliconlibrary.com>
- Icon files (`.svg`/`.png`): [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)
- Non-icon files in the upstream repository: MIT

CC BY 4.0 requires appropriate credit, a link to the licence, and an indication of whether changes were made.

**Changes made.** The `regular` SVGs were converted into typed React components under `packages/ui/src/icons/pixel/` by `scripts/vendor-pixel-icons.mjs`. Path geometry is preserved verbatim. The conversion drops the upstream `id`/`data-name` authoring attributes, sets `fill="currentColor"`, and exposes `width`/`height` through a `size` prop so icons inherit Finance-OS colour tokens.

## Phosphor Icons

- Project: [phosphor-icons/react](https://github.com/phosphor-icons/react)
- Package: `@phosphor-icons/react`
- Licence: MIT

Used unmodified, as a dependency of `apps/web`, for the small number of concepts the Pixel Icon set does not cover clearly.

## Tailwind CSS preflight

- Project: [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss)
- File: `preflight.css` from Tailwind CSS 4.3.3
- Licence: MIT

Vendored as `packages/ui/src/styles/preflight.css` so the element reset stays byte-for-byte what the product was designed on after the styling engine moved to Panda CSS. **Changes made.** The `--theme()` font lookups are replaced by the Finance-OS font tokens and the rules are wrapped in the `preflight` cascade layer; the explanatory comments are shortened.

## Pxlkit

- Project: [joangeldelarosa/pxlkit](https://github.com/joangeldelarosa/pxlkit)
- Code packages (`@pxlkit/core`, `@pxlkit/ui-kit`, `@pxlkit/voxel`): MIT
- Icon and visual assets: separately licensed under the upstream `LICENSE-ASSETS`, which requires attribution, with paid no-attribution terms in `COMMERCIAL_TERMS`

**Not currently installed or used.** Pxlkit is reserved for rare expressive surfaces. Before shipping any Pxlkit asset, re-read the upstream `LICENSE-ASSETS` and add the required attribution to this file.

## CHESS LAB engine and chess libraries

- **Stockfish 19** ([official-stockfish/Stockfish](https://github.com/official-stockfish/Stockfish), tag `sf_19`): GPL-3.0. Shipped in the worker image (`infra/docker/Dockerfile`, stage `stockfish`) as the unmodified official `stockfish-linux-x86-64-universal.tar.gz` release asset, pinned by tag and verified by sha256 (`ADD --checksum`). It runs as a separate process over UCI, started by `crates/chess-core`, and is never linked into a BigZoo-OS program. The binary itself is not committed (`crates/chess-core/.engines/` is gitignored).
  - GPL-3.0 obligations as implemented: the image carries the upstream licence text as `/opt/chess/stockfish/Copying.txt` (extracted from the release archive; the build fails if it is missing), the version line as `/opt/chess/stockfish/VERSION`, and `/opt/chess/stockfish/SOURCE.txt` (from `infra/docker/chess/STOCKFISH-SOURCE.txt`), which names the program, version and licence and gives the corresponding source for this exact release: <https://github.com/official-stockfish/Stockfish/tree/sf_19> and the `sf_19` source archive. The image only links to the upstream source; it does not embed it. Because the binary is unmodified and the source is the upstream tag, that link identifies the complete corresponding source. Changing the engine (a patched build or another version) means updating `STOCKFISH-SOURCE.txt`, and shipping a modified build means offering its source yourself.
  - The engine runs only when `CHESS_ANALYSIS_ENABLED=true`. Committed showcase analyses in `packages/chess/data/showcase` record the engine version.
- **cozy-chess** 0.3.4 (Rust move generation in `crates/chess-core`): MIT.
- **chess.js** 1.4.0 (`@finance-os/chess`, benchmark oracle and TypeScript helpers): BSD-2-Clause.
- **ajv** 8.18.0 (dev only, contract fixture validation): MIT.
- CHESS LAB is an independent personal application, not affiliated with or endorsed by Chess.com.

## Related

Icon selection and implementation rules live in the `finance-os-icon-system` skill.
