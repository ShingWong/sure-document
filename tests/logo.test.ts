// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DocumentError, renderDocument } from '../src/index.js'

// Synthetic fixtures only: invented party, geometric logo, round geometry.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

interface LogoGolden {
  synthetic: boolean
  seed: number
  svg: string
  alt: string
  wordmark: { text: string; size: number; bold: boolean }
  expected: {
    classes: string[]
    contains: string[]
    forbids: string[]
    wordmark: string
  }
}

const golden = JSON.parse(readFileSync(join(ROOT, 'fixtures', 'logo-golden.json'), 'utf8')) as LogoGolden

function fixed(elements: Record<string, unknown>[]) {
  return {
    mode: 'fixed',
    sheet: { size: 'letter', orientation: 'portrait', margins: 36 },
    bands: [{ id: 'body', elements }],
  }
}

function image(extra: Record<string, unknown> = {}) {
  return { kind: 'image', id: 'logo', x: 36, y: 36, w: 120, h: 60, ...extra }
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

describe('document-logo / image — inline SVG contract (A18)', () => {
  it('renders the golden logo at its declared box with maxHeight, monochrome, alt and accessibility preserved', () => {
    expect(golden.synthetic).toBe(true)
    const result = renderDocument({
      layout: fixed([image({
        svg: golden.svg,
        alt: golden.alt,
        maxHeight: 40,
        monochrome: true,
        fallback: 'wordmark',
        wordmark: golden.wordmark,
      })]),
    })
    for (const className of golden.expected.classes) expect(result.html).toContain(className)
    for (const needle of golden.expected.contains) expect(result.html).toContain(needle)
    for (const needle of golden.expected.forbids) expect(result.html).not.toContain(needle)
    expect(result.html).toContain('<title>Example Holdings mark</title>')
    expect(result.html).toContain('<desc>Two geometric bars.</desc>')
    expect(result.html).not.toContain('<img')
    expect(result.html).not.toContain('<link')
    expect(result.html).not.toContain('@import')
    expect(result.html).not.toContain('url(')
  })

  it('preserves palette when monochrome is false and rewrites paint when true', () => {
    const color = renderDocument({ layout: fixed([image({ svg: golden.svg, alt: golden.alt })]) }).html
    expect(color).toContain('fill="#112233"')
    expect(color).toContain('stroke="#112233"')
    expect(color).not.toContain('sure-document__graphic--monochrome')

    const mono = renderDocument({ layout: fixed([image({ svg: golden.svg, alt: golden.alt, monochrome: true })]) }).html
    expect(mono).toContain('sure-document__graphic--monochrome')
    expect(mono).toContain('color="currentColor"')
    expect(mono).not.toContain('#112233')
    expect(mono).not.toContain('#445566')
  })

  it('keeps intrinsic aspect metadata (viewBox/width/height) for sure-ui max-width/max-height:auto rules', () => {
    const html = renderDocument({
      layout: fixed([image({
        svg: '<svg width="240" height="80" viewBox="0 0 240 80" preserveAspectRatio="xMidYMid meet"><rect width="240" height="80"/></svg>',
        alt: 'Aspect logo',
        maxHeight: 36,
      })]),
    }).html
    expect(html).toContain('width="240"')
    expect(html).toContain('height="80"')
    expect(html).toContain('viewBox="0 0 240 80"')
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"')
    expect(html).toContain('--sure-graphic-max-height:36pt')
  })

  it('falls back to a wordmark for missing, empty or effectively empty SVG — never a broken box', () => {
    const cases: Array<Record<string, unknown>> = [
      { alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
      { svg: '', alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
      { svg: '   \n ', alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
      { svg: '<svg/>', alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
      { svg: '<svg><g></g></svg>', alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
      { svg: '<svg><title>Acme</title><desc>Empty mark</desc></svg>', alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
      { svg: '<svg><text>   </text></svg>', alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark },
    ]
    for (const extra of cases) {
      const html = renderDocument({ layout: fixed([image(extra)]) }).html
      expect(html).toContain(golden.expected.wordmark)
      expect(html).toContain('role="img"')
      expect(html).toContain(`aria-label="${golden.alt}"`)
      expect(html).toContain('font-size:14pt')
      expect(html).toContain('font-weight:bold')
      expect(html).not.toContain('<img')
      expect(html).not.toContain('<svg')
    }
  })

  it('treats a nested shape primitive or non-whitespace text as renderable SVG content', () => {
    for (const svg of [
      '<svg viewBox="0 0 10 10"><g><rect width="10" height="10"/></g></svg>',
      '<svg viewBox="0 0 10 10"><text x="1" y="8">Acme</text></svg>',
    ]) {
      const html = renderDocument({ layout: fixed([image({ svg, alt: golden.alt, fallback: 'wordmark', wordmark: golden.wordmark })]) }).html
      expect(html).toContain('<svg')
      expect(html).not.toContain('font-size:14pt')
    }
  })

  it('preserves transparent paint in the monochrome render path', () => {
    const html = renderDocument({
      layout: fixed([image({
        svg: '<svg viewBox="0 0 10 10"><path d="M0 0" fill=" none " stroke="transparent"/><rect width="1" height="1" fill="transparent"/></svg>',
        alt: golden.alt,
        monochrome: true,
      })]),
    }).html
    expect(html).toContain('<path d="M0 0" fill=" none " stroke="transparent"/>')
    expect(html).toContain('<rect width="1" height="1" fill="transparent"/>')
  })

  it('uses alt as the wordmark when no wordmark option is supplied, and escapes it', () => {
    const html = renderDocument({
      layout: fixed([image({ alt: 'Example <Holdings> "LLC"' })]),
    }).html
    expect(html).toContain('Example &lt;Holdings&gt; &quot;LLC&quot;')
    expect(html).toContain('aria-label="Example &lt;Holdings&gt; &quot;LLC&quot;"')
    expect(html).not.toContain('<Holdings>')
  })

  it('supports a plain-string wordmark fallback', () => {
    const html = renderDocument({
      layout: fixed([image({ svg: '', alt: 'Example alt', wordmark: 'Example Wordmark' })]),
    }).html
    expect(html).toContain('>Example Wordmark</span>')
    expect(html).toContain('aria-label="Example alt"')
  })

  it('rejects network, data and relative image.src with E_ASYNC (inline SVG only)', () => {
    for (const src of ['https://example.com/logo.png', 'http://example.com/logo.png', 'data:image/png;base64,AAAA', './logo.svg']) {
      expectCode(() => renderDocument({
        layout: fixed([image({ src, alt: 'Logo' })]),
      }), 'E_ASYNC')
    }
    // An empty src is treated as a missing asset, not a fetch.
    const fallback = renderDocument({ layout: fixed([image({ src: '', alt: 'Example alt' })]) }).html
    expect(fallback).toContain('Example alt')
    expect(fallback).not.toContain('<img')
  })

  it('rejects malicious inline SVG with E_SVG before emitting any sheet', () => {
    for (const svg of [
      '<svg><script>alert(1)</script></svg>',
      '<svg onload="alert(1)"></svg>',
      '<svg><foreignObject><iframe src="https://example.com"></iframe></foreignObject></svg>',
      '<svg><style>@import url(https://example.com/x.css);</style></svg>',
      '<svg><use href="https://example.com/x.svg#p"/></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "https://example.com/x">]><svg>&xxe;</svg>',
      '<svg><g></svg>',
      '<svg>\u0000</svg>',
      `<svg>${' '.repeat(40 * 1024)}</svg>`,
    ]) {
      expectCode(() => renderDocument({
        layout: fixed([image({ svg, alt: 'Logo' })]),
      }), 'E_SVG')
    }
  })

  it('validates documented wordmark/fallback shape with E_LAYOUT', () => {
    expectCode(() => renderDocument({
      layout: fixed([image({ svg: '', fallback: 'initials' })]),
    }), 'E_LAYOUT')
    expectCode(() => renderDocument({
      layout: fixed([image({ svg: '', wordmark: { text: 42 } })]),
    }), 'E_LAYOUT')
    expectCode(() => renderDocument({
      layout: fixed([image({ svg: '', maxHeight: 0 })]),
    }), 'E_LAYOUT')
  })
})
