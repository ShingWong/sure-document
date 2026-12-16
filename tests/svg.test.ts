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

  it('monochrome preserves padded none and transparent paints (trimmed, case-insensitive)', () => {
    const out = sanitizeInlineSvg(
      '<svg viewBox="0 0 10 10">' +
      '<path d="M0 0" fill=" none " stroke="transparent"/>' +
      '<rect width="1" height="1" fill="transparent"/>' +
      '<circle r="1" fill="#ff0000" stroke="TRANSPARENT"/>' +
      '</svg>',
      { monochrome: true },
    )
    expect(out).toContain('<path d="M0 0" fill=" none " stroke="transparent"/>')
    expect(out).toContain('<rect width="1" height="1" fill="transparent"/>')
    expect(out).toContain('<circle r="1" fill="currentColor" stroke="TRANSPARENT"/>')
    expect(out).toContain('color="currentColor"')
    expect(out).not.toContain('#ff0000')
  })

  it('preserves safe paint, length, geometry, transform, text and ARIA values', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10pt" height="100%" role="img" aria-label="Example mark" aria-hidden="false">' +
      '<title>Example mark</title>' +
      '<g transform="translate(1 2) rotate(45 1 2) scale(1.5)" fill="rebeccapurple" stroke="rgb(10, 20, 30)" stroke-width="2px" stroke-dasharray="1 2">' +
      '<path d="M0 0 C1 2 3 4 5 6 A1 1 0 0 1 2 2 Z" fill="#112233" fill-rule="evenodd" stroke-linecap="round" stroke-linejoin="bevel"/>' +
      '<text x="1" y="2" text-anchor="middle" dominant-baseline="middle" font-family="Example Sans" font-size="12pt" font-weight="bold" font-style="italic" letter-spacing="0.5pt" opacity="0.8">Example &amp; mark</text>' +
      '<rect width="2" height="2" fill="transparent" stroke="none" opacity="50%"/>' +
      '</g></svg>'
    const out = sanitizeInlineSvg(svg)
    expect(out).toContain('fill="rebeccapurple"')
    expect(out).toContain('stroke="rgb(10, 20, 30)"')
    expect(out).toContain('d="M0 0 C1 2 3 4 5 6 A1 1 0 0 1 2 2 Z"')
    expect(out).toContain('transform="translate(1 2) rotate(45 1 2) scale(1.5)"')
    expect(out).toContain('font-family="Example Sans"')
    expect(out).toContain('opacity="50%"')
    expect(out).toContain('fill="transparent"')
  })
})

describe('sanitizeInlineSvg — ids, ARIA, nested svg and value allowlists', () => {
  it('rejects the review id/NCName/collision cases with E_SVG', () => {
    const cases = [
      '<svg id="document"><title id="figure-0-title">Acme</title><path id="a b" d="M0 0"/></svg>',
      '<svg id="document"><title>Acme</title></svg>',
      '<svg aria-labelledby="figure-0-title"><title id="figure-0-title">Acme</title></svg>',
      '<svg aria-labelledby="a b"><title id="a b">Acme</title></svg>',
      '<svg aria-labelledby="document"><title id="document">Acme</title></svg>',
      '<svg aria-labelledby="dup"><title id="dup">A</title><desc id="dup">B</desc></svg>',
      '<svg aria-labelledby="missing"><path d="M0 0"/></svg>',
      '<svg><title id="orphan">Acme</title><path d="M0 0"/></svg>',
      '<svg><path id="a b" d="M0 0"/></svg>',
    ]
    for (const svg of cases) expect(svgError(svg).code).toBe('E_SVG')
  })

  it('preserves title/desc ids referenced by same-SVG aria-labelledby/aria-describedby', () => {
    const out = sanitizeInlineSvg(
      '<svg viewBox="0 0 10 10" aria-labelledby="mark-title" aria-describedby="mark-desc">' +
      '<title id="mark-title">Title</title><desc id="mark-desc">Description</desc>' +
      '<path d="M0 0"/></svg>',
    )
    expect(out).toContain('aria-labelledby="mark-title"')
    expect(out).toContain('aria-describedby="mark-desc"')
    expect(out).toContain('<title id="mark-title">Title</title>')
    expect(out).toContain('<desc id="mark-desc">Description</desc>')
  })

  it('rejects nested <svg> at any depth with E_SVG', () => {
    for (const svg of [
      '<svg><svg/></svg>',
      '<svg><g><svg><path d="M0 0"/></svg></g></svg>',
      '<svg><g><g><svg/></g></g></svg>',
    ]) {
      expect(svgError(svg).code).toBe('E_SVG')
    }
  })

  it('rejects attribute values outside the strict allowlists with E_SVG', () => {
    const attacks = [
      '<svg><path d="M0 0" fill="java\tscript:void(0)"/></svg>',
      '<svg><path d="M0 0" fill="var(--host-token)"/></svg>',
      '<svg><path d="M0 0" fill="image-set(x 1x)"/></svg>',
      '<svg width="100vw"><path d="M0 0"/></svg>',
      '<svg height="calc(10px + 1vh)"><path d="M0 0"/></svg>',
      '<svg viewBox="0 0 10"><path d="M0 0"/></svg>',
      '<svg viewBox="0 0 10 0"><path d="M0 0"/></svg>',
      '<svg><path d="M0 0 L"/></svg>',
      '<svg><path d="M0 0 A1 1 0 2 0 2 2"/></svg>',
      '<svg><path d="M0 0" fill-rule="even-odd"/></svg>',
      '<svg><path d="M0 0" stroke-linecap="butt-url"/></svg>',
      '<svg><path d="M0 0" stroke-dasharray="1vw 2"/></svg>',
      '<svg><polyline points="1,2 3"/></svg>',
      '<svg><g transform="translate(1 2"><path d="M0 0"/></g></svg>',
      '<svg><g transform="rotate(1 2)"><path d="M0 0"/></g></svg>',
      '<svg role="button"><path d="M0 0"/></svg>',
      '<svg><text font-family="url(x)">A</text></svg>',
      '<svg><text font-weight="bold;color:red">A</text></svg>',
      '<svg><rect width="10" height="10" rx="-2"/></svg>',
    ]
    for (const svg of attacks) expect(svgError(svg).code).toBe('E_SVG')
  })

  it('restricts aria-* attributes to the allowlist and validates references', () => {
    const denied = [
      'aria-owns', 'aria-controls', 'aria-flowto', 'aria-activedescendant',
      'aria-haspopup', 'aria-expanded', 'aria-live', 'aria-describedby-extra',
    ]
    for (const attribute of denied) {
      expect(svgError(`<svg ${attribute}="x"><path d="M0 0"/></svg>`).code).toBe('E_SVG')
    }
    expect(svgError('<svg aria-labelledby="missing"><path d="M0 0"/></svg>').code).toBe('E_SVG')
    expect(svgError('<svg aria-describedby="missing"><path d="M0 0"/></svg>').code).toBe('E_SVG')
    expect(svgError('<svg aria-hidden="maybe"><path d="M0 0"/></svg>').code).toBe('E_SVG')
    expect(svgError('<svg aria-roledescription=""><path d="M0 0"/></svg>').code).toBe('E_SVG')
  })
})

describe('sanitizeInlineSvg — options validation and presentational roots', () => {
  it('rejects null/non-plain options and invalid alt with DocumentError E_SVG, never TypeError', () => {
    const invalidOptions: unknown[] = [null, 'bad', [], 42, true, { alt: { length: 1 } }, { alt: 1 }, { monochrome: 'yes' }]
    for (const options of invalidOptions) {
      const error = svgError('<svg><path d="M0 0"/></svg>', options as Parameters<typeof sanitizeInlineSvg>[1])
      expect(error).toBeInstanceOf(DocumentError)
      expect(error.code).toBe('E_SVG')
    }
    let caught: unknown
    try {
      sanitizeInlineSvg('<svg/>', null as unknown as Parameters<typeof sanitizeInlineSvg>[1])
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(DocumentError)
    expect((caught as DocumentError).code).toBe('E_SVG')
    expect((caught as DocumentError).message).not.toContain('\u0000')
  })

  it('rejects alt containing an illegal XML character (NUL) with E_SVG', () => {
    const error = svgError('<svg><path d="M0 0"/></svg>', { alt: 'A\u0000B' })
    expect(error.code).toBe('E_SVG')
    expect(error.details?.codePoint).toBe(0)
  })

  it('does not inject aria-label/role via alt when the root is hidden or presentational', () => {
    const hidden = sanitizeInlineSvg('<svg aria-hidden="true" viewBox="0 0 10 10"><path d="M0 0"/></svg>', { alt: 'Decorative logo' })
    expect(hidden).toContain('aria-hidden="true"')
    expect(hidden).not.toContain('aria-label')
    expect(hidden).not.toContain('role=')

    for (const role of ['presentation', 'none']) {
      const out = sanitizeInlineSvg(`<svg role="${role}" viewBox="0 0 10 10"><path d="M0 0"/></svg>`, { alt: 'Decorative logo' })
      expect(out).toContain(`role="${role}"`)
      expect(out).not.toContain('aria-label')
      expect(out).not.toContain('role="img"')
    }
  })
})

describe('sanitizeInlineSvg — entity lookup is prototype-safe', () => {
  const prototypeNames = [
    'constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty',
    'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString',
    '__defineGetter__', '__defineSetter__',
  ]
  for (const name of prototypeNames) {
    it(`rejects &${name}; in text and attribute values`, () => {
      expect(svgError(`<svg><text>&${name};</text></svg>`).code).toBe('E_SVG')
      expect(svgError(`<svg aria-label="&${name};"><path d="M0 0"/></svg>`).code).toBe('E_SVG')
      expect(svgError(`<svg><title>&${name};</title></svg>`).code).toBe('E_SVG')
    })
  }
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

  it('rejects oversized input before trimming and counts UTF-8 bytes once', () => {
    const hugeWhitespace = ' '.repeat(SVG_LIMITS.maxBytes + 1)
    const whitespaceError = svgError(hugeWhitespace)
    expect(whitespaceError.details?.maxBytes).toBe(SVG_LIMITS.maxBytes)
    expect(whitespaceError.details?.length).toBe(SVG_LIMITS.maxBytes + 1)

    const multibyte = 'é'.repeat(SVG_LIMITS.maxBytes / 2 + 1)
    const byteError = svgError(multibyte)
    expect(byteError.details?.maxBytes).toBe(SVG_LIMITS.maxBytes)
    expect(Number(byteError.details?.bytes)).toBeGreaterThan(SVG_LIMITS.maxBytes)
  })

  it('enforces byte, element-count and nesting-depth bounds', () => {
    const oversized = `<svg>${' '.repeat(SVG_LIMITS.maxBytes)}</svg>`
    expect(svgError(oversized).details?.maxBytes).toBe(SVG_LIMITS.maxBytes)

    const tooMany = `<svg>${'<path/>'.repeat(SVG_LIMITS.maxElements)}</svg>`
    expect(svgError(tooMany).details?.maxElements).toBe(SVG_LIMITS.maxElements)

    const deep = `<svg>${'<g>'.repeat(SVG_LIMITS.maxDepth)}<path/>${'</g>'.repeat(SVG_LIMITS.maxDepth)}</svg>`
    expect(svgError(deep).details?.maxDepth).toBe(SVG_LIMITS.maxDepth)
  })
})
