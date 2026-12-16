// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest'
import { DocumentError, renderDocument } from '../src/index.js'

/**
 * Executable evidence for docs/INVARIANTS.md. Positive tests assert the
 * guarantees this version keeps; `it.fails` pins a known gap so it is visible
 * in CI and must be flipped to `it` when the gap closes. Synthetic data only.
 */

const synthetic = { synthetic: true, seed: 20261119 }

function fixed(elements: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return {
    mode: 'fixed',
    sheet: { size: 'letter', orientation: 'portrait' },
    bands: [{ id: 'body', elements }],
    ...extra,
  }
}

function text(id: string, x: number, y: number, extra: Record<string, unknown> = {}) {
  return { kind: 'text', id, x, y, w: 240, h: 14, ...extra }
}

describe('SURE-DOC evidence — fixed mode', () => {
  it('SURE-DOC-001: the same layout and data are byte-identical', () => {
    const layout = fixed([text('party', 36, 36, { expr: '@party' })])
    const data = { ...synthetic, params: { party: 'Test Person A' } }
    const first = renderDocument({ layout, data })
    const second = renderDocument({ layout, data })
    expect(second.html).toBe(first.html)
    expect(second.sheets).toEqual(first.sheets)
    expect(second.sheetCount).toBe(first.sheetCount)
  })

  it('SURE-DOC-003: a value cannot close its text node', () => {
    const html = renderDocument({
      layout: fixed([text('party', 36, 36, { expr: '@party' })]),
      data: { ...synthetic, params: { party: '<script>alert(1)</script>' } },
    }).html
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('SURE-DOC-007: @page uses canonical point size and margins', () => {
    const html = renderDocument({
      layout: fixed([], { sheet: { size: 'letter', orientation: 'landscape', margins: 36 } }),
    }).html
    expect(html).toContain('@page { size: 792pt 612pt; margin: 36pt 36pt 36pt 36pt; }')
  })

  it('SURE-DOC-010: one flat sibling per panel', () => {
    const panels = [1, 2, 3].map((n) => ({ bands: [{ elements: [text(`t${n}`, 36, 36, { text: `Panel ${n}` })] }] }))
    const result = renderDocument({ layout: fixed([], { panels }) })
    expect(result.sheetCount).toBe(3)
    expect(result.sheets).toHaveLength(3)
    for (const sheet of result.sheets) {
      expect(sheet.startsWith('<section class="sure-document__sheet"')).toBe(true)
      expect(sheet.endsWith('</section>')).toBe(true)
    }
  })

  it('SURE-DOC-013: a row taller than the body fails E_LAYOUT', () => {
    const table = { kind: 'table', x: 36, y: 36, w: 540, h: 900, columns: ['Item'], rows: [{ Item: 'X' }] }
    let error: unknown
    try {
      renderDocument({ layout: fixed([table]) })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DocumentError)
    expect((error as DocumentError).code).toBe('E_LAYOUT')
  })

  it('SURE-DOC-005: unsafe SVG is rejected through the allowlisted safe primitive', () => {
    let error: unknown
    try {
      renderDocument({
        layout: fixed([{
          kind: 'image', x: 36, y: 36, w: 50, h: 50,
          svg: '<svg><foreignObject><iframe src="https://example.com"></iframe></foreignObject></svg>',
        }]),
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DocumentError)
    expect((error as DocumentError).code).toBe('E_SVG')

    const safe = renderDocument({
      layout: fixed([{
        kind: 'image', x: 36, y: 36, w: 50, h: 50,
        svg: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
        alt: 'Example mark',
      }]),
    }).html
    expect(safe).toContain('<circle cx="5" cy="5" r="4"/>')
    expect(safe).not.toContain('foreignObject')
    expect(safe).not.toContain('iframe')
  })

  it('SURE-DOC-006: image.src cannot reference a network URL and no external resource is emitted', () => {
    let error: unknown
    try {
      renderDocument({
        layout: fixed([{ kind: 'image', x: 36, y: 36, w: 50, h: 50, src: 'https://example.com/logo.png', alt: 'Logo' }]),
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DocumentError)
    expect((error as DocumentError).code).toBe('E_ASYNC')

    const html = renderDocument({
      layout: fixed([{
        kind: 'image', x: 36, y: 36, w: 50, h: 50,
        svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
        alt: 'Logo',
      }]),
    }).html
    expect(html).not.toContain('https://example.com')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<link')
    expect(html).not.toContain('@import')
  })

  it('SURE-DOC-022: a figure has an accessible name and description', () => {
    const html = renderDocument({
      layout: fixed([{
        kind: 'figure', id: 'bars', x: 36, y: 36, w: 200, h: 100,
        title: 'Points by label', desc: 'Two synthetic values.',
        series: [{ label: 'Delta', value: 1 }, { label: 'Beta', value: 2 }],
      }]),
    }).html
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-labelledby="bars-title bars-desc"')
    expect(html).toContain('<title id="bars-title">Points by label</title>')
    expect(html).toContain('<desc id="bars-desc">Two synthetic values.</desc>')
  })
})

describe('SURE-DOC gap pins — expected to fail today', () => {
  // Flip these to `it` in the same change that closes the gap. They are
  // deliberately expected failures, not accepted behaviour.
  it.fails('SURE-DOC-004: figure.id cannot inject an attribute', () => {
    const html = renderDocument({
      layout: fixed([{
        kind: 'figure', id: 'x" onload="alert(1)', x: 36, y: 36, w: 200, h: 100,
        series: [{ label: 'Delta', value: 1 }],
      }]),
    }).html
    expect(html).not.toContain('onload=')
  })

  it.fails('SURE-DOC-004: text.align cannot inject a CSS declaration', () => {
    const html = renderDocument({
      layout: fixed([text('t', 36, 36, { text: 'X', align: 'left;background:url(https://example.com/x)' })]),
    }).html
    expect(html).not.toContain('background:url(')
  })

  it.fails('SURE-DOC-020: unsupported flow sections fail instead of rendering blank', () => {
    expect(() => renderDocument({
      layout: {
        mode: 'flow',
        sheet: { size: 'letter' },
        sections: [{ elements: [text('t', 36, 36, { text: 'X' })] }],
      } as unknown,
    })).toThrow()
  })
})
