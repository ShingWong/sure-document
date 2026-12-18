<!-- SPDX-License-Identifier: MIT -->
# Error catalog

Every failure the renderer can raise, with the fix. **The codes are the
contract**: they appear in `--agent` envelopes, in the event journal, and in
this table. A code added in `src/` without a row here fails the test suite;
a row here without a code is a lie caught the same way.

Envelope (in `--agent` mode):

```json
{"ok":false,"error":{"code":"E_EXPR","message":"unknown expression \"P:TotlDP\"","hint":"did you mean P:TotalDP?","details":{"expr":"P:TotlDP"},"retryable":false,"exitCode":2},"trace":"op_8f2c","events":[{"seq":99,"type":"error","payload":{"code":"E_EXPR"}}]}
```

| Code | Exit | Raised when | Fix |
|---|---|---|---|
| `E_LAYOUT` | 2 | a layout is malformed: band without height, element without geometry, page without size, unsupported mode, malformed `layout.guards`, fixed-mode `carryForward`, a panel/section nested inside another sheet (sheets are siblings, `design §9.3`), or a single table row/band taller than the printable body height (`design §9.3`, A33) | fix the layout data, or split the row's content across rows; it is data, so the failure names the path |
| `E_ELEMENT` | 2 | an element kind this version does not render | upgrade, or use a supported kind (`docs/design.md §4`) |
| `E_EXPR` | 2 | an expression or guard form outside the closed vocabulary (`design.md §5`, §16) | use one of the five aggregates (`count` in guards) or `ifpresent`; the hint names the nearest valid form |
| `E_SCOPE_INVALID` | 2 | a bare identifier, a removed `P:`/`F:` form, a `.field` with no active row, a `rows.field` range outside an aggregate, or a `@field`/`root.field` with no such parameter | scope is explicit: `@`/`root.` for parameters, `.`/`row.` for the current row, `totals.`/`record.` for named namespaces; bare access never falls back |
| `E_DATA` | 2 | the data does not match the layout's declared shape (`rows` given to a `record` element, a projection missing a column) | fix the projection at the caller, not the layout |
| `E_FORMAT` | 2 | a declared format cannot render its value (e.g. `date` on a non-date, a `currency`/`number` column cell that is not numeric, or a non-numeric `carryForward` field) | fix the data; a format never guesses |
| `E_FONT` | 2 | a declared typography token or font family cannot be resolved by the measurement oracle (A32) | declare a supported sure-ui type token, or supply metrics for the family; never fall back to a host font silently |
| `E_GUARD` | 3 | a `layout.guards` rule evaluated false or did not evaluate to boolean `true`: the document's figures do not reconcile (A5), or a meaningful watermark (`EXAMPLE ONLY`, `VOID`, `CONFIDENTIAL`) has no textual counterpart in the document's text or metadata (`catalog.md §3` rule 4) | **do not print** — no sheet is emitted. For totals, recompute server-side and re-render; for a watermark, put the same words in the document text or metadata — this is the failure that replaces PDF eyeballing |
| `E_FIXTURE` | 3 | a fixture's expectations do not match the output | the document changed: update the fixture in the same commit, and say so |
| `E_PAGE` | 2 | a positioned element (fixed, or a flow-static element) falls outside the printable body box, or a flow table falls outside it: the sheet frame minus margins, gutter and reserved header/footer bands. sure-ui's print rule translates sheet-frame boxes by `-margin-left/-margin-top` and clips the printable sheet, so a box in a margin would pass a full-sheet check and vanish on paper | keep every positioned box inside the body box; when porting band-relative coordinates (e.g. JasperReports) add the design's page margins to `x`/`y`. `error.details.body` names the printable box. Overflow is a layout bug, not a printer's problem |
| `E_PAPER` | 2 | an unknown paper name, a custom size outside 72–14400 pt, a unit mistake (612×792 in `mm`, 8.5×11 in `pt`), paper or orientation that does not match the design (fixed mode), or a document mixing orientations without declaring them per section | correct the sheet, not the design. `error.hint` lists the valid names, or names the likely unit; `sure-document paper list --agent` has the table |
| `E_BINDING` | 2 | the gutter, header or footer leaves a body box narrower than 72 pt, or a gutter is declared without a binding edge | reduce the gutter or the furniture; the document must fit a column |
| `E_TOC` | 2 | the contents did not converge in three passes, a TOC entry resolved to an unnumbered page, or a section was marked `level` outside 1–3 | a contents line with no page number is a lie; fix the layout (usually a section that is too tall to stay with its heading) |
| `E_NUMBERING` | 2 | `origin: content` on a document with no content pages, `startAt` below 1, or a total that would contradict the numbered set | fix the numbering plan; an empty or contradictory footer is worse than no footer |
| `E_BLEED` | 2 | `bleed > 0` without `fullBleed: true`, or the design declares inner margins (white margins cannot bleed), or bleed requested on the browser-print path | bleed is a property of a design that paints to the trim; add it to the design, or drop the bleed |
| `E_IMPOSITION` | 2 | `imposition` requested for browser print, or `booklet` with a page count that is not a multiple of four | imposition is a PDF-path feature; print one page per sheet, or produce the PDF at the edge |
| `E_SCALE` | 2 | a fixed layout asked for `scale ≠ 1.0` | print 1:1. Verify with `sure-document print-check` if the page comes out wrong — the driver is shrinking it, not the document |
| `E_SVG` | 2 | inline `image.svg` fails the allowlist sanitizer (eagerly at parse or at render): malformed XML, DTD/DOCTYPE/ENTITY, `<script>`/`<style>`/`<foreignObject>`/`<iframe>`/`<object>`/`<embed>`, nested `<svg>`, event handlers, CSS `url()`/`@import`/`var()`/`image-set()`, `javascript:`/`data:` URLs (including whitespace-obfuscated schemes), external `href`/`xlink:href`/`<use>`, out-of-allowlist attribute values (paint/length/`viewBox`/keyword/`d`/`points`/`transform`), invalid/duplicate/DOM-clobbering/`figure-*-*` IDs, disallowed `aria-*` or broken ID references, invalid options/`alt` or `alt` with illegal control characters, illegal control characters, or input over the 32 KiB / 512-element / depth-32 limits (`SURE-DOC-005`) | supply safe inline vector markup from the allowlisted primitives (`svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `title`, `desc`) and safe attributes; put `id` only on `<title>`/`<desc>` referenced by same-SVG `aria-labelledby`/`aria-describedby`; pass plain options and XML-clean `alt`; embed artwork inline, never script or reference it |
| `E_ASYNC` | 2 | a layout asked for something asynchronous (fetch, image URL); any non-empty `image.src` — network, file, relative or data URL — is rejected because the renderer is synchronous and inline-only (`SURE-DOC-006`) | not supported: all data is supplied before render. Pass inline SVG markup in `image.svg`; no URL is fetched |
| `ECONFIRM` | 4 | a destructive command ran without `--yes` | add `--yes`; nothing was changed |
| `EINTERACTIVE` | 4 | a command wanted a prompt | pass the flag named in `error.hint`; nothing waits |

## Rules the catalog encodes

1. **Fail closed.** A document that cannot be rendered correctly is not rendered
   at all — never a page with a blank where a total should be. (A blank *field*
   the design leaves empty is different: that is `P:…` returning null, which is
   legal.)
2. **No silent coercion.** `"1,500.00"` is not a number, `"05/27/08"` is not a
   date. The renderer formats values it was given as typed data.
3. **Errors are events.** Every failure is also emitted with a journal sequence,
   so a supervising agent sees the failure even if it did not run the command.
4. **Hints are actionable.** Where a near-miss exists (a misspelt parameter, a
   missing column), the hint names it. A hint that repeats the message is a bug.

## What is *not* an error

| Situation | Why it renders |
|---|---|
| a parameter is `null` and the design's `ifpresent` guard covers it | the design said "print nothing here" |
| a projection column is absent from one row | blank cell, as the 2007 forms did |
| a figure has no series | an empty plot frame, with the axis drawn — not a missing chart |
| a document has zero rows | header plus "no activity", as the design dictates |
| an `image` has no SVG or an empty/effectively empty SVG (no shape primitive and no non-whitespace `<text>`, e.g. `<svg/>`, `<svg><g></g></svg>` or `<svg><title>Acme</title></svg>`) | it falls back to the configured wordmark (`wordmark` text or `alt`), never a broken image box (`SURE-DOC-005`, `catalog.md §3`) |
