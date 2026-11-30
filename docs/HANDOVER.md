# Handover — `sure-document` invariant spec

> From: sure-master hub · To: `sure-document` owner
> Project: `sure-document` checkout · Brain: `sure-document`
> (`uuid 917829c0-1e3d-4a1e-8683-e2a565d59a41`)
> Wave: 2 · Status: specified · Evidence snapshot: 2026-11-30, `HEAD aa3ce60`

## Mission

Write the invariant spec for the deterministic document layout engine: pure
rendering, escaping, pagination/multi-sheet behaviour, the expression grammar,
the diagnostic catalogue, print fidelity, and the Phase D component evidence.

## Brain-first

Queried before reading repo files, with the project brain explicitly selected:

```js
tools.positronic_info({ dir: "<sure-document checkout>" })
tools.positronic_recall({ dir: "<sure-document checkout>", text: "deterministic layout print escaping pagination expression diagnostics" })
```

The brain was available (`engram ok`, `bge ok`, `lexical ok`, `llama missing`)
and returned relevant episodes (renderer, layout, formatter, diagnostic and
Phase D history). `sure-master`'s brain was not used. Recurring recalled facts
that shaped this spec: the renderer is a pure forward projection; the browser
does the expensive print/PDF step; the closed grammar and formatter vocabulary
were a deliberate boundary; layout and renderer agents landed separately; the
legacy port was the intended fixed corpus but its fixtures are not in the repo.

## Research inputs

- `README.md`, `AGENTS.md`, `docs/design.md`, `docs/errors.md`,
  `docs/acceptance.md`, `docs/catalog.md`, `docs/plan.md`, `docs/index.md`
- `src/layout.ts`, `src/format.ts`, `src/render.ts`, `src/errors.ts`,
  `src/index.ts`, `src/typography.generated.ts`
- `tests/*.test.ts`, `scripts/*.mjs`, `fixtures/generate.ts`, `examples/*`
- `sure-store/components/COVERAGE.md` and its document-part demos (Phase D)
- Consumers named by the handover: `sure-mail` print, `sure-store` document
  parts, future reports; `sure-ui` classes/typography as the styling contract.

## Required invariants (minimum)

IDs `SURE-DOC-*`:

1. Pure determinism: same layout + rows + options → identical HTML bytes.
2. Escaping: every interpolated value escaped for its context; raw HTML only
   through an explicit, named safe primitive.
3. Print fidelity: no external resources, no ambient locale/clock, deterministic
   CSS/page size; the performance test has a stated budget.
4. Pagination/multi-sheet: sheet count and break rules are predictable; no row or
   cell is dropped silently.
5. Expression grammar is bounded, no `eval`/`Function`; invalid input fails with
   a stable diagnostic code.
6. Currency/number/date formatting is deterministic and locale-explicit.
7. Accessibility: table headers, figure `<title>`/`<desc>`, labelled graphics.
8. No I/O/network; dependency-free runtime.
9. Diagnostic error catalogue is stable; invalid layouts fail before partial
   output.
10. Layout schema/version compatibility and deprecation are explicit.
11. Phase D demo/coverage evidence remains reproducible and linked.

## Deliverables

1. `docs/INVARIANTS.md` using the hub template.
2. `spec/invariants.yaml` with machine-readable entries.
3. `docs/HANDOVER.md` — this handover plus “what I did”.
4. Hub report: enforced vs specified, evidence gaps, determinism/escaping proof,
   consumer assumptions, open questions, files changed.

## Constraints

- No commit/push. No runtime dependencies. No visual redesign.
- Do not claim print fidelity without a test/fixture.
- Use `example.com` in fixtures; no secrets/PII.
- `.positronic/` is existing and ignored; do not delete it.

## Acceptance

- Determinism and escaping have negative/positive evidence.
- The diagnostic catalogue is linked to tests.
- Every `hardened` claim links to real evidence.

---

## What I did

### 1. Read the project before writing

- Queried only the `sure-document` brain, then read the source, tests, gates,
  docs, examples and the cross-repo Phase D matrix.
- Ran the existing gates before changing anything: `npm run verify` passed
  (100 baseline tests), and `npm run bench` produced the numbers recorded in the spec.

### 2. Wrote the three deliverables

- **`docs/INVARIANTS.md`** — full PART-SPEC structure (purpose, non-goals, owned
  state, contracts, 30 invariants, bounds, failure/degradation, security,
  compatibility, test plan, 16 OPEN items, change log).
- **`spec/invariants.yaml`** — machine-readable companion with the same 30
  invariants and open items, plus the evidence snapshot and runtime posture.
- **`docs/HANDOVER.md`** — this file.

### 3. Added executable evidence for the gap claims

- **`tests/invariants.test.ts`** — positive tests for determinism, text escaping,
  `@page`, flat sheets, row fit and figure accessibility, plus five `it.fails`
  pins for the known gaps. `it.fails` is deliberate: the suite stays green while
  the gap is visible, and each pin must flip to `it` when fixed. No runtime
  behaviour changed.

### 4. Kept the documentation gate green

- Added `docs/INVARIANTS.md` and `docs/HANDOVER.md` to `docs/index.md` so the
  no-orphan rule in `scripts/check-docs.mjs` still passes.

### 5. Status discipline

- **No invariant is claimed `hardened`.** The spec uses `tested` only where a
  test proves the claim, `implemented` where code exists but enforcement is only
  an audit, and `specified` where the requirement is not met (with the gap and
  its OPEN item named).

### 6. What the spec found (the headline gaps)

| Gap | Evidence | Invariant |
|---|---|---|
| `figure.id` is interpolated into `id`/`aria-labelledby` unescaped; `text.align` into `style` | reproduced with `onload=` / `background:url(...)`; `it.fails` pins | `SURE-DOC-004` |
| `sanitizeSvg` is a private denylist; `foreignObject`/`iframe` survive | reproduced; `it.fails` pin | `SURE-DOC-005` |
| `image.src` may be a network URL | reproduced `<img src="https://…">`; `it.fails` pin | `SURE-DOC-006` |
| `mode: "flow"` and `sections[]` are silently rendered as fixed/blank | reproduced one empty sheet from `examples/flow-rows-40.json` | `SURE-DOC-012`, `020` |
| Tables are never partitioned; total table height is unchecked | source review; no continuation pass | `SURE-DOC-014` |
| Eight catalogued codes have no raise site | `src/errors.ts` vs throw sites | `SURE-DOC-019` |
| No layout schema version / unknown fields ignored | `parseLayout` copies unknown fields | `SURE-DOC-021` |
| Phase D evidence is cross-repo hand-built HTML, not renderer output | `sure-store/components/COVERAGE.md` + demos | `SURE-DOC-028` |
| Old examples use `field`, `P:`/`F:`, `sections`, `data.record`; `check:examples` does not render them | `examples/*.json` | `OPEN-SURE-DOC-013` |
| The ported 150/42/19 fixed corpus does not exist | `fixtures/` contains only the generator | `OPEN-SURE-DOC-015` |

### 7. What is genuinely enforced today

- Byte-identical reprints and purity under stubbed clock/`Intl`/`fetch`.
- Text-node escaping, including a negative `<script>` assertion.
- Canonical `@page` geometry and one-time paper normalisation.
- Flat `sheets[]` siblings and exact fixed-sheet `Page N of M`.
- Closed expression grammar and stable `E_EXPR`/`E_SCOPE_INVALID` failures.
- Declared formatters with no host locale/timezone.
- Row-fit `E_LAYOUT`, `E_FONT` on an unresolvable token.
- Bidirectional error-catalogue sync, typography sync, export resolution.
- Synthetic fixtures/security gate, zero runtime dependencies.

### 8. Commands after the change

```text
npm run verify     # expected PASS: lint, build, 111 tests (100 baseline + 11 added), all gates
npm run bench      # unchanged behaviour; numbers as recorded
```

### 9. Files changed

- `docs/INVARIANTS.md` (new)
- `spec/invariants.yaml` (new)
- `docs/HANDOVER.md` (new)
- `tests/invariants.test.ts` (new — evidence and gap pins)
- `docs/index.md` (links the two new docs; no other content change)

No commit, push, dependency, theme, class or runtime change was made.
