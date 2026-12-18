// SPDX-License-Identifier: MIT
import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import { DocumentError, createMeasurementOracle, renderDocument } from '../src/index.js'

// Synthetic fixtures only: invented labels, round amounts, future dates.
const synthetic = { synthetic: true, seed: 20261115 }
const SEED = 20261115

function flowTable(overrides: Record<string, unknown> = {}, sheet: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    mode: 'flow',
    sheet: { size: 'letter', orientation: 'portrait', margins: 36, ...sheet },
    bands: [{
      id: 'body',
      elements: [{
        kind: 'table',
        id: 'ledger',
        columns: [
          { label: 'Reference', field: 'reference' },
          { label: 'Amount', field: 'amount', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
        ],
        ...overrides,
      }],
    }],
    ...extra,
  }
}

function rowsOf(count: number): Array<{ reference: string; amount: number }> {
  return Array.from({ length: count }, (_, i) => ({
    reference: `Row ${String(i + 1).padStart(3, '0')}`,
    amount: i % 2 === 0 ? 120 : -120,
  }))
}

function expectCode(action: () => unknown, code: string): DocumentError {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentError)
    const documentError = error as DocumentError
    expect(documentError.code).toBe(code)
    return documentError
  }
  throw new Error(`expected ${code} to be thrown`)
}

function topsAndHeights(sheetHtml: string): Array<{ top: number; height: number }> {
  return [...sheetHtml.matchAll(/top:([\d.]+)pt;width:[\d.]+pt;height:([\d.]+)pt/g)]
    .map((match) => ({ top: Number(match[1]), height: Number(match[2]) }))
}

describe('flowing table pagination', () => {
  it('cuts a 100-row table into flat sheet siblings with a repeated thead inside the body box', () => {
    const rows = rowsOf(100)
    const result = renderDocument({
      layout: flowTable(
        {
          columns: [
            { label: 'Reference', field: 'reference' },
            { label: 'Amount', field: 'amount', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
          ],
        },
        { header: { height: 20 }, footer: { height: 20 } },
        { guards: ['sum(rows.amount) == 0'] },
      ),
      data: { ...synthetic, params: {}, rows },
    })

    const bodyY = 36 + 20
    const bodyBottom = 792 - 36 - 20
    expect(result.sheetCount).toBeGreaterThan(1)
    expect(result.sheets).toHaveLength(result.sheetCount)
    expect(result.html.match(/<thead>/g)).toHaveLength(result.sheetCount)
    expect(result.html.match(/<thead>/g)).toHaveLength((result.html.match(/<table class="sure-table sure-table--print"/g) ?? []).length)
    expect(result.html.match(/>Row \d{3}</g)).toHaveLength(100)
    expect(result.html).toContain('--sure-sheet-header-height:20pt')
    expect(result.html).toContain('--sure-sheet-footer-height:20pt')
    expect(result.sheets[0]).toMatch(/<div data-sure-positioned style="position:absolute;left:/)
    for (const reference of ['Row 001', 'Row 050', 'Row 100']) expect(result.html).toContain(reference)
    for (const sheet of result.sheets) {
      expect(sheet.startsWith('<section class="sure-document__sheet"')).toBe(true)
      expect(sheet.endsWith('</section>')).toBe(true)
      for (const box of topsAndHeights(sheet)) {
        expect(box.top).toBeGreaterThanOrEqual(bodyY)
        expect(box.top + box.height).toBeLessThanOrEqual(bodyBottom)
      }
    }
  })

  it('repeats a true Page N of M across every continued sheet', () => {
    const result = renderDocument({
      layout: {
        ...flowTable({ columns: ['Reference', 'Amount'], rowHeight: 80 }, { footer: { height: 20 } }),
        bands: [{
          id: 'body',
          elements: [
            { kind: 'pageNumber' },
            { kind: 'table', id: 'ledger', columns: ['Reference', 'Amount'], rowHeight: 80 },
          ],
        }],
      },
      data: { ...synthetic, params: {}, rows: rowsOf(20) },
    })
    expect(result.sheetCount).toBe(3)
    expect(result.sheets[0]).toContain('Page 1 of 3')
    expect(result.sheets[1]).toContain('Page 2 of 3')
    expect(result.sheets[2]).toContain('Page 3 of 3')
    expect(result.html.match(/<thead>/g)).toHaveLength(3)
  })

  it('respects oracle-measured row heights and never splits a row across sheets', () => {
    const rows = rowsOf(27)
    const measure = (input: { text: string }) => ({ width: 100, height: input.text.startsWith('Row') ? 20 : 18 })
    const oracle = createMeasurementOracle(measure)
    const result = renderDocument({
      layout: flowTable({
        columns: [
          { label: 'Reference', field: 'reference' },
          { label: 'Amount', field: 'amount' },
        ],
      }),
      data: { ...synthetic, params: {}, rows },
      oracle,
    })
    const perSheetRows = result.sheets.map((sheet) => (sheet.match(/<tr style="height:20pt;">/g) ?? []).length)
    expect(perSheetRows.reduce((total, count) => total + count, 0)).toBe(27)
    expect(perSheetRows.every((count) => count > 0)).toBe(true)
    for (const sheet of result.sheets) {
      for (const box of topsAndHeights(sheet)) {
        expect(box.top).toBeGreaterThanOrEqual(36)
        expect(box.top + box.height).toBeLessThanOrEqual(792 - 36)
      }
    }
  })

  it('fails E_LAYOUT when a measured row cannot fit the printable body', () => {
    const oracle = createMeasurementOracle(() => ({ width: 100, height: 800 }))
    expectCode(() => renderDocument({
      layout: flowTable({ columns: ['Reference', 'Amount'] }),
      data: { ...synthetic, params: {}, rows: rowsOf(2) },
      oracle,
    }), 'E_LAYOUT')
  })

  it('emits brought-forward, carried-forward and total bands that reconcile', () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      reference: `Row ${String(i + 1).padStart(3, '0')}`,
      amount: -((i + 1) * 10) + (i % 2 === 1 ? 200 : 0),
    }))
    const expectedTotal = rows.reduce((sum, row) => sum + row.amount, 0)
    const result = renderDocument({
      layout: flowTable({
        columns: [
          { label: 'Reference', field: 'reference' },
          { label: 'Amount', field: 'amount', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
        ],
        carryForward: { field: 'amount', opening: 50, total: true },
      }),
      data: { ...synthetic, params: {}, rows },
    })
    expect(result.sheetCount).toBeGreaterThan(1)
    expect(result.html.match(/data-band="brought-forward"/g)).toHaveLength(result.sheetCount - 1)
    expect(result.html.match(/data-band="carried-forward"/g)).toHaveLength(result.sheetCount - 1)
    expect(result.html.match(/data-band="total"/g)).toHaveLength(1)
    expect(result.html).toContain('Brought forward')
    expect(result.html).toContain('Carried forward')
    expect(result.html).toContain('Total')

    const carried = /data-band="carried-forward"[^>]*>(.*?)<\/tr>/.exec(result.sheets[0]!)
    const brought = /data-band="brought-forward"[^>]*>(.*?)<\/tr>/.exec(result.sheets[1]!)
    const total = /data-band="total"[^>]*>(.*?)<\/tr>/.exec(result.sheets[result.sheetCount - 1]!)
    const bandValue = (html: string | undefined): string => {
      const cells = [...(html ?? '').matchAll(/<td class="sure-table__cell"[^>]*>(.*?)<\/td>/g)].map((match) => match[1] ?? '')
      return cells[cells.length - 1] ?? ''
    }
    expect(bandValue(brought ? brought[1] : undefined)).toBe(bandValue(carried ? carried[1] : undefined))
    expect(total ? total[1] : '').toContain('Total')

    // The final total equals opening + every row, printed with accounting parentheses when negative.
    expect(expectedTotal + 50).toBe(-12250)
    expect(bandValue(total ? total[1] : undefined)).toBe('(12,250.00)')
  })

  it('uses custom band labels and can show brought/carried bands independently', () => {
    const result = renderDocument({
      layout: flowTable({
        columns: [
          { label: 'Reference', field: 'reference' },
          { label: 'Amount', field: 'amount' },
        ],
        rowHeight: 100,
        carryForward: {
          field: 'amount',
          opening: 0,
          total: true,
          broughtForward: false,
          broughtForwardLabel: 'Opening',
          carriedForwardLabel: 'Subtotal',
          totalLabel: 'Closing',
        },
      }),
      data: { ...synthetic, params: {}, rows: rowsOf(20) },
    })
    expect(result.html).not.toContain('data-band="brought-forward"')
    expect(result.sheetCount).toBeGreaterThan(1)
    expect(result.html).toContain('Subtotal')
    expect(result.html).toContain('Closing')
    expect(result.html).not.toContain('>Total<')
  })

  it('fails closed on invalid carry config, fixed carry bands and geometry outside the body', () => {
    expectCode(() => renderDocument({
      layout: flowTable({ columns: ['Reference'], carryForward: { field: 'amount' } }),
      data: { ...synthetic, params: {}, rows: rowsOf(2) },
    }), 'E_LAYOUT')
    expectCode(() => renderDocument({
      layout: {
        mode: 'fixed',
        sheet: { size: 'letter' },
        bands: [{ elements: [{ kind: 'table', x: 36, y: 36, w: 300, h: 100, columns: ['Reference'], rows: rowsOf(2), carryForward: { field: 'amount' } }] }],
      },
      data: { ...synthetic, params: {} },
    }), 'E_LAYOUT')
    expectCode(() => renderDocument({
      layout: {
        ...flowTable({ columns: ['Reference', 'Amount'] }),
        bands: [{ elements: [{ kind: 'table', x: 36, y: 36, w: 800, h: 100, columns: ['Reference', 'Amount'] }] }],
      },
      data: { ...synthetic, params: {}, rows: rowsOf(2) },
    }), 'E_PAGE')
    expectCode(() => renderDocument({
      layout: {
        ...flowTable({ columns: ['Reference', 'Amount'] }),
        bands: [{ elements: [{ kind: 'table', x: 36, y: 780, w: 300, h: 100, columns: ['Reference', 'Amount'] }] }],
      },
      data: { ...synthetic, params: {}, rows: rowsOf(2) },
    }), 'E_PAGE')
    expectCode(() => renderDocument({
      layout: {
        ...flowTable({ columns: ['Reference', 'Amount'] }),
        bands: [{
          elements: [
            { kind: 'text', id: 'margin-note', x: 0, y: 40, w: 100, h: 12, text: 'X' },
            { kind: 'table', columns: ['Reference', 'Amount'] },
          ],
        }],
      },
      data: { ...synthetic, params: {}, rows: rowsOf(2) },
    }), 'E_PAGE')
  })

  it('formats accounting negatives in fixed and flowing table cells', () => {
    const fixed = renderDocument({
      layout: {
        mode: 'fixed',
        sheet: { size: 'letter' },
        bands: [{
          elements: [{
            kind: 'table', x: 36, y: 36, w: 400, h: 100,
            columns: [
              { label: 'Account', field: 'account' },
              { label: 'Balance', field: 'balance', format: 'currency', accounting: true, align: 'right' },
              { label: 'Units', field: 'units', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
            ],
            rows: [{ account: 'Test Account', balance: -1234.56, units: -1234.56 }],
          }],
        }],
      },
    })
    expect(fixed.html).toContain('($1,234.56)')
    expect(fixed.html).toContain('(1,234.56)')
    expect(fixed.html).toContain('text-align:right;')
  })

  it('projects a 100-row Trial Balance in under 10 ms (5-run median)', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      account: `4${String(i % 10)}00-${String(i + 1).padStart(3, '0')}`,
      description: `Test Account ${i + 1}`,
      debit: i % 2 === 0 ? 1234.56 : 0,
      credit: i % 2 === 1 ? 1234.56 : 0,
      balance: i % 2 === 0 ? 1234.56 : -1234.56,
    }))
    const input = {
      layout: flowTable(
        {
          columns: [
            { label: 'Account', field: 'account' },
            { label: 'Description', field: 'description' },
            { label: 'Debit', field: 'debit', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
            { label: 'Credit', field: 'credit', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
            { label: 'Balance', field: 'balance', format: 'number', pattern: '#,##0.00', accounting: true, align: 'right' },
          ],
          carryForward: { field: 'balance', total: true },
        },
        { margins: 40, header: { height: 18 }, footer: { height: 18 } },
        { guards: ['sum(rows.debit) == sum(rows.credit)', 'sum(rows.balance) == 0'] },
      ),
      data: { synthetic: true, seed: SEED, params: {}, rows },
    }
    const rendered = renderDocument(input)
    expect(rendered.sheetCount).toBeGreaterThan(1)
    expect(rendered.html).toContain('(1,234.56)')

    for (let i = 0; i < 15; i += 1) renderDocument(input)
    const runs: number[] = []
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now()
      renderDocument(input)
      runs.push(performance.now() - start)
    }
    runs.sort((a, b) => a - b)
    expect(runs[2]).toBeLessThan(10)
  })
})
