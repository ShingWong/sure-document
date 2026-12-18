<!-- SPDX-License-Identifier: MIT -->
# sure-document — invariant spec

> Status: specified
> Owner: `sure-document` owner (OpenCode subagent) · Version: 0.3.2 · License: MIT
> Depends on: `@shing.wong/sure-ui` (classes + typography), `sure-state` (rows),
> `sure-factor` / `sure-store` (catalog) · Consumers: `sure-mail` print,
> `sure-store` document parts, future reports
> Brain: `sure-document` (`positronic_* --dir <sure-document checkout>`)

**Evidence snapshot:** 2026-12-18, version `0.3.2` plus the unreleased
fixed-body validation change. `npm run verify` is green
(lint, build, 212 tests: layout, format, render, logo/SVG sanitizer, generator,
gates, invariants, flow tables and guards, error/typography/docs/examples/exports
gates); `npm run bench` enforces the 100-row Trial Balance 5-run median `< 10 ms`
(measured ~0.78 ms locally on Linux x64). The repository implements fixed mode,
**flow-mode table pagination** (physical body margins, repeated `<thead>`,
carried/brought-forward and total bands, accounting negatives), **closed-grammar
`layout.guards`** with fail-closed `E_GUARD`, the **exported allowlist inline-SVG
sanitizer** `sanitizeInlineSvg` with `E_SVG`, and the **inline-only image
policy** with `E_ASYNC`. Full section flow, keep-together sections, section
marks, the TOC fixed point and the CLI remain specified but not implemented.

---

## 1. Purpose

`sure-document` is the document projection layer of the sure stack: it turns a
declarative layout (bands, elements and geometry in points) plus caller-supplied
rows and parameters into deterministic, print-ready HTML. It owns paper
arithmetic, the closed expression vocabulary, the declared print formatters, the
fixed-mode sheet partition, sheet furniture and the stable diagnostic codes. It
does **not** own data fetching, business wording, visual themes, fonts or PDF
compilation: the host supplies rows, styles the emitted sure-ui classes, and
compiles the HTML to PDF at the product edge.

## 2. Non-goals

Without a new spec revision, `sure-document` must never become:

- a query layer, ORM, cache or store subscriber — rows are supplied before render;
- a PDF engine, headless browser, screenshot tool or font-metric engine;
- a visual designer, WYSIWYG editor or proprietary/binary layout format;
- a second catalog registry or a second CSS class vocabulary — `sure-store` and
  `sure-ui` own those;
- a locale-, clock-, network- or filesystem-dependent renderer;
- an expression language with loops, user functions, implicit scopes, bare
  identifiers or dynamic code execution (`eval`, `new Function`, `import()`);
- an HTML sanitiser for arbitrary untrusted markup. Raw markup is design data and
  must pass through the one explicit, named safe primitive, the allowlist inline
  SVG sanitizer `sanitizeInlineSvg` (see `SURE-DOC-005`); other raw markup is
  never emitted;
- a generator of product wording, legal prose, field labels or totals. Totals
  are recomputed by the server and only displayed here.

## 3. Owned state / forbidden state

| State | Owner | Notes |
|---|---|---|
| Element/sheet schema and geometry normalisation | this part | points are canonical; units convert once at parse |
| Canonical paper table (`PAPER_SIZES`) and body-box arithmetic | this part | ten named sizes, 72–14 400 pt bounds |
| Closed expression grammar and its diagnostics | this part | `@`/`root.`, `.`/`row.`, `totals.`, `rows.`, five aggregates, `ifpresent` |
| Declared print formatters (`currency`, `number`, `date`) | this part | patterns from the design; no host locale |
| Fixed-mode sheet partition, `sheets[]`, `@page`, furniture | this part | `sheets.length === sheetCount` |
| Stable error-code catalogue and `DocumentError` shape | this part | bidirectional docs gate |
| Checked-in sure-ui typography snapshot | this part | generated from installed `SURE_TYPOGRAPHY` |
| Rows, parameters, totals, `capturedAt` | caller / `sure-state` | renderer never fetches or recomputes |
| CSS classes, themes, fonts, colour tokens | `sure-ui` | renderer only emits declared classes |
| Catalog entries, guards, fixtures | `sure-store` / `sure-factor` | consumed, never redefined here |
| PDF bytes, viewer preferences, printer settings | host at product edge | not owned or tested here |
| Clock, locale, environment, host TZ database | host | renderer must not read them |
| Filesystem, network, processes, worker threads | host | renderer must not access them |

## 4. Public contracts

| Contract | Version | Shape | Consumers |
|---|---|---|---|
| `renderDocument` | 0.2.0 | `({layout, data?, oracle?}) -> {sheets: string[], html: string, sheetCount: number}` | hosts, `sure-mail` print |
| `renderPanel` | 0.2.0 | one-panel convenience; same result as `renderDocument` | fragments/coupons |
| `parseLayout` / `bodyBox` | 0.2.0 | `unknown -> Layout`; `Sheet -> {width,height,x,y}` | hosts, tests |
| `PAPER_SIZES` | 0.2.0 | ten named portrait sizes in points | hosts, agents |
| `evaluate` | 0.2.0 | `(expr, {params?, row?}) -> string \| number \| null` | renderer, hosts |
| `evaluateGuard` | 0.2.0 | `(rule, {params?, rows?, row?}) -> boolean`; closed guard grammar | renderer, hosts |
| `formatCurrency` / `formatNumber` / `formatDate` | 0.2.0 | declared pattern + typed value -> string; optional `{accounting: true}` | renderer, hosts |
| `createMeasurementOracle` / `MeasurementOracle` | 0.2.0 | injected text measurement; resolves sure-ui tokens; drives flow table cuts | renderer, hosts |
| `sanitizeInlineSvg` / `SVG_LIMITS` | 0.3.0 (hardened 0.3.1) | allowlist inline-SVG parser/serializer with strict value/ID/ARIA rules; throws `E_SVG`; options `{alt?, monochrome?}` | hosts, `renderDocument`, layouts |
| `DocumentError` / `ERROR_CODES` | 0.3.0 (unchanged 0.3.1) | `{code, message, hint?, details?}`; 21 stable codes (additive `E_SVG`) | hosts, agent envelopes |
| Package exports | 0.2.0 | `.`, `./layout`, `./format` (`{types, import}`) | all consumers |
| Layout schema version | — | **no version field today** (`OPEN-SURE-DOC-005`) | hosts, agents |

### 4.1 Error taxonomy

`DocumentError.code` is the stable contract; messages and hints are not. The
catalogue is `src/errors.ts` (`ERROR_CODES`) and `docs/errors.md`, kept in sync
in both directions by `scripts/check-errors.mjs`.

Codes with a current raise site in `src/`:
`E_LAYOUT`, `E_ELEMENT`, `E_EXPR`, `E_SCOPE_INVALID`, `E_DATA`, `E_FORMAT`,
`E_FONT`, `E_GUARD`, `E_PAGE`, `E_PAPER`, `E_BINDING`, `E_NUMBERING`, `E_SCALE`,
`E_SVG`, `E_ASYNC`.

Codes catalogued but with **no raise site** in 0.3.1 (see `SURE-DOC-019`):
`E_FIXTURE`, `E_TOC`, `E_BLEED`, `E_IMPOSITION`, `ECONFIRM`, `EINTERACTIVE`.

`DocumentError` does not carry `retryable` or `exitCode`; the host builds the
`--agent` envelope. There is no library-emitted event journal in 0.1.0.

### 4.2 Versioning rules (normative)

- Semver applies to the public exports, the accepted layout/element fields, the
  expression grammar, the declared formatters and the error-code set.
- Removing a code, renaming an export, rejecting a previously accepted layout,
  changing default paper/margins, or changing emitted class names is a
  **breaking** change: minor bump before 1.0, migration note, fixture update.
- Adding an error code is additive, but the code must gain a raise site and a
  test in the same change (`docs/index.md` rule).
- Byte identity is guaranteed **within a version and build** for the same input,
  not across versions: a markup or spacing change is a document change and must
  update the evidence.
- Deprecation window: at least one minor release, documented here and in
  `CHANGELOG.md`, before a field or code is removed. No deprecation has occurred.
- 0.3.0 is a **minor** bump before 1.0: it adds `sanitizeInlineSvg`,
  `SVG_LIMITS`, the wordmark fallback fields and `E_SVG`, and it rejects layout
  fields that were previously accepted (`image.src`, non-allowlisted SVG
  markup). The migration is documented in §9, `docs/design.md §17` and
  `CHANGELOG.md`.
- 0.3.1 is a **patch** security hardening superseding the staged-but-never-live
  `0.3.0`: exports, classes, formatter bytes and valid layouts are unchanged;
  the sanitizer and parse validation are stricter (strict attribute value
  grammars, ID/ARIA/nesting rules, option validation, prototype-safe lookups,
  eager panel/SVG validation and oversized pre-scan), documented in
  `docs/design.md §18` and `CHANGELOG.md`.
- Unreleased after 0.3.2 is a **minor** (breaking validation) release:
  fixed-mode positioned boxes are validated against the printable body box and
  margin/gutter/furniture-crossing layouts fail `E_PAGE`; valid body-contained
  layouts are unchanged. Migration is documented in `docs/design.md §19` and
  `CHANGELOG.md`.

## 5. Invariants

Status vocabulary: `proposed` → `specified` → `implemented` → `tested` →
`hardened` → `frozen`. `hardened` requires passing evidence that runs in CI.
**No invariant in this spec is claimed `hardened`.**

| ID | Statement | Type | Enforcement | Evidence | Status |
|---|---|---|---|---|---|
| `SURE-DOC-001` | For the same layout object, data object, options and JS engine, two renders produce byte-identical `html`, `sheets[]` and `sheetCount`; no random, clock or unordered iteration participates. | determinism | pure functions; ordered arrays; render test with stubs | `tests/render.test.ts` — “is byte-identical on a reprint”; `tests/layout.test.ts` — purity | tested |
| `SURE-DOC-002` | The render path never reads the clock, host locale/`Intl`, `Math.random`, `fetch`, filesystem, environment or process state; with those stubbed to throw, it still renders. | determinism | architecture; stubbed-global tests | `tests/render.test.ts`, `tests/format.test.ts` — purity, `tests/layout.test.ts` — purity | tested |
| `SURE-DOC-003` | Every value interpolated into a text node is HTML-escaped (`& < > " '`), so a value containing `<script>` cannot create an element; this covers text, table cells, header/footer zones, watermark, section title, signature, page/date text and figure title/desc/legend. | security | single `escapeHtml` at each text emission point | `tests/render.test.ts` — “resolves expressions … escaping every text value”; header/table/figure/watermark tests | tested |
| `SURE-DOC-004` | Every dynamic value placed in an attribute or CSS declaration is escaped or validated for that context; no caller-supplied string can add an attribute, event handler or CSS declaration. **Current gap:** `figure.id` is interpolated into `id`/`aria-labelledby` unescaped, and `text.align` is interpolated into `style`. | security | context-specific encoding; allowlist for CSS values | `src/render.ts` (`renderFigure`, `textStyle`); gap pins in `tests/invariants.test.ts`; `OPEN-SURE-DOC-002` | specified |
| `SURE-DOC-005` | Raw markup is possible only through one named, exported safe primitive, `sanitizeInlineSvg`: it parses a strict XML subset through an allowlist (`svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `title`, `desc` plus safe geometry/paint/transform/accessibility attributes and strict per-attribute value grammars), protects reference lookups against `Object.prototype` names, restricts `id` to referenced unique non-clobbering `<title>`/`<desc>` IDs and `aria-*` to five validated attributes, preserves safe `title`/`desc`/`role`/ARIA and deterministic output, validates options/`alt` as XML-clean, and rejects scripts, event handlers, `foreignObject`/`iframe`/`object`/`embed`/nested `<svg>`, `<style>`/CSS `url()`/`@import`/`var()`/`image-set()`, `javascript:`/`data:` URLs (including whitespace-obfuscated schemes), external `href`/`xlink:href`/`use`, out-of-allowlist paint/length/`viewBox`/keyword/`d`/`points`/`transform` values, DOCTYPE/ENTITY/PI, malformed XML, illegal control characters and input over 32 KiB / 512 elements / depth 32 with fail-closed `E_SVG` (rejected before trimming when longer than `maxBytes`). | security | one audited function (`src/svg.ts`); allowlist parser, no regex stripping; prototype-safe `Map`/own lookups | `tests/svg.test.ts` — attack corpus, prototype entities, IDs/ARIA/value grammars, options and safe preservation; `tests/logo.test.ts` — AST fallback/transparent monochrome; `tests/invariants.test.ts` — SURE-DOC-005 | tested |
| `SURE-DOC-006` | Emitted HTML references no network resource: no `<link>`, `@import`, external stylesheet/script/font, or non-inline image; any non-empty `image.src` (network, file, relative or data URL) fails closed with `E_ASYNC` (including inside `panels` in standalone `parseLayout`), and inline `image.svg` validated eagerly by `parseLayout` and through `sanitizeInlineSvg` is the only image path. | security | parse validation of `image.src` and eager inline `image.svg` in `src/layout.ts` (bands and panels); sanitizer; source audit + output scan | `tests/logo.test.ts`; `tests/invariants.test.ts` — SURE-DOC-006; `tests/svg.test.ts`; `tests/layout.test.ts` — panels + eager SVG | tested |
| `SURE-DOC-007` | The rendered document owns `@page` with the canonical point size and margins (`size: Wpt Hpt; margin: Tpt Rpt Bpt Lpt`); named/custom sizes normalise once to points and orientation swaps dimensions before serialisation. | compat | single `@page` builder; unit conversion at parse | `tests/render.test.ts` — `@page` test; `tests/layout.test.ts` — paper tests | tested |
| `SURE-DOC-008` | Currency, number and date output is a pure function of the declared pattern and typed value: `¤` prints `$`, grouping/decimals come from the pattern, ISO date strings parse as wall-clock parts (a trailing `Z`/offset is accepted but not applied), a `Date` is read in UTC with an optional fixed offset, the default timezone is UTC, and host `TZ`/`Intl` cannot change the bytes. With `accounting: true`, negatives print in parentheses (`(1,234.56)`, `($1,234.56)`) while the default remains minus. | determinism | pattern formatters; no `Intl`; fixed-offset only | `tests/format.test.ts` — formatting, accounting and purity suites; `OPEN-SURE-DOC-017` | tested |
| `SURE-DOC-009` | At default options a 40-row statement renders in under 250 ms and under 200 KB of HTML (A13); the benchmark reports the measurement and its host. **Current gap:** `scripts/bench.mjs` prints numbers but does not fail on a threshold. | resource | benchmark script; README budget | `scripts/bench.mjs`; `README.md` Performance; local run 2026-11-30: 0.064 ms median, 6 113 B; `OPEN-SURE-DOC-011` | implemented |
| `SURE-DOC-010` | A document returns one top-level sheet sibling per physical sheet: `sheets.length === sheetCount`, each entry starts with one `sure-document__sheet` section and ends with `</section>`, and no sheet is nested inside another. | compat | panel partition; flat assembly | `tests/render.test.ts` — “emits one flat sheet sibling per panel” | tested |
| `SURE-DOC-011` | For fixed panels, “Page N of M” is derived from the completed sheet set, not a browser counter: `firstPage: hide` suppresses display without changing M; `origin: content` excludes sheet 1 from both N and M; `startAt` shifts the printed number; `style` changes display only. | compat | numbering arithmetic over `sheetCount` | `tests/render.test.ts` — “prints a true Page N of M” | tested |
| `SURE-DOC-012` | In `flow` mode flowing `table` rows are measured with the injected oracle (or explicit `rowHeight` / deterministic line metrics), cut into sheets inside the physical body box, repeat `<thead>` per continued sheet and carry furniture/page numbers per sheet. **Current gap:** full section flow (keep-together sections, section marks, blank verso/TOC) is not implemented; flow layouts without tables still use the fixed path. | compat | `planFlowTable` in `src/flow.ts`; `renderFlowSheets` in `src/render.ts` | `tests/flow.test.ts` — multi-sheet table, margins, Page N of M; `docs/plan.md` Phase 5; `OPEN-SURE-DOC-001` | tested (tables) / specified (sections) |
| `SURE-DOC-013` | A table row taller than the printable body fails `E_LAYOUT` rather than being clipped, whether the overflow is declared (`h > body.height`) or measured by the injected oracle. | safety | `assertRowsFit` before fixed table emission; `planFlowTable` per-slice fit checks | `tests/render.test.ts` — “refusing an oversized row” (declared and measured); `tests/flow.test.ts` — measured row overflow | tested |
| `SURE-DOC-014` | A table spanning more than one sheet repeats its `<thead>` on every continued sheet, never splits a `<tr>` across a boundary, and continues every row; optional brought/carried/total bands consume height and cannot cross the bottom margin. | compat | `planFlowTable` + `renderFlowTableSlice` | `tests/flow.test.ts` — 100-row table, oracle cuts, carry-band reconciliation; `docs/acceptance.md` A33; `docs/design.md` §16 | tested |
| `SURE-DOC-015` | The expression grammar is closed: scoped references (`@`/`root.`, `.`/`row.`, `totals.`, `rows.` as an aggregate range), numeric literals, `sum/sub/mul/div/avg` and `ifpresent` only. Unknown forms fail `E_EXPR`; bare names, removed `P:`/`F:` forms and out-of-scope references fail `E_SCOPE_INVALID`. The guard grammar is a separate closed micro-parser with arithmetic/comparison/logical operators and `count`, with a failing guard throwing `E_GUARD`. | security | hand-written micro-parsers (`src/format.ts`, `src/guard.ts`); no `eval`/`Function` | `tests/format.test.ts` — 14 grammar tests; `tests/guard.test.ts` — guard grammar and `E_GUARD`; `tests/render.test.ts` — stable-code test | tested |
| `SURE-DOC-016` | The package contains no `eval`, `new Function`, dynamic `import()` or code-generation path; expression evaluation is the fixed micro-parser. | security | source audit; dependency-free runtime | `src/format.ts`; repository grep for `eval`/`new Function` = 0 hits; `OPEN-SURE-DOC-010` (no CI gate) | implemented |
| `SURE-DOC-017` | A layout that fails validation produces no partial document: `parseLayout` runs before any sheet is returned, and every validated failure throws `DocumentError` with a catalogue code. | safety | parse-then-render order; `DocumentError` only | `src/render.ts` (`renderDocument` calls `parseLayout` first); `tests/render.test.ts` — stable codes; `tests/layout.test.ts` — malformed layouts | tested |
| `SURE-DOC-018` | The diagnostic catalogue is bidirectional and versioned: every code declared in `src/` has a row in `docs/errors.md`, every row has a code, duplicates fail, and the check runs in `verify`/CI. | compat | `scripts/check-errors.mjs`; `check:errors` in `verify` | `tests/gates.test.ts` — `checkErrorCodes`; `docs/errors.md`; `.github/workflows/ci.yml` | tested |
| `SURE-DOC-019` | Every catalogue code is reachable by a path and covered by a test that raises it; catalog-only promises are not left in `ERROR_CODES`. **Current gap:** six codes (`E_FIXTURE`, `E_TOC`, `E_BLEED`, `E_IMPOSITION`, `ECONFIRM`, `EINTERACTIVE`) have no raise site or test; `E_GUARD`, `E_SVG` and `E_ASYNC` are now raised and tested. | compat | code→test mapping; catalogue review | `src/errors.ts`; `tests/gates.test.ts`; `tests/guard.test.ts`; `tests/svg.test.ts`; `tests/logo.test.ts`; `docs/errors.md`; `OPEN-SURE-DOC-009` | implemented |
| `SURE-DOC-020` | Unknown or unsupported layout features fail closed with a stable code; they are never silently ignored. **Current gap:** unknown top-level fields are still ignored and a legacy `sections` array produces an empty sheet instead of `E_LAYOUT`/`E_ELEMENT`; unknown `mode` now fails `E_LAYOUT` and fixed-mode `carryForward` fails `E_LAYOUT`. | safety | strict schema validation; feature gates | `src/layout.ts` (`parseLayout`); `tests/layout.test.ts`; `tests/flow.test.ts`; `OPEN-SURE-DOC-006` | implemented |
| `SURE-DOC-021` | Layouts carry an explicit schema version; incompatible versions and deprecated fields are rejected or migrated per a documented policy, and the behaviour is testable before rendering. **Current gap:** no `version` field or migration policy exists; only the package semver identifies the contract. | compat | schema version check; migration map | `src/layout.ts`; `package.json`; `OPEN-SURE-DOC-005` | specified |
| `SURE-DOC-022` | Every figure exposes an accessible name and description: `role="img"`, `<title>`/`<desc>` wired by `aria-labelledby`, escaped title/desc text, and a data-table fallback. | accessibility | fixed figure template; escaped text | `tests/render.test.ts` — accessible figures; `src/render.ts` (`renderFigure`) | tested |
| `SURE-DOC-023` | Every data-table header cell is programmatically associated with its column (`scope="col"` or equivalent), and the table has an accessible caption/name. **Current gap:** `<th>` is emitted without `scope` and the main table has no `<caption>`. | accessibility | fixed table template | `src/render.ts` (`renderTable`); `docs/acceptance.md` A7; `OPEN-SURE-DOC-012` | specified |
| `SURE-DOC-024` | The shipped package has zero runtime dependencies and `src/` imports no Node built-in, DOM, network or process API; all host interaction is through explicit inputs (`data`, `oracle`) and the returned strings. | security | empty `dependencies`; source audit | `package.json` (`dependencies` absent, `devDependencies` only); `src/*.ts` grep for `node:`/`require(` = 0 hits; `OPEN-SURE-DOC-010` | implemented |
| `SURE-DOC-025` | Typography has one source of truth: the checked-in map equals the installed `@shing.wong/sure-ui` `SURE_TYPOGRAPHY`, token names are derived from it, and an unresolvable token fails `E_FONT` when an oracle is used rather than substituting a host font. | compat | generated module + `check:typography` gate; wrapped oracle | `tests/format.test.ts` — typography suite; `scripts/check-typography.mjs`; `tests/render.test.ts` — `E_FONT` | tested |
| `SURE-DOC-026` | Paper input is normalised exactly once: in/mm/pt and named sizes for the same page produce identical canonical point sizes, converted values round to four decimals, landscape swaps after conversion, and unit slips fail `E_PAPER`. | determinism | `resolvePaperSize` / `sheetFrame`; `round4` | `tests/layout.test.ts` — paper normalization, units, rounding, landscape, unit slips | tested |
| `SURE-DOC-027` | The renderer emits only class names declared by the installed sure-ui `document`, `figure` and `table` blocks; it never invents a family, class or typography custom property. | compat | fixed class strings; allowlist test | `tests/render.test.ts` — “emits only sure-ui … classes”; “binds only to real … custom properties” | tested |
| `SURE-DOC-028` | Phase D demo/coverage evidence is reproducible from this repository and linked to the exact `renderDocument` call it proves. **Current gap:** the Phase D matrix lives in `sure-store` and its document-part demos are hand-built contract HTML, not output of this renderer; there is no Phase D artefact or renderer-backed demo in this repo. | process | cross-repo evidence links; renderer-backed demo | `sure-store/components/COVERAGE.md`; `sure-store/components/demos/`; `docs/plan.md` Phase 4; `OPEN-SURE-DOC-013` | specified |
| `SURE-DOC-029` | Fixtures and examples are synthetic, seeded and free of secrets/PII; `"synthetic": true` and a seed are enforced, and the security scan runs on commit and in CI. | security | `check:examples`; `security-check.mjs`; CI workflows | `tests/generator.test.ts`; `tests/gates.test.ts`; `scripts/check-examples.mjs`; `.github/workflows/security.yml` | tested |
| `SURE-DOC-030` | Every subpath in the `exports` map resolves to a built file with matching types, and the package root re-exports the documented symbols. | compat | `check:exports` in `verify`/CI | `tests/gates.test.ts` — `checkExports`; `package.json`; `src/index.ts` | tested |
| `SURE-DOC-031` | Fixed-mode coordinates are sheet-frame (margins included), and every positioned element (fixed or flow-static) is validated against the printable body box — the sheet frame minus margins, gutter and reserved header/footer bands — failing closed with `E_PAGE` when any edge crosses it, so a box cannot be silently clipped by sure-ui's print-origin translation. | safety | `assertWithinBody` in `src/render.ts` (`positionedStyle`) using `bodyBox(sheet)`; `E_PAGE` | `tests/render.test.ts` — margin, furniture and inclusive-boundary cases; `tests/flow.test.ts` — static margin box; `docs/design.md` §19 | tested |

**Formatter note:** `formatDate` treats an ISO string as wall-clock parts; a
trailing `Z` or offset is accepted but not applied. Pass a `Date` plus a fixed
timezone when an instant conversion is intended (`OPEN-SURE-DOC-017`).

### 5.1 Determinism (`SURE-DOC-001`, `SURE-DOC-002`)

```yaml
id: SURE-DOC-001
statement: >
  Same layout + data + options + engine => byte-identical html, sheets[] and
  sheetCount. No clock, locale, RNG, unordered iteration, network or process
  state participates.
type: determinism
enforcement:
  - pure functions; ordered arrays; no global mutable state
  - default formatters are pattern-driven, not Intl-driven
  - render test stubs Date.now, Intl and fetch to throw on the second pass
evidence:
  - tests/render.test.ts#is byte-identical on a reprint
  - tests/format.test.ts#purity
  - tests/layout.test.ts#purity
status: tested
failure: n/a (contract); a diff is a regression
```

Two consumer-visible caveats are part of determinism, not exceptions to it:

1. The measurement oracle is an **input**. If the host injects a nondeterministic
   measurer, sheet cuts are the host's responsibility (`SURE-DOC-012`). The
   package's wrapper only resolves the token's point metrics.
2. When a table declares no columns, column order falls back to
   `Object.keys(firstRow)`. The same object yields the same order, but two
   semantically equal objects with different key insertion order produce
   different column order and therefore different bytes. Callers that need
   stable output should declare `columns` explicitly.

### 5.2 Escaping boundary (`SURE-DOC-003`–`SURE-DOC-006`)

| Context | Mechanism today | Status |
|---|---|---|
| Text nodes: text, cells, zones, watermark, section title, signature, page/date, figure title/desc/legend | `escapeHtml` (`& < > " '`) | tested |
| `alt`, `wordmark` text and all dynamic attribute values | `escapeHtml` / XML attribute escaping | tested |
| `image.src` | non-empty value rejected with `E_ASYNC` before output | tested (`006`) |
| `figure.id` → `id` and `aria-labelledby` | **raw interpolation** | gap (`004`) |
| `text.align` → `style` | **raw interpolation** | gap (`004`) |
| `style` geometry, font sizes, watermark angle/opacity | `isFiniteNumber` + numeric formatting | tested by construction |
| `image.svg` | exported `sanitizeInlineSvg` allowlist parser/serializer with strict value/ID/ARIA grammars; eager `parseLayout` validation | tested (`005`) |
| Everything else | fixed templates, fixed class strings | tested (`027`) |

The text-node rule is positive and negative: a value of
`<script>alert(1)</script>` renders as `&lt;script&gt;…` and the output contains
no `<script>` (`tests/render.test.ts`). The `image.src` and `image.svg` rows are
closed in 0.3.0 and hardened in 0.3.1: a non-empty `image.src` (in bands or
panels) fails `E_ASYNC`, and unsafe or malformed inline SVG fails `E_SVG`
through `sanitizeInlineSvg` and eager `parseLayout` validation
(`tests/invariants.test.ts`, `tests/svg.test.ts`, `tests/logo.test.ts`,
`tests/layout.test.ts`); 0.3.1 also closes prototype entity lookup, strict
attribute value grammars, ID/ARIA/nesting, options/`alt` and oversized
pre-scan findings. The context rule is still **not** met for the two rows marked
gap. Reproduced on 2026-11-30 (and still pinned):

- `figure.id = 'x" onload="alert(1)'` emitted `aria-labelledby="x"
  onload="alert(1)-title …"` — an injected event handler.
- `text.align = 'left;background:url(https://example.com/x)'` emitted the
  declaration inside `style`.

Those two remain `it.fails` pins in `tests/invariants.test.ts`. Until fixed,
hosts must treat `id` and `align` as trusted design fields, not user input.
`image.src` and `image.svg` no longer require that trust.

### 5.3 Print fidelity (`SURE-DOC-006`, `SURE-DOC-007`, `SURE-DOC-009`)

- The renderer emits a single `@page` rule from canonical points and keeps the
  sheet CSS variables in points; `tests/render.test.ts` asserts the exact string
  for letter landscape and every custom margin.
- It does **not** emit a stylesheet, font binary or `<link>`. Styling comes from
  the host loading sure-ui CSS; a host that omits it gets unstyled but still
  structurally correct HTML. That is a consumer assumption, not a package
  guarantee.
- “No external resources” is true in 0.3.1: emitted HTML has no stylesheet,
  script, font, `<img>`, `<link>` or `@import` reference; non-empty `image.src`
  fails `E_ASYNC` in bands and panels, and inline SVG is sanitised eagerly and
  through the allowlist primitive.
  The SVG `xmlns` namespace string is an inert XML identifier, never fetched.
  A host still loads sure-ui CSS at the product edge outside the document.
- Browser/PDF acceptance rows (A12 page size, A19 medias, A21 identical PDF
  bytes, A31 print equals screen, A33 table continuation) belong to the
  consumer's browser suite by design. They are **not** evidence in this repo and
  no print-fidelity claim beyond the emitted `@page`/geometry is made here.
- Performance: the A13 budget is 250 ms / 200 KB. The bench measured 0.064 ms
  median (p95 0.223 ms) and 6 113 B for the 40-row statement on 2026-11-30.
  `scripts/bench.mjs` does not enforce the budget (`OPEN-SURE-DOC-011`).

### 5.4 Pagination and multi-sheet (`SURE-DOC-010`–`SURE-DOC-014`)

Fixed mode is a **partition of declared panels**, not measured pagination:

- One panel = one sheet = one `<section>` sibling. With no panel list, the bands
  are the single panel. `sheetCount` is `panels.length`.
- Sheet furniture is collected once and repeated per sheet; a first occurrence
  wins. Header/footer repetition rules (`all`, `notFirst`, `none`) are applied
  per sheet.
- Page numbers use the completed sheet count, so `of M` is exact for fixed
  panels. `scope`, `restart`, blank versos, section marks and TOC are not
  implemented.
- A table is never split. A row taller than the body fails `E_LAYOUT`; a table
  whose **total** height exceeds the body is not detected and simply overflows
  its sheet. Flow pagination and table continuation are Phase 5 work and are
  marked `specified`.

The fixed partition is the only pagination evidence that exists. Any statement
that “no row is ever dropped in flow mode” would be false today.

### 5.5 Diagnostics and compatibility (`SURE-DOC-017`–`SURE-DOC-021`)

```yaml
id: SURE-DOC-019
statement: >
  Every code in ERROR_CODES has a reachable raise site and a test that raises
  it; a catalogued code with no path is removed or implemented.
type: compat
enforcement:
  - bidirectional src <-> docs/errors.md gate (exists)
  - code-to-test mapping (missing)
evidence:
  - src/errors.ts
  - docs/errors.md
  - tests/gates.test.ts
status: implemented
failure: an agent envelope promises a code the renderer can never emit
```

The catalogue gate proves sync, not reachability. Six codes are catalogued
without a raise site (`SURE-DOC-019`); `E_GUARD`, `E_SVG` and `E_ASYNC` now have
raise sites and tests. The layout has no schema version, and
`parseLayout` copies unknown fields through while ignoring `sections`; both are
compatibility gaps (`SURE-DOC-020`, `SURE-DOC-021`). They matter because a host
can ship a flow layout or a future field and receive a plausible but incomplete
document instead of a failure.

### 5.6 Phase D evidence (`SURE-DOC-028`)

`sure-store/components/COVERAGE.md` is green for the five document parts, with
client/browser/a11y/demo links. Those demos are hand-built HTML checked against
the component contract; they do not call `renderDocument`. The Phase D matrix
therefore proves the catalog/class contract, not this renderer's output. The
honest status is `specified`: a renderer-backed demo or test that replays a
component fixture through `renderDocument` is `OPEN-SURE-DOC-013`.

## 6. Bounds and concurrency

- **Model:** synchronous, single-threaded, pure. No threads, workers, async,
  timers, globals or shared mutable state. Two calls are independent; there is no
  reentrancy hazard because nothing is retained between calls.
- **Time:** no wall-clock read and no time bound. Render work is linear in
  elements plus table rows × columns; the bench is the only measurement.
- **Memory:** output is one string per sheet plus the joined document; no
  streaming. Memory is proportional to emitted markup, which is proportional to
  input text and row count. The package imposes no input-size ceiling except
  inline SVG (32 KiB, 512 elements, depth 32; longer inputs rejected before
  trimming and UTF-8 length computed once); the host must bound rows, cell text
  and element count. There are no open handles.
- **Output size:** no hard cap. A13's 200 KB is a budget for a 40-row statement,
  not a general limit.
- **Determinism bounds:** see §5.1. Declared `columns` is the stable ordering
  contract; implicit column discovery follows caller key order.
- **Concurrency:** `renderDocument` is safe to call concurrently from multiple
  threads only if the host provides separate inputs; the package has no shared
  state. JS engines are single-threaded per call.
- **Injected oracle:** called synchronously during table row-fit checks; it must
  be pure and must not block. Its output is trusted for the fit check only; the
  browser's later layout is outside this package.

## 7. Failure and degradation

| Condition | Behaviour | Classification |
|---|---|---|
| Layout not an object, missing sheet/bands, bad band height, missing/negative geometry | `E_LAYOUT` before output | fail closed |
| Unknown element kind | `E_ELEMENT` | fail closed |
| Unknown paper name, bad unit, size outside 72–14 400 pt, unit slip | `E_PAPER`, hint names valid names or likely unit | fail closed |
| Body box under 72 pt; gutter without edge | `E_BINDING` | fail closed |
| Fixed layout with `scale ≠ 1` | `E_SCALE` | fail closed |
| Positioned element outside the printable body box (margins, gutter, header/footer) | `E_PAGE`, details carry the body box | fail closed (`SURE-DOC-031`) |
| Bare name, removed `P:`/`F:`, missing param/row/range | `E_SCOPE_INVALID` | fail closed |
| Unknown expression form, malformed aggregate, division by zero, non-numeric operand | `E_EXPR` | fail closed |
| Format/value mismatch, invalid date/timezone/pattern | `E_FORMAT` | fail closed |
| `dateKind: captured` without `data.capturedAt`, issued date without `expr` | `E_DATA` | fail closed |
| Declared or oracle-measured row taller than body | `E_LAYOUT` | fail closed |
| Unresolvable typography token **when an oracle is supplied** | `E_FONT` | fail closed |
| No oracle supplied | table row-fit is checked only against the declared table height; text overflow is not measured | documented gap (`OPEN-SURE-DOC-016`) |
| `mode: "flow"` with a `table` | paginated across sheets inside the body box; repeated `<thead>`; optional carry bands | implemented (`SURE-DOC-012`/`014`) |
| `mode: "flow"` without tables, or a legacy `sections` array | rendered as a fixed layout / empty sheet | **gap** (`SURE-DOC-012`/`020`) |
| Guard evaluates false or non-boolean | `E_GUARD` before any sheet is emitted | fail closed (`SURE-DOC-015`, A5) |
| Unknown layout field | silently ignored | **gap** (`SURE-DOC-020`) |
| Non-empty `image.src` (network, file, relative or data URL), including in `panels` | `E_ASYNC` before output | fail closed (`SURE-DOC-006`) |
| SVG outside the allowlist, malformed, nested `<svg>`, DTD/ENTITY/PI, bad attribute value/ID/ARIA, invalid options/`alt`, illegal control characters, or over 32 KiB / 512 elements / depth 32 | `E_SVG` before output (eager in `parseLayout` for non-empty `image.svg`) | fail closed (`SURE-DOC-005`) |
| Missing, empty or effectively empty logo (no shape primitive and no non-whitespace `<text>`) with wordmark fallback | wordmark using `wordmark`/`alt` (or empty span) | documented behaviour (`catalog.md §3`) |
| Fixed table total height > body | overflows the sheet; no error, no continuation | **gap** (`SURE-DOC-014`) |
| Catalogued code with no path (`E_TOC`, `E_FIXTURE`, …) | unreachable | **gap** (`SURE-DOC-019`) |
| A parameter is `null` under an `ifpresent` guard | blank value, document prints | documented behaviour |
| A figure has no series | empty plot frame with axes | documented behaviour |
| Zero rows | header + design's empty body | documented behaviour |

No silent fallback may violate an invariant. The rows marked **gap** are known
deviations, not sanctioned degradation; each has an OPEN item.

## 8. Security, privacy, data classes, licensing

- **Data classes:** layout data (design), parameters and rows (may contain
  personal data supplied by the host), `capturedAt`, and rendered text. The
  package processes these in memory only; it stores nothing, logs nothing, emits
  no telemetry and opens no socket/file.
- **Retention:** the returned HTML/sheets are the only retained output; the host
  decides where they go. Freeze-on-paper is the host's `capturedAt` +
  content-hash responsibility; this package does not compute a capture hash.
- **Injection:** output is HTML. Text nodes are escaped; `image.svg` passes the
  allowlist `sanitizeInlineSvg` boundary (strict per-attribute values, ID/ARIA
  restrictions, nested-`<svg>` rejection, options validation and prototype-safe
  entity lookup) and non-empty `image.src` is rejected in bands and panels
  (`SURE-DOC-005`/`006`). The remaining context gap `SURE-DOC-004` means
  `figure.id` and `text.align` must still be trusted design data; do not accept
  them from end users without host validation.
- **Secrets:** none handled. A layout must never carry credentials, tokens,
  private keys or product denylist terms; the repository security gate scans
  committed content, not runtime layouts.
- **PII/fixtures:** the repository uses synthetic, seeded fixtures and
  `example.com`-style placeholders only (`docs/acceptance.md §1`). Examples are
  generated data, never product paper.
- **Licensing:** MIT (`LICENSE`). Runtime dependencies: none. Dev dependencies
  (`typescript`, `vitest`, `tsx`, `@types/node`, `@shing.wong/sure-ui`) are
  MIT/Apache-2.0 and are not shipped. sure-ui is a styling/typography contract,
  not vendored code.

## 9. Compatibility and migration

- **Line:** 0.3.x. Pre-1.0 semver: a minor release may break the layout contract;
  a patch must not change accepted layouts, formatter output, emitted classes or
  error codes.
- **0.3.0 migration:** move any `image.src` asset into inline `image.svg`
  (non-empty `src` now raises `E_ASYNC`); replace non-allowlisted SVG markup
  with allowlisted primitives (now raises `E_SVG`); `E_SVG` is an additive error
  code and `sanitizeInlineSvg` is an additive root export.
- **0.3.1 hardening:** supersedes the staged-but-never-approved 0.3.0; exports,
  classes and valid output are unchanged. SVG inputs must now use allowlisted
  attribute values, IDs only on `<title>`/`<desc>` referenced by same-SVG ARIA
  references, five safe `aria-*` attributes, no nested `<svg>`, plain options
  and XML-clean `alt`; `parseLayout` validates panels and non-empty `image.svg`
  eagerly. See `docs/design.md §18`.
- **Compatibility surface:** exports, element/sheet fields, expression grammar,
  formatter patterns, emitted `sure-*` classes, `DocumentError.code` and the
  `ERROR_CODES` set.
- **Breaking changes:** require a minor bump, a migration note here and in
  `CHANGELOG.md`, updated fixtures, and a review of known consumers (`sure-mail`
  print, `sure-store` document parts).
- **Deprecation:** one minor release with a documented replacement before
  removal. There is no runtime deprecation warning mechanism.
- **Layout schema:** no version field today (`OPEN-SURE-DOC-005`). Until one
  exists, the package version is the only signal; a host pinning 0.2.x must
  re-run its fixtures on every upgrade (0.3.x rejects `image.src` and unsafe
  SVG; 0.3.1 adds strict SVG value/ID/ARIA validation).
- **Migration already owed:** `examples/flow-rows-40.json` and
  `examples/fixed-record.json` still use `kind: "field"`, `P:`/`F:` expressions,
  `sections[]` and `data.record`. The current renderer would reject or ignore
  them, but `check:examples` only checks their declared facts and does not render
  them (`OPEN-SURE-DOC-013`). Treat the examples as Phase 0.5 documentation, not
  runnable renderer examples.
- **Rollback:** stateless package; roll back by dependency version. No data
  migration is owned here.

## 10. Test plan

| Layer | Required for `hardened` | Current evidence |
|---|---|---|
| Unit | yes | 210 Vitest tests across layout, format, render, logo/SVG, generator, gates, invariants, flow tables and guards |
| Determinism | yes | byte-identical render; stubbed clock/Intl/fetch/random |
| Escaping — text nodes | yes | positive and negative (`<script>` escaped) |
| Escaping — attributes/CSS/raw SVG | yes | `image.src`/`image.svg` closed with passing `E_ASYNC`/`E_SVG`; 0.3.1 adds prototype entities, strict paint/length/keyword/path/transform values, ID/ARIA/nested-svg/options/alt, AST fallback, transparent monochrome, eager panel/SVG and oversized pre-scan tests (`tests/svg.test.ts`, `tests/logo.test.ts`, `tests/layout.test.ts`, `tests/invariants.test.ts`); `figure.id`/`text.align` gap pins (`it.fails`) remain (`004`) |
| Expression grammar / no `eval` | yes | grammar tests; source audit (no static gate) |
| Diagnostics | yes | bidirectional sync; **reachability not tested** |
| Pagination — fixed | yes | panel siblings, page numbers, row fit |
| Pagination — flow/table continuation | yes | `tests/flow.test.ts` — 100-row table, oracle cuts, carry bands |
| Guards — closed grammar | yes | `tests/guard.test.ts` — pass, fail `E_GUARD`, scope/syntax errors |
| Accessibility | yes | figure `<title>/<desc>`; **table `scope` absent** |
| Performance | yes | `tests/flow.test.ts` 5-run median `< 10 ms`; `npm run bench` threshold gate |
| Browser/PDF (A12/A19/A21/A31/A33) | yes for print-fidelity claims | **consumer suite only, not here**; 0.3.2 emits per-side margin/furniture-height vars and `data-sure-positioned` boxes for sure-ui 0.5.1 print geometry |
| Adversarial/negative | yes | 65 SVG allowlist/attack-corpus tests (prototype entities, IDs, ARIA, strict values, nested svg, options), logo malicious-input/fallback/monochrome tests, panel/eager-SVG tests, injection casts and remaining gap pins |
| Property/fuzz | recommended | none |

Commands run for this spec (local, 2026-12-16):

```text
npm run verify     # PASS: lint, build, 212 tests, errors, typography, docs, examples, exports
npm run security:check  # equivalent: node scripts/security-check.mjs
npm run bench      # PASS: 100-row Trial Balance 5-run median 0.783 ms (< 10 ms)
grep -rnE "\beval\b|new Function|Function\(" src        # 0 hits
grep -rnE "from ['\"]node:|require\(" src               # 0 hits
```

No invariant is `hardened`: the missing layers above (context escaping,
flow/table pagination, browser/PDF, accessibility association, performance
threshold) are exactly why.

## 11. OPEN items

| ID | Question | Owner | Due |
|---|---|---|---|
| `OPEN-SURE-DOC-001` | Flow-table pagination shipped in 0.2.0; remaining scope: full section flow (keep-together sections, section marks, blank verso) or reject `sections` with `E_LAYOUT`. | `sure-document` | 2027-01-31 |
| `OPEN-SURE-DOC-002` | Escape/validate `figure.id`, `align`, and every CSS/attribute value; add passing negative tests and flip the `it.fails` pins. | `sure-document` | 2026-12-15 |
| `OPEN-SURE-DOC-005` | Add a layout schema `version`, a strict unknown-field policy, and a deprecation/migration map. | `sure-document` + hub | 2027-01-15 |
| `OPEN-SURE-DOC-006` | Make unknown features fail closed (`E_LAYOUT`/`E_ELEMENT`), including `sections`, instead of silently ignoring them. | `sure-document` | 2026-12-15 |
| `OPEN-SURE-DOC-007` | Flow table continuation shipped in 0.2.0; fixed-mode tables still render as one block (declared height over body fails `E_LAYOUT`). | `sure-document` | 2027-01-15 |
| `OPEN-SURE-DOC-008` | Complete the numbering plan: `scope`/`restart`, blank verso, `pages[]`, section marks, TOC fixed point. | `sure-document` | 2027-01-15 |
| `OPEN-SURE-DOC-009` | `E_GUARD`, `E_SVG` and `E_ASYNC` are now implemented and tested; resolve remaining catalog-only codes (`E_FIXTURE`, `E_TOC`, `E_BLEED`, `E_IMPOSITION`, `ECONFIRM`, `EINTERACTIVE`). | `sure-document` | 2026-12-31 |
| `OPEN-SURE-DOC-010` | Add CI gates for no `eval`/`Function`/`import()`, no Node imports in `src/`, and an empty runtime dependency set. | `sure-document` | 2026-12-15 |
| `OPEN-SURE-DOC-011` | Make `scripts/bench.mjs` fail when A13's 250 ms/200 KB budget is exceeded, and record the host with the result. | `sure-document` | 2026-12-31 |
| `OPEN-SURE-DOC-012` | Add `scope="col"` (or equivalent) and a caption/name to data tables; obtain browser/a11y evidence for the printable fallback. | `sure-document` + sure-ui | 2026-12-31 |
| `OPEN-SURE-DOC-013` | Make Phase D evidence renderer-backed and migrate the stale examples (`field`, `P:`/`F:`, `sections`, `data.record`) or mark them non-runnable. | `sure-document` + `sure-store` | 2026-12-31 |
| `OPEN-SURE-DOC-014` | Put A12/A19/A21/A31/A33 browser/PDF checks in the consumer suite and link the results here; do not claim print fidelity before then. | consumer + hub | 2027-01-15 |
| `OPEN-SURE-DOC-015` | The ported 150/42/19-element fixed corpus named by Phase 4 does not exist in the repo; add the golden fixtures or correct the acceptance claim (A1). | `sure-document` + product | 2027-01-15 |
| `OPEN-SURE-DOC-016` | Require an oracle for any table render, or accept that text row-fit is unmeasured; document the consumer obligation. | `sure-document` | 2026-12-31 |
| `OPEN-SURE-DOC-017` | Decide whether an ISO string with a trailing offset is wall-clock (current: offset ignored) or an instant that must be converted; add a test either way and document it for consumers. | `sure-document` | 2026-12-31 |

## 12. Change log

| Date | Change | Version |
|---|---|---|
| 2026-11-30 | Initial invariant spec. Separated fixed-mode facts from flow/TOC/print-fidelity intentions; recorded context-escaping, external-resource, flow-pagination, table-continuation, schema-version, catalogue-reachability and Phase D gaps. Added `tests/invariants.test.ts` gap pins: no runtime behaviour changed. | 0.1.0 |
| 2026-12-15 | Added flow table pagination, carry bands, accounting negatives and closed-grammar `E_GUARD` guards (`WO-2.4`). Updated contracts, invariants 008/012/013/014/015/019/020, failure table, test plan and evidence snapshot. | 0.2.0 |
| 2026-12-16 | Security hardening: exported allowlist inline-SVG sanitizer `sanitizeInlineSvg` with `E_SVG` and bounds (closes `SURE-DOC-005`/`OPEN-SURE-DOC-003`); inline-only image policy rejecting non-empty `image.src` with `E_ASYNC` (closes `SURE-DOC-006`/`OPEN-SURE-DOC-004`); complete `document-logo` semantics with monochrome currentColor and wordmark fallback; tests raised to 182. Staged on npm but superseded before approval. | 0.3.0 |
| 2026-12-16 | Security review hardening superseding staged 0.3.0: prototype-safe entity/paper lookups; strict SVG attribute value allowlists; ID/ARIA/nested-svg rules; plain options and XML-clean `alt` validation; no alt injection on hidden/presentational roots; AST-aware wordmark fallback; trimmed transparent/none monochrome preservation; eager panel and `image.svg` validation in `parseLayout`; oversized pre-trim pre-scan; tests raised to 210. | 0.3.1 |
| 2026-12-18 | Additive sheet metadata for sure-ui 0.5.1 document contract: per-side margin variables, reserved header/footer height variables when declared, and `data-sure-positioned` on positioned body boxes/flow-table slices for print-origin translation; tests raised to 211. | 0.3.2 |
| 2026-12-18 | Fixed-mode positioned boxes validated against the printable body box (margins, gutter, header/footer) instead of the full sheet; boxes in the page margin now fail closed with `E_PAGE` rather than being silently clipped by sure-ui's print-origin translation. Docs state sheet-frame coordinates and the JasperReports margin migration; tests raised to 212. | unreleased |
