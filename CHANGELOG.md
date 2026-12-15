# Changelog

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
