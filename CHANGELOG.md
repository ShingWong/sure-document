<!-- SPDX-License-Identifier: MIT -->
# Changelog

## [0.4.0] - 2026-12-18

### Fixed — fixed-mode body-box validation and sheet-frame coordinates

- **Positioned boxes are validated against the printable body box.** `E_PAGE`
  now rejects any positioned element (fixed or flow-static) whose geometry
  crosses the sheet margins, a binding gutter or the reserved header/footer
  bands. With sure-ui 0.5.1's print contract, positioned boxes are translated
  by `-margin-left/-margin-top` into the printable sheet and the sheet clips
  overflow, so a box in the margin previously passed the full-sheet check,
  rendered on screen, and was silently clipped or hidden behind furniture on
  paper. `error.details` now carries the body box alongside the geometry.
- **Coordinate frame documented.** Fixed-mode coordinates are sheet-frame
  (margins included); ports of band-oriented designs such as JasperReports
  must add the design's page margins. Rejecting previously accepted
  margin-crossing layouts is a breaking validation change per
  `docs/INVARIANTS.md` §4.2; 0.4.0 is the required minor release before 1.0.
  Migration is to keep every box inside the body box or declare the intended
  margins.
- **Tests.** Regression cases for left/right/top/bottom margin boxes, boxes
  under a running header and over a footer, a binding-gutter box, an inclusive
  body-box boundary, and a flow-static margin box; tests raised to 212.

## [0.3.2] - 2026-12-18

### Furniture heights, per-side margins and print coordinate contract

Additive markup for `@shing.wong/sure-ui@^0.5.1`'s document CSS contract:

- **Per-side margins.** Every sheet emits `--sure-sheet-margin-top`,
  `--sure-sheet-margin-right`, `--sure-sheet-margin-bottom` and
  `--sure-sheet-margin-left` alongside the legacy `--sure-sheet-margin`
  (left-margin alias), so asymmetric margins paint and print correctly.
- **Reserved furniture heights.** Sheets that declare `sheet.header.height` /
  `sheet.footer.height` emit `--sure-sheet-header-height` /
  `--sure-sheet-footer-height`; sure-ui clips furniture to those bands so a
  running header/footer can never overlap the body.
- **Print-positioned body markers.** Positioned body boxes (all elements with
  `x/y/w/h` geometry, including flow-table slices) carry
  `data-sure-positioned`; sure-ui translates those paper-frame boxes into the
  printable origin for print while keeping footer furniture anchored at the
  page bottom.
- **Tests/docs.** Added fixed/flow assertions for margin variables, furniture
  height variables and positioned markers (211 tests total).

## [0.3.1] - 2026-12-16

### Security hardening — SVG sanitizer review findings

Patch release superseding `0.3.0`, which was staged on npm on 2026-12-16 but
never approved or published live. Do not approve the old `0.3.0` stage; it
remains staged until rejected or expired. `0.3.1` keeps the 0.3.0 public
exports, classes and safe document output, and closes the security-review
findings before release.

- **Prototype-safe lookups.** `NAMED_ENTITIES` is a `Map` and `PAPER_SIZES`
  lookups use own-property checks, so `&constructor;`, `&__proto__;`,
  `&toString;`, `&valueOf;`, `&hasOwnProperty;` and prototype paper names fail
  `E_SVG`/`E_PAPER` instead of resolving inherited `Object` members.
- **Strict SVG attribute allowlists.** Paint values accept only safe keywords,
  hex colors, CSS named colors and numeric `rgb()/rgba()/hsl()/hsla()` (rejecting
  `var()`, `image-set()`, `url()` and whitespace-stripped schemes such as
  `java script:`); lengths allow pt/px/pc/mm/cm/in/em/ex/rem/% but reject
  `vw`/`vh`/`calc()`; `viewBox` requires exactly four finite numbers; `role`,
  `fill-rule`, `stroke-linecap`/`linejoin`, `text-anchor`, `dominant-baseline`,
  font and rendering attributes use keyword allowlists; `d`, `points` and
  `transform` are parsed for valid grammar and character classes.
- **IDs, ARIA and nesting.** `id` is accepted only on `<title>`/`<desc>` as a
  unique non-clobbering XML NCName referenced by same-SVG
  `aria-labelledby`/`aria-describedby` and not colliding with generated
  `figure-*-title`/`figure-*-desc` IDs; `aria-*` is restricted to `aria-label`,
  `aria-labelledby`, `aria-describedby`, `aria-hidden` and
  `aria-roledescription` with validation of referenced IDs; nested `<svg>` is
  rejected with `E_SVG`.
- **Options and accessibility validation.** `sanitizeInlineSvg` validates that
  options are a plain object and `alt` is a string of XML characters, so `null`
  options and `{alt: {length: 1}}` fail `E_SVG` (never a bare `TypeError`) and
  NUL in `alt` fails before any output. `alt` no longer injects `aria-label` or
  `role="img"` when the root is `aria-hidden="true"` or presentational
  (`role="presentation"`/`"none"`).
- **AST-aware logo fallback and monochrome paint.** Wordmark fallback now inspects
  the parsed SVG AST and requires a shape primitive or non-whitespace `<text>`,
  so `<svg><g></g></svg>` and `<svg><title>Acme</title></svg>` fall back to the
  wordmark while nested shapes and real text render. Monochrome rewriting trims
  and lowercases paint values, preserving both `none` and `transparent`
  (including padded spellings).
- **Eager parse validation.** `parseLayout` normalises and validates `panels`
  (rejecting panel `image.src` with `E_ASYNC`, consistent with
  `renderDocument`) and validates non-empty inline `image.svg` with `E_SVG` at
  parse time instead of deferring until render.
- **Oversized input pre-scan.** Inputs longer than `SVG_LIMITS.maxBytes` are
  rejected before `svg.trim()`, and `utf8ByteLength(svg)` is computed once for
  in-range inputs.
- **Tests.** Expanded SVG, layout and logo suites cover prototype-name entities
  in text and attributes, ID collisions/clobbering, attribute/ARIA/paint/length
  attacks, nested `<svg>`, options/`alt` validation, hidden/presentational alt
  handling, AST empty-SVG fallback, transparent monochrome preservation, eager
  panel/SVG validation and oversized pre-scan (210 tests total).

## [0.3.0] - 2026-12-16 (staged-but-superseded, not live)

> Superseded by `0.3.1` before npm approval; the staged `0.3.0` package was not
> approved or published live.

### Security hardening — safe inline SVG and inline-only images

- **Allowlist inline-SVG sanitizer (`SURE-DOC-005`).** Replaced the private
  denylist `sanitizeSvg` with one audited, exported primitive
  `sanitizeInlineSvg(svg, { alt?, monochrome? })` plus `SVG_LIMITS`. It parses a
  strict XML subset, allows only `svg`, `g`, `path`, `rect`, `circle`, `ellipse`,
  `line`, `polyline`, `polygon`, `text`, `title`, `desc` and allowlisted
  geometry/paint/transform/accessibility attributes, preserves `title`/`desc`/
  `role`/`aria-*`, and deterministically re-serialises. Scripts, event handlers,
  `foreignObject`/`iframe`/`object`/`embed`/nested documents, `<style>`/CSS
  `url()`/`@import`, `javascript:`/`data:` URLs, external `href`/`xlink:href`/
  `<use>`, DOCTYPE/ENTITY/PI, malformed XML, illegal control characters and
  input over 32 KiB / 512 elements / depth 32 fail closed with the additive
  stable error code `E_SVG`.
- **Inline-only image policy (`SURE-DOC-006`).** Any non-empty `image.src`
  (network, file, relative or data URL) now fails with `E_ASYNC`; inline
  `image.svg` is the only image path. Emitted HTML contains no `<img>`, `<link>`,
  `<script>`, `@import`, external stylesheet, font or image reference.
- **Complete `document-logo` semantics.** `image` now supports `maxHeight`
  (points → `--sure-graphic-max-height`), `monochrome` (currentColor paint,
  including rewriting explicit SVG `fill`/`stroke`/`color` except `none`),
  intrinsic aspect preservation, accessible `alt` (`role="img"`/`aria-label`
  when not authored), and missing/empty/effectively empty SVG falls back to a
  wordmark (`wordmark` string or `{text, size?, bold?, italic?}`, defaulting to
  `alt`) rather than a broken box. Added typed `WordmarkOptions`/
  `WordmarkFallback` and an `E_SVG` catalog entry; `E_ASYNC` now has a raise
  site.
- **Tests/fixtures.** Added `tests/svg.test.ts` (safe-preservation and 40+
  attack-corpus cases), `tests/logo.test.ts`, `fixtures/logo-golden.json`, and
  converted the `SURE-DOC-005`/`SURE-DOC-006` `it.fails` pins to passing tests.

### Compatibility and migration

- Minor bump before 1.0 because previously accepted layouts are now rejected:
  move any `image.src` asset to inline `image.svg` (non-empty `src` raises
  `E_ASYNC`), and replace non-allowlisted SVG markup with allowlisted primitives
  (now raises `E_SVG`). `sanitizeInlineSvg`, `SVG_LIMITS`, the wordmark fallback
  fields and `E_SVG` are additive; fixed-mode geometry, sure-ui classes and
  formatter output are unchanged. Zero runtime dependencies.

## [0.2.2] - 2026-12-15

### Release plumbing

- Add the `repository` and `publishConfig` fields required for npm OIDC trusted
  publishing / sigstore provenance verification; no runtime or API changes.

## [0.2.1] - 2026-12-15

### Release plumbing

- Patch release to validate the GitHub OIDC trusted-publisher release workflow;
  no runtime or API changes.

## [0.2.0] - 2026-12-15

### Flow-mode financial tables

- Multi-page flowing `table` pagination in `mode: "flow"`: tables measure row
  heights (injected oracle, explicit `rowHeight`, or deterministic `body` line
  metrics), cut inside the physical body box after margins, gutter and
  furniture, and emit flat sheet siblings with a repeated `<thead>` on every
  continued sheet. A row is never split; a row taller than the printable body
  still fails `E_LAYOUT` (A33).
- Optional `carryForward` bands: `brought-forward` on continued sheets,
  `carried-forward` on sheets that continue, and optional final `total`, with
  configurable labels and opening balance. Band rows consume measured height so
  they cannot spill past the bottom margin.
- Table columns accept `format`, `pattern`, `accounting`, and `align`;
  `formatCurrency` and `formatNumber` accept `{ accounting: true }` to print
  negatives as `(1,234.56)` (or `($1,234.56)`) while preserving the existing
  minus default. Text elements accept `accounting: true` and `pattern`.
- Flow table geometry is optional (defaults to the body box) and validated
  against the printable body (`E_PAGE`), keeping physical margins authoritative.
- Closed-grammar guards in `layout.guards` (and exported `evaluateGuard`):
  scoped references, arithmetic, comparisons, logical operators, aggregates,
  `count`, and `ifpresent`, parsed by a hand-written micro-parser with no
  `eval`/`new Function`. A failing guard throws `E_GUARD` before any sheet is
  emitted; malformed guards fail with `E_EXPR`/`E_SCOPE_INVALID`.
- Added `trial-balance-100` to `npm run bench`: 5-run median `< 10 ms` gate
  (measured ~0.78 ms on the recorded Linux x64 host) and a 100-row timing test.

### Compatibility

- Additive release; zero runtime dependencies. Existing fixed-mode output and
  default formatter output are unchanged. `Layout.mode` is now always present
  after `parseLayout` and an unknown mode fails `E_LAYOUT`.

## [0.1.0] - 2026-11-19

First stable release. Fixed-mode renderer, closed expression grammar,
sure-ui-bound typography, seeded fixture generator and all documentation gates.
Published under MIT; the GitHub repository is public with PR-only `master`.

## Unreleased

### Performance

- Added `scripts/bench.mjs` and `npm run bench`: 20 warmup + 200 timed renders
  of three synthetic workloads against the built package, reporting median,
  p95 and throughput. README publishes the measured numbers and hardware.

### Documentation

- Removed an absolute local workspace path from AGENTS.md before public release.
- `docs/design.md` is now an append-only Architectural Decision Record. All
  decisions through Phase 4 are accepted and frozen (§1–§13 and §14.2); a change
  must append a dated superseding section, never edit one. AGENTS.md enforces it.
- `docs/plan.md` marks Phase 4 complete and `docs/index.md` checks all links.
- Removed the transient `HANDOFF.md`. Its still-live rules — upstream release
  order, PR/CI/squash flow, 2FA approval of staged publishes, the seven-day
  expiry, and the refusal to weaken tests — now live in
  `AGENTS.md §Release mechanics`. Reading orders and doc maps no longer link to it.

### Phase 4 — fixed-mode renderer

- Added `renderDocument`/`renderPanel`: layout + rows → flat `sheets[]` HTML,
  renderer-owned `@page` geometry, sheet-level furniture, escaped text and
  sure-ui 0.3.7 class names only.
- Bound typography to `SURE_TYPOGRAPHY` from sure-ui 0.3.7 via a checked-in
  generated map with a `check:typography` drift gate; zero runtime dependencies.
- Rewrote `evaluate` to the strict `@`/`.` grammar with five aggregates,
  `ifpresent` and `E_SCOPE_INVALID`; removed the hard-coded `FONT_TOKENS` list.
- `npm run verify` is green, including `check:exports` (3 subpaths).

### Upstream releases (Phases 1–2)

- `@shing.wong/sure-ui` 0.3.6 published: the `document` and `figure` blocks,
  print rules, tokens-only CSS, and a regenerated additive-only compose fixture.
- `@shing.wong/sure-factor` 0.6.0 published: the five catalog extension keys,
  projection-safe guard validation, and the report-module generator. The
  template class-coverage guard was not weakened.

### Phase 0.5 — documentation/test harness (scaffolding)

- Added `package.json` (`@shing.wong/sure-document`, MIT, ESM, zero runtime
  dependencies), `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`.
- Added gates: `check:exports`, `check:errors` (src ↔ `docs/errors.md`, both
  directions), `check:docs` (link targets, heading anchors, no orphan docs), and
  `check:examples` (generated-example replay). Each is unit-tested against a
  deliberately broken input in `tests/gates.test.ts`.
- Added `fixtures/generate.ts`: seeded PRNG, three shapes, synthetic-only data,
  `generatedAt` derived from the seed's digits (no clock, no `Math.random`).
- Generated `examples/fixed-record.json`, `examples/flow-rows-40.json` and
  `examples/series-bars.json` from seed `20261119`.
- Documented the `--silent` needed to redirect the generator's JSON cleanly.

The renderer and the A1–A33 acceptance tests (Phases 4–5) are deliberately out
of scope: `check:exports` stays red until their modules are built.
