// SPDX-License-Identifier: MIT
/**
 * Phase 4 — the fixed-mode renderer.
 *
 * Layout + rows → one HTML string per physical sheet. The paint tree is flat
 * (`design §9.3`): every sheet is a top-level `<section>` sibling, never a
 * block nested in the previous sheet. Geometry is absolute, in points, in the
 * sheet frame; nothing is measured or reflowed here beyond the one fail-closed
 * check that a table row fits the printable body (A33).
 *
 * Pure and dependency-free: no DOM, clock, `Intl`, locale, network or dynamic
 * code. Every value comes from the caller and every pattern from the layout,
 * so a reprint is byte-identical (A8, A9, A17). The only classes emitted are
 * the ones the installed sure-ui 0.3.6 `document`/`figure` blocks and the
 * `table` block declare (`docs/catalog.md §2`) — this file never invents one.
 */
import {
  parseLayout,
  bodyBox,
  PAPER_SIZES,
  type Layout,
  type Sheet,
  type Element,
  type Band,
  type PaperSize,
  type TextElement,
  type TableElement,
  type TableCarryForward,
  type ImageElement,
} from './layout.js'
import {
  evaluate,
  formatCurrency,
  formatNumber,
  formatDate,
  createMeasurementOracle,
  SURE_DOCUMENT_TYPOGRAPHY,
  type MeasurementOracle,
} from './format.js'
import { fail, DocumentError, type ErrorCode } from './errors.js'
import { evaluateGuard } from './guard.js'
import { planFlowTable, type FlowTableSlice } from './flow.js'
import { sanitizeInlineSvgDetailed } from './svg.js'

// ---------------------------------------------------------------------------
// Public input/output shapes
// ---------------------------------------------------------------------------

/** The caller-supplied snapshot. Dates are values, never the clock (§10). */
export interface RenderData {
  params?: Record<string, unknown>
  rows?: Record<string, unknown>[]
  capturedAt?: string
}

export interface RenderInput {
  layout: unknown
  data?: RenderData
  oracle?: MeasurementOracle
}

export interface RenderResult {
  /** One HTML string per physical sheet, flat siblings (design §9.3). */
  sheets: string[]
  /** The whole document: one global `<style>` plus the sheet siblings. */
  html: string
  /** `sheets.length` — a fact of the design, not a guess. */
  sheetCount: number
}

interface RenderCtx {
  params: Record<string, unknown>
  row: Record<string, unknown> | undefined
  dataRows: Record<string, unknown>[]
  capturedAt: string | undefined
}

// ---------------------------------------------------------------------------
// Constants — all documented patterns/knobs, nothing invented
// ---------------------------------------------------------------------------

/** The three declared patterns from `design §6`. A layout may override with `pattern`. */
const DEFAULT_PATTERNS = {
  currency: '¤ #,##0.00',
  number: '###0.00',
  date: 'MM/dd/yyyy',
} as const

/** sure-ui's screen-only gap between sheets. */
const SHEET_GAP = '2rem'
const WATERMARK_MAX_OPACITY = 0.15
/** Deterministic fallback row height when no oracle or explicit rowHeight is supplied (body linePt). */
const DEFAULT_FLOW_ROW_HEIGHT = SURE_DOCUMENT_TYPOGRAPHY.body.linePt
const GEOMETRY_EPS = 1e-6

/** Sheet furniture is hoisted out of bands and repeated per sheet (§4). */
const FURNITURE_KINDS = ['header', 'footer', 'pageNumber', 'date', 'watermark'] as const
type FurnitureKind = (typeof FURNITURE_KINDS)[number]

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** One rounding point for every emitted coordinate, so output is stable. */
function num(value: number): string {
  return String(Math.round((value + Number.EPSILON) * 10000) / 10000)
}

function pt(value: number): string {
  return `${num(value)}pt`
}

function escapeHtml(value: string): string {
  let out = ''
  for (const ch of value) {
    switch (ch) {
      case '&': out += '&amp;'; break
      case '<': out += '&lt;'; break
      case '>': out += '&gt;'; break
      case '"': out += '&quot;'; break
      case "'": out += '&#39;'; break
      default: out += ch
    }
  }
  return out
}

function renderWordmark(element: ImageElement): string {
  const raw = element as unknown as Record<string, unknown>
  const wordmark = raw.wordmark
  let text = ''
  let size: number | undefined
  let bold = false
  let italic = false
  if (typeof wordmark === 'string') {
    text = wordmark
  } else if (isRecord(wordmark)) {
    if (typeof wordmark.text === 'string') text = wordmark.text
    if (isFiniteNumber(wordmark.size)) size = wordmark.size
    bold = wordmark.bold === true
    italic = wordmark.italic === true
  }
  if (text.length === 0 && typeof element.alt === 'string') text = element.alt
  let wordmarkStyle = ''
  if (size !== undefined) wordmarkStyle += `font-size:${pt(size)};`
  if (bold) wordmarkStyle += 'font-weight:bold;'
  if (italic) wordmarkStyle += 'font-style:italic;'
  const styleAttr = wordmarkStyle.length > 0 ? ` style="${wordmarkStyle}"` : ''
  const label = typeof element.alt === 'string' && element.alt.length > 0 ? element.alt : text
  const accessibility = label.length > 0
    ? ` role="img" aria-label="${escapeHtml(label)}"`
    : ''
  return `<span${accessibility}${styleAttr}>${escapeHtml(text)}</span>`
}

/**
 * Preserve a `DocumentError` raised by a verified dependency (e.g. `E_FONT`
 * from the wrapped oracle) and fail closed on anything else.
 */
function propagate<T>(code: ErrorCode, message: string, action: () => T): T {
  try {
    return action()
  } catch (error) {
    if (error instanceof DocumentError) throw error
    fail(code, message, 'the injected implementation failed', { detail: String(error) })
  }
}

function sheetDimensions(sheet: Sheet): { w: number; h: number } {
  const size: PaperSize = sheet.size
  if (typeof size === 'string') {
    const dims = Object.prototype.hasOwnProperty.call(PAPER_SIZES, size) ? PAPER_SIZES[size] : undefined
    if (!dims) fail('E_PAPER', `unknown paper size "${size}"`, 'the parser resolves the sheet to points.', { size })
    return dims
  }
  return { w: size.w, h: size.h }
}

function geometry(element: Element): { x: number; y: number; w: number; h: number } | undefined {
  const raw = element as unknown as Record<string, unknown>
  const { x, y, w, h } = raw
  if (![x, y, w, h].every(isFiniteNumber)) return undefined
  return { x: x as number, y: y as number, w: w as number, h: h as number }
}

function readPattern(element: Element): string | undefined {
  const raw = element as unknown as Record<string, unknown>
  return typeof raw.pattern === 'string' ? raw.pattern : undefined
}

function scalarText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return fail('E_FORMAT', 'value is not printable text', 'supply a string, number or null', { type: typeof value })
}

function positionedStyle(element: Element, sheet: Sheet): string {
  const g = geometry(element)
  assertWithinBody(element, sheet)
  if (!g) return 'position:relative;z-index:1;'
  return `position:absolute;left:${pt(g.x)};top:${pt(g.y)};width:${pt(g.w)};height:${pt(g.h)};z-index:1;`
}

/**
 * A positioned box outside the printable body is a design bug, not a printer's
 * (E_PAGE). Coordinates are in the sheet frame, while sure-ui's print rule
 * translates positioned boxes by -margin into the printable sheet and clips
 * anything left in the margin; the body box also reserves the gutter and the
 * running header/footer bands. A box that passes a full-sheet check but fails
 * this one would render on screen and silently vanish or overlap furniture on
 * paper.
 */
function assertWithinBody(element: Element, sheet: Sheet): void {
  const g = geometry(element)
  if (!g) return
  const body = bodyBox(sheet)
  const id = typeof element.id === 'string' ? element.id : element.kind
  if (
    g.x < body.x - GEOMETRY_EPS ||
    g.y < body.y - GEOMETRY_EPS ||
    g.x + g.w > body.x + body.width + GEOMETRY_EPS ||
    g.y + g.h > body.y + body.height + GEOMETRY_EPS
  ) {
    fail(
      'E_PAGE',
      `element "${id}" falls outside the printable body`,
      'keep positioned boxes inside the sheet margins, gutter and header/footer bands; print translates them into the printable origin and clips anything in the margin.',
      { id, ...g, body, sheet: sheetDimensions(sheet) },
    )
  }
}

// ---------------------------------------------------------------------------
// Text, values and formatters
// ---------------------------------------------------------------------------

function elementText(element: Element, ctx: RenderCtx): string {
  let value: unknown
  if (element.kind === 'text' && element.expr !== undefined) {
    value = evaluate(element.expr, { params: ctx.params, row: ctx.row })
  } else if ('text' in element && typeof element.text === 'string') {
    value = element.text
  } else if ('expr' in element && typeof element.expr === 'string') {
    value = evaluate(element.expr, { params: ctx.params, row: ctx.row })
  } else {
    return ''
  }
  if (value === null || value === undefined) return ''

  const format = 'format' in element ? element.format : undefined
  const pattern = readPattern(element)
  if (format === 'currency' || format === 'number') {
    if (typeof value !== 'number') {
      return fail('E_FORMAT', `${format} needs a numeric value`, 'supply a number for this text element.', {
        kind: element.kind,
      })
    }
    const accounting = 'accounting' in element && element.accounting === true
    return format === 'currency'
      ? formatCurrency(value, pattern ?? DEFAULT_PATTERNS.currency, { accounting })
      : formatNumber(value, pattern ?? DEFAULT_PATTERNS.number, { accounting })
  }
  if (format === 'date') {
    if (typeof value !== 'string' && !(value instanceof Date)) {
      return fail('E_FORMAT', 'date needs an ISO string or a Date', 'supply YYYY-MM-DD.', { kind: element.kind })
    }
    return formatDate(value, pattern ?? DEFAULT_PATTERNS.date)
  }
  return scalarText(value)
}

function textStyle(element: TextElement): string {
  // A fixed form sizes its boxes for the printed line, not for the web's
  // leading: 1.1 is what the legacy designs assume (the value the portal's old port used), and without it a three-line
  // heading overflows a 45pt box and overlaps the field below it. `overflow`
  // clips the way the printed form clips rather than spilling into a neighbour.
  let style = 'line-height:1.1;white-space:pre-wrap;overflow:hidden;'
  if (element.align) style += `text-align:${element.align};`
  if (isFiniteNumber(element.size)) style += `font-size:${pt(element.size)};`
  if (element.bold) style += 'font-weight:bold;'
  if (element.italic) style += 'font-style:italic;'
  return style
}

// ---------------------------------------------------------------------------
// Furniture — header/footer zones, page number, date, watermark
// ---------------------------------------------------------------------------

function collectFurniture(elements: Element[]): Partial<Record<FurnitureKind, Element>> {
  const found: Partial<Record<FurnitureKind, Element>> = {}
  for (const element of elements) {
    const kind = element.kind as FurnitureKind
    if ((FURNITURE_KINDS as readonly string[]).includes(kind) && !found[kind]) found[kind] = element
  }
  return found
}

function repeats(element: Element | undefined, sheetIndex: number): boolean {
  if (!element) return false
  const raw = element as unknown as Record<string, unknown>
  const repeat = raw.repeat
  if (repeat === 'none' || repeat === false) return false
  if (repeat === 'notFirst') return sheetIndex > 0
  return true
}

type Zone = 'left' | 'center' | 'right'
const ZONES: readonly Zone[] = ['left', 'center', 'right']

function furnitureGrid(
  kind: 'header' | 'footer',
  element: Element | undefined,
  sheetIndex: number,
  overrides: Partial<Record<Zone, string>>,
  force = false,
): string {
  if (!force && !repeats(element, sheetIndex)) return ''
  const raw = (element ?? {}) as unknown as Record<string, unknown>
  const zones = isRecord(raw.zones) ? raw.zones : {}
  const noRule = raw.rule === false
  const className = `sure-document__${kind}${noRule ? ` sure-document__${kind}--no-rule` : ''}`
  const cells = ZONES.map((zone) => {
    const modifier = zone === 'center' ? ' sure-document__zone--center' : zone === 'right' ? ' sure-document__zone--right' : ''
    const literal = typeof zones[zone] === 'string' ? zones[zone] as string : ''
    const content = overrides[zone] ?? escapeHtml(literal)
    return `<div class="sure-document__zone${modifier}">${content}</div>`
  }).join('')
  return `<div class="${className}">${cells}</div>`
}

function roman(value: number, style: 'arabic' | 'roman-lower' | 'roman-upper'): string {
  if (style === 'arabic') return String(value)
  const table: Array<[number, string]> = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ]
  let rest = value
  let out = ''
  for (const [amount, glyph] of table) {
    while (rest >= amount) {
      out += glyph
      rest -= amount
    }
  }
  return style === 'roman-lower' ? out.toLowerCase() : out
}

/** "Page N of M" from the sheet count, never from a browser counter (§9). */
function pageNumberText(element: Element, sheetIndex: number, sheetCount: number): string {
  const raw = element as unknown as Record<string, unknown>
  const origin = raw.origin === 'content' ? 'content' : 'first'
  const hideFirst = raw.firstPage === 'hide'
  const startAt = isFiniteNumber(raw.startAt) && raw.startAt >= 1 ? Math.floor(raw.startAt) : 1
  const withTotal = raw.total !== false
  const style = raw.style === 'roman-lower' || raw.style === 'roman-upper' ? raw.style : 'arabic'

  const counted = origin === 'content' ? sheetCount - 1 : sheetCount
  if (counted <= 0) {
    fail('E_NUMBERING', 'origin: content needs a content page', 'add a content sheet or use origin: first.', {
      sheetCount,
    })
  }
  const logical = origin === 'content' ? sheetIndex : sheetIndex + 1
  if (origin === 'content' && logical === 0) return ''
  if (hideFirst && logical === 1) return ''

  const number = roman(startAt + logical - 1, style)
  if (!withTotal) return `Page ${number}`
  return `Page ${number} of ${roman(startAt + counted - 1, style)}`
}

/** `captured` comes from the caller, `issued` from a declared expr — never the clock (§10). */
function dateText(element: Element, ctx: RenderCtx): string {
  const raw = element as unknown as Record<string, unknown>
  const kind = raw.dateKind === 'captured' ? 'captured' : 'issued'
  const pattern = typeof raw.format === 'string' ? raw.format : DEFAULT_PATTERNS.date
  let value: string
  if (typeof raw.expr === 'string') {
    value = scalarText(evaluate(raw.expr, { params: ctx.params, row: ctx.row }))
  } else if (kind === 'captured' && typeof ctx.capturedAt === 'string') {
    value = ctx.capturedAt
  } else {
    return fail(
      'E_DATA',
      kind === 'captured' ? 'a captured date needs data.capturedAt' : 'an issued date needs an expr',
      kind === 'captured' ? 'supply capturedAt in the render data.' : 'declare expr: P:issuedOn on the date element.',
      { kind },
    )
  }
  return formatDate(value, pattern, typeof raw.timezone === 'string' ? raw.timezone : undefined)
}

interface WatermarkRender {
  html: string
  angle?: number
  opacity?: number
}

function watermark(element: Element, sheetIndex: number): WatermarkRender {
  const raw = element as unknown as Record<string, unknown>
  const pages = raw.pages === 'first' || raw.pages === 'body' ? raw.pages : 'all'
  if (pages === 'first' && sheetIndex !== 0) return { html: '' }
  if (pages === 'body' && sheetIndex === 0) return { html: '' }
  const mode = raw.mode === 'screen' || raw.mode === 'print' ? raw.mode : 'both'
  const modifier = mode === 'both' ? '' : ` sure-document__watermark--${mode}`
  const text = escapeHtml(typeof raw.text === 'string' ? raw.text : '')
  const angle = isFiniteNumber(raw.angle) ? raw.angle : -45
  const requested = isFiniteNumber(raw.opacity) ? raw.opacity : 0.1
  const opacity = Math.max(0, Math.min(WATERMARK_MAX_OPACITY, requested))
  return {
    html: `<div class="sure-document__watermark${modifier}" aria-hidden="true"><span>${text}</span></div>`,
    angle,
    opacity,
  }
}

// ---------------------------------------------------------------------------
// Body elements
// ---------------------------------------------------------------------------

/** A cell is a supplied value, never an expression — no sigil parsing here. */
function cellText(value: unknown): string {
  return scalarText(value)
}

interface Column {
  label: string
  field: string
  format?: 'currency' | 'number' | 'date'
  pattern?: string
  accounting?: boolean
  align?: 'left' | 'center' | 'right'
}

const COLUMN_FORMATS: readonly Column['format'][] = ['currency', 'number', 'date']
const COLUMN_ALIGNS: readonly Column['align'][] = ['left', 'center', 'right']

function columnsOf(raw: unknown[], rows: unknown[]): Column[] {
  const columns = raw.map((entry): Column => {
    if (typeof entry === 'string') return { label: entry, field: entry }
    if (isRecord(entry)) {
      const label = typeof entry.label === 'string' ? entry.label : typeof entry.name === 'string' ? entry.name : ''
      const field = typeof entry.field === 'string' ? entry.field : typeof entry.name === 'string' ? entry.name : label
      const column: Column = { label, field }
      if (entry.format !== undefined) {
        if (typeof entry.format !== 'string' || !COLUMN_FORMATS.includes(entry.format as Column['format'])) {
          fail('E_FORMAT', `column "${label || field}" has an unsupported format`, 'use currency, number or date.', {
            column: label || field,
            format: entry.format,
          })
        }
        column.format = entry.format as Column['format']
      }
      if (entry.pattern !== undefined) {
        if (typeof entry.pattern !== 'string') {
          fail('E_LAYOUT', `column "${label || field}" pattern must be a string`, 'supply a declared pattern such as #,##0.00.', {
            column: label || field,
            pattern: entry.pattern,
          })
        }
        column.pattern = entry.pattern
      }
      if (entry.accounting !== undefined) {
        if (typeof entry.accounting !== 'boolean') {
          fail('E_LAYOUT', `column "${label || field}" accounting must be a boolean`, 'set accounting: true for (1,234.56).', {
            column: label || field,
            accounting: entry.accounting,
          })
        }
        column.accounting = entry.accounting
      }
      if (entry.align !== undefined) {
        if (typeof entry.align !== 'string' || !COLUMN_ALIGNS.includes(entry.align as Column['align'])) {
          fail('E_LAYOUT', `column "${label || field}" align is not supported`, 'use left, center or right.', {
            column: label || field,
            align: entry.align,
          })
        }
        column.align = entry.align as Column['align']
      }
      return column
    }
    return { label: '', field: '' }
  })
  if (columns.length > 0) return columns
  const first = rows.find(isRecord)
  return first ? Object.keys(first).map((key) => ({ label: key, field: key })) : []
}

/** Format one table cell according to its declared column contract. */
function formattedCell(value: unknown, column: Column): string {
  if (value === null || value === undefined) return ''
  if (column.format === undefined) return cellText(value)
  if (column.format === 'currency' || column.format === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail('E_FORMAT', `${column.format} column "${column.label || column.field}" needs a numeric value`, 'supply a finite number or null for a formatted cell.', {
        column: column.field,
        type: typeof value,
      })
    }
    const accounting = column.accounting === true
    return column.format === 'currency'
      ? formatCurrency(value, column.pattern ?? DEFAULT_PATTERNS.currency, { accounting })
      : formatNumber(value, column.pattern ?? DEFAULT_PATTERNS.number, { accounting })
  }
  if (typeof value !== 'string' && !(value instanceof Date)) {
    return fail('E_FORMAT', `date column "${column.label || column.field}" needs an ISO string or a Date`, 'supply YYYY-MM-DD or a Date.', {
      column: column.field,
      type: typeof value,
    })
  }
  return formatDate(value, column.pattern ?? DEFAULT_PATTERNS.date)
}

function cellStyle(column: Column, extra = ''): string {
  const style = `${column.align ? `text-align:${column.align};` : ''}${extra}`
  return style.length > 0 ? ` style="${style}"` : ''
}

/** A row taller than the printable body fails E_LAYOUT — it is never split (A33, §9.3). */
function assertRowsFit(
  element: Element,
  rows: unknown[],
  columns: Column[],
  sheet: Sheet,
  body: { width: number; height: number },
  oracle: MeasurementOracle | undefined,
): void {
  const declared = geometry(element)?.h
  if (isFiniteNumber(declared) && declared > body.height) {
    fail('E_LAYOUT', 'table is taller than the printable body', 'split the table across panels; a row is never split.', {
      kind: element.kind,
      height: declared,
      bodyHeight: body.height,
    })
  }
  for (const row of rows) {
    const record = isRecord(row) ? row : {}
    let height = 0
    if (oracle) {
      const text = columns.map((column) => cellText(record[column.field])).join(' ')
      height = propagate('E_LAYOUT', 'row measurement failed', () => oracle({
        text,
        fontFamily: sheet.typography?.fontFamily ?? 'body',
        fontSize: sheet.typography?.fontSize ?? 12,
        lineHeight: sheet.typography?.lineHeight ?? 1.6,
        maxWidth: geometry(element)?.w ?? body.width,
      })).height
    }
    if (!Number.isFinite(height)) height = 0
    if (height > body.height) {
      fail('E_LAYOUT', 'a table row is taller than the printable body', 'split the row across rows; a row is never split.', {
        height,
        bodyHeight: body.height,
      })
    }
  }
}

function tableHeaderHtml(columns: Column[], rowHeight?: number): string {
  const style = rowHeight !== undefined ? ` style="height:${pt(rowHeight)};"` : ''
  return `<thead><tr${style}>${columns.map((column) => `<th class="sure-table__header"${cellStyle(column)}>${escapeHtml(column.label)}</th>`).join('')}</tr></thead>`
}

function renderTable(
  element: Element,
  ctx: RenderCtx,
  sheet: Sheet,
  body: { width: number; height: number },
  oracle: MeasurementOracle | undefined,
): string {
  const raw = element as unknown as Record<string, unknown>
  if (raw.carryForward !== undefined) {
    fail('E_LAYOUT', 'carryForward bands require a flowing layout', 'set layout mode: "flow" to paginate carried/brought-forward bands.', {
      kind: element.kind,
      id: raw.id,
    })
  }
  const declaredRows = Array.isArray(raw.rows) ? raw.rows : []
  const rows: unknown[] = ctx.dataRows.length > 0 ? ctx.dataRows : declaredRows
  const columns = columnsOf(Array.isArray(raw.columns) ? raw.columns : [], rows)
  assertRowsFit(element, rows, columns, sheet, body, oracle)

  const thead = tableHeaderHtml(columns)
  const tbody = `<tbody>${rows.map((row) => {
    const record = isRecord(row) ? row : {}
    const cells = columns.map((column) => `<td class="sure-table__cell"${cellStyle(column)}>${escapeHtml(formattedCell(record[column.field], column))}</td>`)
    return `<tr>${cells.join('')}</tr>`
  }).join('')}</tbody>`
  const keep = raw.keepTogether === true ? 'break-inside:avoid;page-break-inside:avoid;' : ''
  return `<table class="sure-table sure-table--print" style="${keep}">${thead}${tbody}</table>`
}

// ---------------------------------------------------------------------------
// Flowing tables — measured pagination, repeated heads, carried subtotals
// ---------------------------------------------------------------------------

interface FlowTableGeometry {
  x: number
  w: number
  explicitY?: number
}

interface ParsedCarry {
  field: string
  columnIndex: number
  opening: number
  broughtForward: boolean
  carriedForward: boolean
  total: boolean
  broughtForwardLabel: string
  carriedForwardLabel: string
  totalLabel: string
  values: number[]
}

function flowTableGeometry(element: Element, body: { x: number; y: number; width: number; height: number }): FlowTableGeometry {
  const g = geometry(element)
  const x = g?.x ?? body.x
  const w = g?.w ?? body.width
  if (w <= 0) {
    fail('E_LAYOUT', 'flow table width must be positive', 'omit geometry to fill the body box, or declare a positive width.', {
      id: (element as unknown as Record<string, unknown>).id,
      width: w,
    })
  }
  if (x < body.x - GEOMETRY_EPS || x + w > body.x + body.width + GEOMETRY_EPS) {
    fail('E_PAGE', 'flow table falls outside the printable body width', 'keep the table inside the sheet margins, gutter and body box.', {
      x,
      width: w,
      body,
    })
  }
  if (g?.y !== undefined && (g.y < body.y - GEOMETRY_EPS || g.y > body.y + body.height + GEOMETRY_EPS)) {
    fail('E_PAGE', 'flow table starts outside the printable body', 'keep the table inside the sheet margins and running furniture.', {
      y: g.y,
      body,
    })
  }
  return { x, w, ...(g?.y !== undefined ? { explicitY: g.y } : {}) }
}

function measureFlowRow(
  text: string,
  element: Element,
  sheet: Sheet,
  width: number,
  oracle: MeasurementOracle | undefined,
  fallback: number,
  label: string,
): number {
  if (!oracle) return fallback
  const measured = propagate('E_LAYOUT', `${label} measurement failed`, () => oracle({
    text,
    fontFamily: sheet.typography?.fontFamily ?? 'body',
    fontSize: sheet.typography?.fontSize ?? 12,
    lineHeight: sheet.typography?.lineHeight ?? 1.6,
    maxWidth: width,
  }))
  const height = measured.height
  if (!Number.isFinite(height) || height < 0) {
    fail('E_LAYOUT', `${label} measurement returned an invalid height`, 'the measurement oracle must return a finite non-negative height.', {
      height,
      id: (element as unknown as Record<string, unknown>).id,
    })
  }
  return height
}

function explicitRowHeight(raw: Record<string, unknown>): number | undefined {
  if (raw.rowHeight === undefined) return undefined
  if (!isFiniteNumber(raw.rowHeight) || raw.rowHeight <= 0) {
    fail('E_LAYOUT', 'table rowHeight must be a finite number > 0', 'rowHeight is measured in points.', {
      id: raw.id,
      rowHeight: raw.rowHeight,
    })
  }
  return raw.rowHeight
}

function parseCarryForward(raw: unknown, rows: unknown[], columns: Column[]): ParsedCarry | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    fail('E_LAYOUT', 'table carryForward must be an object', 'use {field: "amount", opening?: 0, total?: false}.', { carryForward: raw })
  }
  const field = raw.field
  if (typeof field !== 'string' || field.length === 0) {
    fail('E_LAYOUT', 'table carryForward needs a field', 'name the numeric row field to accumulate.', { carryForward: raw })
  }
  const columnIndex = columns.findIndex((column) => column.field === field)
  if (columnIndex === -1) {
    fail('E_LAYOUT', `table carryForward field "${field}" has no column`, 'declare a column with that field so the subtotal can be printed.', {
      field,
      columns: columns.map((column) => column.field),
    })
  }
  const opening = raw.opening === undefined ? 0 : raw.opening
  if (!isFiniteNumber(opening)) {
    fail('E_LAYOUT', 'table carryForward.opening must be a finite number', 'opening is measured in the same units as the field.', { opening })
  }
  const booleanField = (name: 'broughtForward' | 'carriedForward' | 'total', fallback: boolean): boolean => {
    const value = raw[name]
    if (value === undefined) return fallback
    if (typeof value !== 'boolean') {
      fail('E_LAYOUT', `table carryForward.${name} must be a boolean`, 'set true or false.', { [name]: value })
    }
    return value
  }
  const labelField = (name: 'broughtForwardLabel' | 'carriedForwardLabel' | 'totalLabel', fallback: string): string => {
    const value = raw[name]
    if (value === undefined) return fallback
    if (typeof value !== 'string') {
      fail('E_LAYOUT', `table carryForward.${name} must be a string`, 'supply the printed band label.', { [name]: value })
    }
    return value
  }
  const totalDefault = typeof raw.totalLabel === 'string'
  const total = booleanField('total', totalDefault)
  const values = rows.map((row, index) => {
    const record = isRecord(row) ? row : {}
    const value = record[field]
    if (value === undefined || value === null) return 0
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail('E_FORMAT', `row ${index + 1} field "${field}" is not numeric`, 'supply finite numbers for a carried-forward column.', {
        row: index,
        field,
      })
    }
    return value
  })
  return {
    field,
    columnIndex,
    opening,
    broughtForward: booleanField('broughtForward', true),
    carriedForward: booleanField('carriedForward', true),
    total,
    broughtForwardLabel: labelField('broughtForwardLabel', 'Brought forward'),
    carriedForwardLabel: labelField('carriedForwardLabel', 'Carried forward'),
    totalLabel: labelField('totalLabel', 'Total'),
    values,
  }
}

function flowBandRow(
  label: string,
  value: number,
  kind: 'brought-forward' | 'carried-forward' | 'total',
  carry: ParsedCarry,
  columns: Column[],
  height: number,
): string {
  const cells = columns.map((column, index) => {
    let text = ''
    if (index === carry.columnIndex) {
      const formatted = formattedCell(value, column)
      text = index === 0 ? `${label} ${formatted}` : formatted
    } else if (index === 0) {
      text = label
    }
    const style = cellStyle(column, 'font-weight:bold;')
    return `<td class="sure-table__cell"${style}>${escapeHtml(text)}</td>`
  }).join('')
  return `<tr data-band="${kind}" style="height:${pt(height)};">${cells}</tr>`
}

function renderFlowTableSlice(
  element: TableElement,
  columns: Column[],
  rows: unknown[],
  rowHeights: number[],
  slice: FlowTableSlice,
  geometryInfo: FlowTableGeometry,
  carry: ParsedCarry | undefined,
  headerHeight: number,
  bandHeight: number,
): string {
  const raw = element as unknown as Record<string, unknown>
  const thead = slice.showHeader ? tableHeaderHtml(columns, headerHeight) : ''
  const parts: string[] = []
  if (slice.broughtForward !== undefined && carry) {
    parts.push(flowBandRow(carry.broughtForwardLabel, slice.broughtForward, 'brought-forward', carry, columns, bandHeight))
  }
  for (let i = slice.rowStart; i < slice.rowEnd; i += 1) {
    const record = isRecord(rows[i]) ? rows[i] as Record<string, unknown> : {}
    const cells = columns.map((column) => (
      `<td class="sure-table__cell"${cellStyle(column)}>${escapeHtml(formattedCell(record[column.field], column))}</td>`
    )).join('')
    parts.push(`<tr style="height:${pt(rowHeights[i] ?? DEFAULT_FLOW_ROW_HEIGHT)};">${cells}</tr>`)
  }
  if (slice.carriedForward !== undefined && carry) {
    parts.push(flowBandRow(carry.carriedForwardLabel, slice.carriedForward, 'carried-forward', carry, columns, bandHeight))
  }
  if (slice.total !== undefined && carry) {
    parts.push(flowBandRow(carry.totalLabel, slice.total, 'total', carry, columns, bandHeight))
  }
  const keep = raw.keepTogether === true ? 'break-inside:avoid;page-break-inside:avoid;' : ''
  const table = `<table class="sure-table sure-table--print" style="${keep}">${thead}<tbody>${parts.join('')}</tbody></table>`
  const divStyle = `position:absolute;left:${pt(geometryInfo.x)};top:${pt(slice.startY)};` +
    `width:${pt(geometryInfo.w)};height:${pt(slice.height)};z-index:1;`
  return `<div data-sure-positioned style="${divStyle}">${table}</div>`
}

function renderFigure(element: Element, index: number, style: string, positioned = ''): string {
  const raw = element as unknown as Record<string, unknown>
  const series: Array<{ label: string; value: number }> = []
  if (Array.isArray(raw.series)) {
    for (const entry of raw.series) {
      if (!isRecord(entry)) continue
      const label = typeof entry.label === 'string' ? entry.label : typeof entry.period === 'string' ? entry.period : ''
      const value = isFiniteNumber(entry.value) ? entry.value : 0
      series.push({ label, value })
    }
  }
  const g = geometry(element)
  const width = Math.max(1, g?.w ?? 200)
  const height = Math.max(1, g?.h ?? 120)
  const plotW = Math.max(1, width - 40)
  const plotH = Math.max(1, height - 40)
  const baseline = 20 + plotH
  const maximum = Math.max(0, ...series.map((point) => point.value))
  const uid = typeof element.id === 'string' ? element.id : `figure-${index}`
  const title = escapeHtml(typeof raw.title === 'string' ? raw.title : 'Figure')
  const desc = escapeHtml(typeof raw.desc === 'string' ? raw.desc : 'Data shown as a chart and a table.')

  const axis = `<line class="sure-figure__axis" x1="30" y1="${num(baseline)}" x2="${num(30 + plotW)}" y2="${num(baseline)}"/>` +
    `<line class="sure-figure__axis" x1="30" y1="20" x2="30" y2="${num(baseline)}"/>`
  const step = series.length > 0 ? plotW / series.length : 0
  let marks = ''
  if (raw.figureType === 'line' || raw.seriesType === 'line') {
    const points = series.map((point, i) => {
      const x = 30 + step * i + step / 2
      const y = baseline - (maximum > 0 ? (point.value / maximum) * plotH : 0)
      return `${num(x)},${num(y)}`
    }).join(' ')
    marks = `<polyline class="sure-figure__line" points="${points}"/>`
  } else {
    marks = series.map((point, i) => {
      const barH = maximum > 0 ? (point.value / maximum) * plotH : 0
      const x = 30 + step * i + 2
      const y = baseline - barH
      return `<rect class="sure-figure__bar" x="${num(x)}" y="${num(y)}" width="${num(Math.max(0, step - 4))}" height="${num(barH)}"/>`
    }).join('')
  }
  const svg = `<svg class="sure-figure__plot" viewBox="0 0 ${num(width)} ${num(height)}" role="img" aria-labelledby="${uid}-title ${uid}-desc">` +
    `<title id="${uid}-title">${title}</title><desc id="${uid}-desc">${desc}</desc>${axis}${marks}</svg>`
  const legend = `<ul class="sure-figure__legend">${series.map((point) => `<li>${escapeHtml(point.label)}</li>`).join('')}</ul>`
  const fallback = `<table><caption>${title}</caption><thead><tr><th>Category</th><th>Value</th></tr></thead><tbody>` +
    `${series.map((point) => `<tr><td>${escapeHtml(point.label)}</td><td>${num(point.value)}</td></tr>`).join('')}</tbody></table>`
  const showData = raw.fallback === true ? ' sure-figure--show-data' : ''
  return `<div class="sure-figure${showData}"${positioned} style="${style}">${svg}${legend}${fallback}</div>`
}

function renderBodyElement(
  element: Element,
  ctx: RenderCtx,
  sheet: Sheet,
  body: { width: number; height: number },
  index: number,
  oracle: MeasurementOracle | undefined,
): string {
  // A table's row-fit check (E_LAYOUT) runs before the generic bounds check
  // (E_PAGE), so an oversized row is reported as a layout failure, never a clip.
  const tableHtml = element.kind === 'table' ? renderTable(element, ctx, sheet, body, oracle) : undefined
  const style = positionedStyle(element, sheet)
  // sure-ui translates these paper-frame boxes into the printable origin for
  // print; wrappers without geometry stay in normal flow and are not marked.
  const positioned = geometry(element) ? ' data-sure-positioned' : ''
  switch (element.kind) {
    case 'text':
      return `<div${positioned} style="${style}${textStyle(element)}">${escapeHtml(elementText(element, ctx))}</div>`
    case 'line': {
      const g = geometry(element)
      const horizontal = element.direction !== 'vertical' && element.direction !== 'diagonal'
      const rule = horizontal
        ? `border-top:${pt(Math.max(1, g?.h ?? 1))} solid currentColor;`
        : `border-left:${pt(Math.max(1, g?.w ?? 1))} solid currentColor;`
      const transform = element.direction === 'diagonal' ? 'transform:rotate(-45deg);' : ''
      return `<div${positioned} style="${style}${rule}${transform}"></div>`
    }
    case 'rect':
      return `<div${positioned} style="${style}border:1px solid currentColor;"></div>`
    case 'image': {
      const monochrome = element.monochrome === true ? ' sure-document__graphic--monochrome' : ''
      const maxHeight = isFiniteNumber(element.maxHeight) ? `--sure-graphic-max-height:${pt(element.maxHeight)};` : ''
      let inner: string
      const rawSvg = typeof element.svg === 'string' ? element.svg : ''
      if (rawSvg.trim().length > 0) {
        const sanitized = sanitizeInlineSvgDetailed(rawSvg, {
          alt: element.alt,
          monochrome: element.monochrome === true,
        })
        inner = sanitized.renderable ? sanitized.svg : renderWordmark(element)
      } else {
        inner = renderWordmark(element)
      }
      return `<div class="sure-document__graphic${monochrome}"${positioned} style="${style}${maxHeight}">${inner}</div>`
    }
    case 'table':
      return `<div${positioned} style="${style}">${tableHtml}</div>`
    case 'figure':
      return renderFigure(element, index, style, positioned)
    case 'signature':
      return `<div class="sure-document__signature"${positioned} style="${style}">${escapeHtml(elementText(element, ctx))}</div>`
    case 'section': {
      const breakBefore = element.breakBefore ? ' sure-document__section--break-before' : ''
      return `<div class="sure-document__section${breakBefore}"${positioned} style="${style}">${escapeHtml(element.title ?? '')}</div>`
    }
    default:
      return ''
  }
}

// ---------------------------------------------------------------------------
// Sheet assembly
// ---------------------------------------------------------------------------

/** A panel is one physical sheet; with no panel list the bands are the panel. */
function panelsOf(layout: Layout): Band[][] {
  const panels = layout.panels
  if (!Array.isArray(panels) || panels.length === 0) return [layout.bands]
  return panels.map((raw, index) => {
    if (!Array.isArray(raw)) {
      return fail('E_LAYOUT', `panels[${index}] is not a band list`, 'a panel is an array of bands or {bands: []}.', { index })
    }
    return raw as Band[]
  })
}

function renderSheetFrame(
  sheet: Sheet,
  furniture: Partial<Record<FurnitureKind, Element>>,
  ctx: RenderCtx,
  sheetIndex: number,
  sheetCount: number,
  bodyHtml: string,
): string {
  const dims = sheetDimensions(sheet)
  const mark = furniture.watermark && repeats(furniture.watermark, sheetIndex)
    ? watermark(furniture.watermark, sheetIndex)
    : { html: '' }
  const vars = [
    `--sure-sheet-w:${pt(dims.w)}`,
    `--sure-sheet-h:${pt(dims.h)}`,
    `--sure-sheet-margin:${pt(sheet.margins.left)}`,
    `--sure-sheet-margin-top:${pt(sheet.margins.top)}`,
    `--sure-sheet-margin-right:${pt(sheet.margins.right)}`,
    `--sure-sheet-margin-bottom:${pt(sheet.margins.bottom)}`,
    `--sure-sheet-margin-left:${pt(sheet.margins.left)}`,
    `--sure-sheet-gap:${SHEET_GAP}`,
    '--sure-sheet-scale:1',
    // sure-ui owns the typography scale; the preview paints through its CSS
    // variable while the oracle uses the same map's point metrics.
    `font-family:${SURE_DOCUMENT_TYPOGRAPHY.body.css}`,
  ]
  if (sheet.header) vars.push(`--sure-sheet-header-height:${pt(sheet.header.height)}`)
  if (sheet.footer) vars.push(`--sure-sheet-footer-height:${pt(sheet.footer.height)}`)
  if (mark.angle !== undefined) vars.push(`--sure-watermark-angle:${num(mark.angle)}deg`)
  if (mark.opacity !== undefined) vars.push(`--sure-watermark-opacity:${num(mark.opacity)}`)

  const header = furnitureGrid('header', furniture.header, sheetIndex, {})

  let pageHtml = ''
  if (repeats(furniture.pageNumber, sheetIndex) && furniture.pageNumber) {
    const text = pageNumberText(furniture.pageNumber, sheetIndex, sheetCount)
    if (text) pageHtml = `<span class="sure-document__page">${escapeHtml(text)}</span>`
  }
  let dateHtml = ''
  if (repeats(furniture.date, sheetIndex) && furniture.date) {
    const text = dateText(furniture.date, ctx)
    if (text) dateHtml = `<span class="sure-document__date">${escapeHtml(text)}</span>`
  }
  const overrides: Partial<Record<Zone, string>> = {}
  if (dateHtml) overrides.left = dateHtml
  if (pageHtml) overrides.right = pageHtml
  const footer = furnitureGrid('footer', furniture.footer, sheetIndex, overrides, Boolean(dateHtml || pageHtml))

  return `<section class="sure-document__sheet" style="${vars.join(';')}">${mark.html}${header}${bodyHtml}${footer}</section>`
}

function renderSheet(
  sheet: Sheet,
  bands: Band[],
  furniture: Partial<Record<FurnitureKind, Element>>,
  ctx: RenderCtx,
  sheetIndex: number,
  sheetCount: number,
  oracle: MeasurementOracle | undefined,
): string {
  const body = bodyBox(sheet)
  const elements = bands.flatMap((band) => band.elements)
  const bodyHtml = elements.map((element, index) => {
    if ((FURNITURE_KINDS as readonly string[]).includes(element.kind)) return ''
    return renderBodyElement(element, ctx, sheet, body, index, oracle)
  }).join('')
  return renderSheetFrame(sheet, furniture, ctx, sheetIndex, sheetCount, bodyHtml)
}

/**
 * Render a flow layout containing tables. Each sheet is still a flat sibling;
 * tables cut on measured row heights inside the physical body box, repeat
 * their `<thead>` on continued sheets, and optionally carry subtotals.
 */
function renderFlowSheets(
  layout: Layout,
  furniture: Partial<Record<FurnitureKind, Element>>,
  ctx: RenderCtx,
  oracle: MeasurementOracle | undefined,
): string[] | undefined {
  const tables: TableElement[] = []
  const staticElements: Array<{ element: Element; index: number; repeat: boolean }> = []
  let elementIndex = 0
  for (const band of layout.bands) {
    for (const element of band.elements) {
      const current = elementIndex
      elementIndex += 1
      if ((FURNITURE_KINDS as readonly string[]).includes(element.kind)) continue
      if (element.kind === 'table') tables.push(element)
      else staticElements.push({ element, index: current, repeat: band.repeat === true })
    }
  }
  if (tables.length === 0) return undefined

  const sheet = layout.sheet
  const body = bodyBox(sheet)
  const bodyBottom = body.y + body.height
  const chunksBySheet: string[][] = [[]]
  let cursorSheet = 0
  let cursorY = body.y

  for (const table of tables) {
    const raw = table as unknown as Record<string, unknown>
    const geom = flowTableGeometry(table, body)
    const declaredRows = Array.isArray(raw.rows) ? raw.rows : []
    const rows: unknown[] = ctx.dataRows.length > 0 ? ctx.dataRows : declaredRows
    const columns = columnsOf(Array.isArray(raw.columns) ? raw.columns : [], rows)
    const carry = parseCarryForward(raw.carryForward, rows, columns)
    const rowHeightOverride = explicitRowHeight(raw)
    const fallbackRowHeight = rowHeightOverride ?? DEFAULT_FLOW_ROW_HEIGHT
    const rowHeights = rowHeightOverride !== undefined
      ? rows.map(() => rowHeightOverride)
      : rows.map((row) => {
        const record = isRecord(row) ? row : {}
        const text = columns.map((column) => cellText(record[column.field])).join(' ')
        return measureFlowRow(text, table, sheet, geom.w, oracle, fallbackRowHeight, 'table row')
      })
    const headerText = columns.map((column) => column.label).join(' ')
    const headerHeight = measureFlowRow(headerText, table, sheet, geom.w, oracle, fallbackRowHeight, 'table header')
    const bandHeight = carry
      ? measureFlowRow(
        [carry.broughtForwardLabel, carry.carriedForwardLabel, carry.totalLabel].join(' '),
        table, sheet, geom.w, oracle, fallbackRowHeight, 'subtotal band',
      )
      : 0
    const startY = geom.explicitY ?? cursorY
    const plan = planFlowTable({
      startSheet: cursorSheet,
      startY,
      body,
      headerHeight,
      rowHeights,
      bandHeight,
      repeatHeader: raw.repeatHeader !== false,
      ...(carry ? {
        carry: {
          values: carry.values,
          opening: carry.opening,
          broughtForward: carry.broughtForward,
          carriedForward: carry.carriedForward,
          total: carry.total,
        },
      } : {}),
    })
    for (const slice of plan.slices) {
      while (chunksBySheet.length <= slice.sheet) chunksBySheet.push([])
      chunksBySheet[slice.sheet]!.push(renderFlowTableSlice(
        table, columns, rows, rowHeights, slice, geom, carry, headerHeight, bandHeight,
      ))
    }
    cursorSheet = plan.nextSheet
    cursorY = plan.nextY
    if (cursorY >= bodyBottom - GEOMETRY_EPS) {
      cursorSheet += 1
      cursorY = body.y
    }
  }

  const sheetCount = chunksBySheet.length
  const renderStatic = (entries: typeof staticElements): string => entries
    .map((entry) => renderBodyElement(entry.element, ctx, sheet, body, entry.index, oracle))
    .join('')
  const staticFirst = renderStatic(staticElements.filter((entry) => !entry.repeat))
  const staticRepeat = renderStatic(staticElements.filter((entry) => entry.repeat))

  return chunksBySheet.map((chunks, index) => {
    const bodyHtml = `${index === 0 ? staticFirst : ''}${staticRepeat}${chunks.join('')}`
    return renderSheetFrame(sheet, furniture, ctx, index, sheetCount, bodyHtml)
  })
}

function buildResult(layout: Layout, sheets: string[]): RenderResult {
  const dims = sheetDimensions(layout.sheet)
  const margins = layout.sheet.margins
  const pageRule = `@page { size: ${pt(dims.w)} ${pt(dims.h)}; ` +
    `margin: ${pt(margins.top)} ${pt(margins.right)} ${pt(margins.bottom)} ${pt(margins.left)}; }`
  const html = `<style>${pageRule}</style>\n<div class="sure-document">\n${sheets.join('\n')}\n</div>`
  return { sheets, html, sheetCount: sheets.length }
}

/**
 * Render a layout to flat sheet siblings. The renderer owns `@page` geometry
 * (`design §11`); the sure-ui block owns everything on screen. Guards are
 * evaluated before any sheet is produced, so a failed guard emits nothing.
 */
export function renderDocument(input: RenderInput): RenderResult {
  const layout = parseLayout(input.layout)
  const data = input.data ?? {}
  const ctx: RenderCtx = {
    params: data.params ?? {},
    row: data.rows && data.rows.length > 0 ? data.rows[0] : undefined,
    dataRows: data.rows ?? [],
    capturedAt: data.capturedAt,
  }
  if (layout.guards) {
    for (const rule of layout.guards) {
      const passed = evaluateGuard(rule, { params: ctx.params, rows: ctx.dataRows })
      if (!passed) {
        fail('E_GUARD', `a guard failed: ${rule}`, 'do not print. Recompute server-side and re-render.', { rule })
      }
    }
  }
  // Wrap the injected measurer so an unresolvable token fails E_FONT (A32).
  const oracle = input.oracle ? createMeasurementOracle(input.oracle) : undefined

  const panels = panelsOf(layout)
  // Furniture is sheet-level: top-level bands declare it once and it applies
  // to every panel; a panel may also carry its own copy (first one wins).
  const furniture = collectFurniture(
    [...layout.bands, ...panels.flatMap((panelBands) => panelBands)].flatMap((band) => band.elements),
  )
  if (layout.mode === 'flow') {
    const flowSheets = renderFlowSheets(layout, furniture, ctx, oracle)
    if (flowSheets) return buildResult(layout, flowSheets)
  }
  const sheetCount = panels.length
  const sheets = panels.map((bands, index) => renderSheet(layout.sheet, bands, furniture, ctx, index, sheetCount, oracle))
  return buildResult(layout, sheets)
}

/** One panel is still a document result; a fragment is a panel, not a sheet (§9.3). */
export function renderPanel(input: Parameters<typeof renderDocument>[0]): ReturnType<typeof renderDocument> {
  return renderDocument(input)
}
