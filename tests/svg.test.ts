// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest'
import { DocumentError, SVG_LIMITS, sanitizeInlineSvg } from '../src/index.js'

// Synthetic vectors only: geometric marks and invented labels.

function svgError(svg: string, options?: Parameters<typeof sanitizeInlineSvg>[1]): DocumentError {
  try {
    sanitizeInlineSvg(svg, options)
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentError)
    const documentError = error as DocumentError
    expect(documentError.code).toBe('E_SVG')
    return documentError
  }
  throw new Error('expected sanitizeInlineSvg to throw E_SVG')
}

describe('sanitizeInlineSvg — safe preservation', () => {
  const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" ' +
    'aria-labelledby="mark-title mark-desc" fill="none" stroke="#111111" stroke-width="1.5">' +
    '<title id="mark-title">Example mark</title>' +
    '<desc id="mark-desc">Synthetic geometric logo.</desc>' +
    '<!-- a harmless comment -->' +
    '<g transform="translate(1 2)">' +
    '<path d="M0 0 L10 10" fill="#111111"/>' +
    '<rect x="1" y="1" width="4" height="4"/>' +
    '<circle cx="12" cy="12" r="4"/>' +
    '<ellipse cx="6" cy="6" rx="2" ry="3"/>' +
    '<line x1="0" y1="0" x2="5" y2="5" stroke-linecap="round"/>' +
    '<polyline points="0,0 2,2 4,0"/>' +
    '<polygon points="1,1 3,1 2,3"/>' +
    '<text x="1" y="2" text-anchor="start">A &amp; B</text>' +
    '</g></svg>'

  it('preserves allowlisted vector primitives, geometry, accessibility and title/desc', () => {
    const out = sanitizeInlineSvg(safeSvg)
    for (const tag of ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'title', 'desc']) {
      expect(out).toContain(`<${tag}`)
    }
    expect(out).toContain('viewBox="0 0 24 24"')
    expect(out).toContain('role="img"')
    expect(out).toContain('aria-labelledby="mark-title mark-desc"')
    expect(out).toContain('<title id="mark-title">Example mark</title>')
    expect(out).toContain('<desc id="mark-desc">Synthetic geometric logo.</desc>')
    expect(out).toContain('transform="translate(1 2)"')
    expect(out).toContain('fill="none"')
    expect(out).toContain('stroke="#111111"')
    expect(out).toContain('text-anchor="start"')
    expect(out).toContain('>A &amp; B</text>')
    expect(out).not.toContain('a harmless comment')
    expect(sanitizeInlineSvg(safeSvg)).toBe(out)
  })

  it('escapes text rather than reintroducing markup', () => {
    const out = sanitizeInlineSvg('<svg><title>&lt;script&gt;alert(1)&lt;/script&gt;</title></svg>')
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(out).not.toContain('<script>')
  })

  it('adds accessible alt/role only when the root has no authored name/role', () => {
    const added = sanitizeInlineSvg('<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>', { alt: 'Example logo' })
    expect(added).toContain('role="img"')
    expect(added).toContain('aria-label="Example logo"')

    const authored = sanitizeInlineSvg('<svg role="img" aria-label="Authored mark"><title>Authored mark</title></svg>', {
      alt: 'Layout alt',
    })
    expect(authored).toContain('aria-label="Authored mark"')
    expect(authored).not.toContain('Layout alt')
    expect(authored.match(/role=/g)).toHaveLength(1)
  })

  it('renders monochrome SVG in currentColor, preserving none and accessibility', () => {
    const out = sanitizeInlineSvg(
      '<svg viewBox="0 0 10 10"><path d="M0 0" fill="#ff0000" stroke="#0000ff"/><rect width="1" height="1" fill="none"/></svg>',
      { alt: 'Example logo', monochrome: true },
    )
    expect(out).toContain('color="currentColor"')
    expect(out).toContain('fill="currentColor"')
    expect(out).toContain('<path d="M0 0" fill="currentColor" stroke="currentColor"/>')
    expect(out).toContain('<rect width="1" height="1" fill="none"/>')
    expect(out).toContain('aria-label="Example logo"')
    expect(out).not.toContain('#ff0000')
    expect(out).not.toContain('#0000ff')
  })
})

describe('sanitizeInlineSvg — attack corpus (fail closed with E_SVG)', () => {
  const attacks: Array<[string, string]> = [
    ['script element', '<svg><script>alert(1)</script></svg>'],
    ['event handler on root', '<svg onload="alert(1)"/>'],
    ['event handler nesting', '<svg><g onclick="alert(1)"><path d="M0 0"/></g></svg>'],
    ['foreignObject', '<svg><foreignObject><iframe src="https://example.com"></iframe></foreignObject></svg>'],
    ['iframe', '<svg><iframe src="https://example.com"></iframe></svg>'],
    ['object', '<svg><object data="https://example.com/x"></object></svg>'],
    ['embed', '<svg><embed src="https://example.com/x"/></svg>'],
    ['style element', '<svg><style>@import url(https://example.com/x.css);</style></svg>'],
    ['style attribute', '<svg style="background:url(https://example.com/x)"></svg>'],
    ['anchor href', '<svg><a href="https://example.com"><path d="M0 0"/></a></svg>'],
    ['use href', '<svg><use href="https://example.com/x.svg#p"/></svg>'],
    ['xlink href', '<svg xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="external.svg#p"/></svg>'],
    ['image href', '<svg><image href="https://example.com/logo.png"/></svg>'],
    ['javascript url', '<svg><path d="M0 0" fill="javascript:alert(1)"/></svg>'],
    ['css url()', '<svg><path d="M0 0" fill="url(https://example.com/x)"/></svg>'],
    ['data:text/html url', '<svg><path d="M0 0" fill="data:text/html;base64,PHNjcmlwdD4="/></svg>'],
    ['DOCTYPE/ENTITY', '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "https://example.com/x">]><svg>&xxe;</svg>'],
    ['DOCTYPE', '<!DOCTYPE svg><svg/>'],
    ['processing instruction', '<?xml version="1.0"?><svg/>'],
    ['CDATA', '<svg><![CDATA[x]]></svg>'],
    ['mismatched close', '<svg><g></svg>'],
    ['stray close', '<svg><path></path></g></svg>'],
    ['unclosed element', '<svg><path>'],
    ['unterminated attribute', '<svg viewBox="0 0 1 1></svg>'],
    ['unquoted attribute', '<svg width></svg>'],
    ['duplicate attribute', '<svg width="1" width="2"/>'],
    ['unknown entity', '<svg><text>&bogus;</text></svg>'],
    ['two roots', '<svg/><svg/>'],
    ['non-allowlisted root', '<div></div>'],
    ['wrong root element', '<g/>'],
    ['empty input', ''],
    ['whitespace input', '   '],
    ['illegal NUL control', '<svg>\u0000</svg>'],
    ['illegal BEL control', '<svg><text>\u0007</text></svg>'],
    ['illegal numeric control reference', '<svg><text>&#x1;</text></svg>'],
    ['tspan child (not allowlisted)', '<svg><title><tspan>x</tspan></title></svg>'],
    ['text child in shape', '<svg><path d="M0 0">text</path></svg>'],
    ['stray text in group', '<svg><g>stray text</g></svg>'],
    ['nested markup in text', '<svg><text><g>nested</g></text></svg>'],
  ]

  for (const [name, svg] of attacks) {
    it(`rejects ${name}`, () => {
      const error = svgError(svg)
      expect(error.hint).toBeTruthy()
    })
  }

  it('enforces byte, element-count and nesting-depth bounds', () => {
    const oversized = `<svg>${' '.repeat(SVG_LIMITS.maxBytes)}</svg>`
    expect(svgError(oversized).details?.maxBytes).toBe(SVG_LIMITS.maxBytes)

    const tooMany = `<svg>${'<path/>'.repeat(SVG_LIMITS.maxElements)}</svg>`
    expect(svgError(tooMany).details?.maxElements).toBe(SVG_LIMITS.maxElements)

    const deep = `<svg>${'<g>'.repeat(SVG_LIMITS.maxDepth)}<path/>${'</g>'.repeat(SVG_LIMITS.maxDepth)}</svg>`
    expect(svgError(deep).details?.maxDepth).toBe(SVG_LIMITS.maxDepth)
  })
})
