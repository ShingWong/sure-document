// SPDX-License-Identifier: MIT
/**
 * The one audited inline-SVG primitive (`SURE-DOC-005`).
 *
 * `sanitizeInlineSvg` parses a deliberately small, well-formed XML subset,
 * validates every element and attribute against an allowlist, and re-serialises
 * a deterministic `<svg>` string. It never repairs arbitrary markup: anything
 * outside the allowlist, a DTD/entity, malformed XML, illegal control characters
 * or a size/depth/count bound fails closed with `E_SVG`.
 *
 * No DOM, Node built-in, network, clock or regular-expression "strip" path
 * participates. The parser is a single forward scan over the input.
 */
import { fail } from './errors.js'

/** Hard limits enforced before or during parsing. */
export const SVG_LIMITS = {
  /** Maximum UTF-8 byte length of the input SVG (`32 KiB`). */
  maxBytes: 32 * 1024,
  /** Maximum elements including the root `<svg>` (`512`). */
  maxElements: 512,
  /** Maximum element nesting depth including the root (`32`). */
  maxDepth: 32,
} as const

/** Options for {@link sanitizeInlineSvg}. */
export interface SanitizeInlineSvgOptions {
  /**
   * Accessible label. When non-empty and the `<svg>` root has no
   * `aria-label`/`aria-labelledby`, emitted as `aria-label`; `role="img"` is
   * added when the root has no role. Authored `title`/`desc`/`role`/`aria-*`
   * are preserved.
   */
  alt?: string
  /**
   * Monochrome print variant: sets `color="currentColor"` on the root and
   * rewrites explicit `fill`, `stroke` and `color` paints (except `none`) to
   * `currentColor`.
   */
  monochrome?: boolean
}

const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'title',
  'desc',
])

const TEXT_CONTAINERS = new Set(['text', 'title', 'desc'])
const LEAF_ELEMENTS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])

const ALLOWED_ATTRIBUTES = new Set([
  'xmlns',
  'version',
  'id',
  'role',
  'viewBox',
  'preserveAspectRatio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'dx',
  'dy',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'opacity',
  'color',
  'clip-rule',
  'text-anchor',
  'dominant-baseline',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'shape-rendering',
])

const PAINT_ATTRIBUTES = new Set(['fill', 'stroke', 'color'])

const FORBIDDEN_VALUE_PATTERNS: readonly RegExp[] = [
  /javascript:/i,
  /vbscript:/i,
  /data:/i,
  /@import/i,
  /url\s*\(/i,
  /expression\s*\(/i,
  /behavior\s*:/i,
  /-moz-binding/i,
  /\/\*/,
]

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

interface ElementNode {
  name: string
  attrs: Array<[string, string]>
  children: Array<ElementNode | string>
}

function failSvg(message: string, hint: string, details?: Record<string, unknown>): never {
  return fail('E_SVG', message, hint, details)
}

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (const char of value) {
    const cp = char.codePointAt(0) as number
    if (cp <= 0x7f) bytes += 1
    else if (cp <= 0x7ff) bytes += 2
    else if (cp <= 0xffff) bytes += 3
    else bytes += 4
  }
  return bytes
}

function isXmlChar(cp: number): boolean {
  return cp === 0x9 || cp === 0xa || cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
}

function assertCleanInput(svg: string): void {
  if (svg.trim().length === 0) {
    failSvg('inline SVG is empty', 'supply an inline <svg>...</svg> logo or let the image fall back to a wordmark.')
  }
  if (utf8ByteLength(svg) > SVG_LIMITS.maxBytes) {
    failSvg(
      `inline SVG exceeds ${SVG_LIMITS.maxBytes} bytes`,
      'simplify the vector logo or raise it to an inline path under the documented limit.',
      { bytes: utf8ByteLength(svg), maxBytes: SVG_LIMITS.maxBytes },
    )
  }
  for (const char of svg) {
    const cp = char.codePointAt(0) as number
    if (!isXmlChar(cp)) {
      failSvg('inline SVG contains an illegal control or XML character', 'remove control characters and re-save the SVG as UTF-8.', {
        codePoint: cp,
      })
    }
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

function decodeEntities(raw: string): string {
  let out = ''
  let index = 0
  while (index < raw.length) {
    const char = raw[index] as string
    if (char !== '&') {
      out += char
      index += 1
      continue
    }
    const semi = raw.indexOf(';', index + 1)
    if (semi < 0 || semi - index > 16) {
      failSvg('inline SVG contains a malformed entity reference', 'use only &amp; &lt; &gt; &quot; &apos; or numeric character references.')
    }
    const body = raw.slice(index + 1, semi)
    const named = NAMED_ENTITIES[body]
    if (named !== undefined) {
      out += named
    } else if (/^#\d+$/.test(body) || /^#x[0-9a-fA-F]+$/.test(body)) {
      const cp = body.startsWith('#x') ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      if (!Number.isInteger(cp) || !isXmlChar(cp)) {
        failSvg('inline SVG contains an invalid character reference', 'use only valid XML code points.', { entity: body })
      }
      out += String.fromCodePoint(cp)
    } else {
      failSvg(`inline SVG contains an unsupported entity "&${body};"`, 'DTD/entity declarations are not allowed; use plain text or the five XML entities.')
    }
    index = semi + 1
  }
  return out
}

function escapeXml(value: string): string {
  let out = ''
  for (const char of value) {
    switch (char) {
      case '&': out += '&amp;'; break
      case '<': out += '&lt;'; break
      case '>': out += '&gt;'; break
      case '"': out += '&quot;'; break
      case "'": out += '&apos;'; break
      default: out += char
    }
  }
  return out
}

class Parser {
  private index = 0
  private elementCount = 0
  private readonly input: string

  constructor(input: string) {
    this.input = input
  }

  private peek(offset = 0): string | undefined {
    return this.input[this.index + offset]
  }

  private startsWith(token: string): boolean {
    return this.input.startsWith(token, this.index)
  }

  private skipWhitespace(): void {
    while (this.index < this.input.length) {
      const char = this.peek()
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') this.index += 1
      else break
    }
  }

  private skipComment(): void {
    if (!this.startsWith('<!--')) {
      failSvg('inline SVG contains malformed markup', 'supply well-formed XML with one <svg> root.')
    }
    const end = this.input.indexOf('-->', this.index + 4)
    if (end < 0) {
      failSvg('inline SVG contains an unterminated comment', 'close every comment with -->.')
    }
    this.index = end + 3
  }

  private skipMisc(): void {
    for (;;) {
      this.skipWhitespace()
      if (this.startsWith('<!--')) {
        this.skipComment()
        continue
      }
      if (this.startsWith('<!') || this.startsWith('<?')) {
        failSvg('inline SVG contains a declaration, processing instruction or DTD', 'DOCTYPE, ENTITY and processing instructions are not allowed in inline SVG.')
      }
      return
    }
  }

  private readName(): string {
    const start = this.index
    const first = this.peek()
    if (!first || !/[A-Za-z_]/.test(first)) {
      failSvg('inline SVG contains an invalid XML name', 'supply well-formed XML element and attribute names.')
    }
    this.index += 1
    while (this.index < this.input.length) {
      const char = this.peek()
      if (char && /[A-Za-z0-9_.:-]/.test(char)) this.index += 1
      else break
    }
    return this.input.slice(start, this.index)
  }

  private readValue(quote: string): string {
    const start = this.index
    let raw = ''
    while (this.index < this.input.length) {
      const char = this.input[this.index] as string
      if (char === quote) {
        this.index += 1
        return raw
      }
      if (char === '<') {
        failSvg('inline SVG contains an unescaped < in an attribute value', 'escape attribute values as XML.')
      }
      raw += char
      this.index += 1
    }
    this.index = start
    failSvg('inline SVG contains an unterminated attribute value', 'quote every attribute value with " or \'.')
  }

  private validateAttribute(name: string, value: string): void {
    const lower = name.toLowerCase()
    if (lower.startsWith('on')) {
      failSvg(`inline SVG event-handler attribute "${name}" is not allowed`, 'remove event handlers; inline SVG is static vector data.', { attribute: name })
    }
    if (name === 'style') {
      failSvg('inline SVG style attributes are not allowed', 'use allowlisted SVG presentation attributes; CSS and url() are rejected.', { attribute: name })
    }
    if (name === 'href' || name === 'xlink:href') {
      failSvg(`inline SVG reference attribute "${name}" is not allowed`, 'external references and <use> are rejected; embed the vectors inline.', { attribute: name })
    }
    if (name.includes(':')) {
      failSvg(`inline SVG attribute "${name}" is not allowed`, 'only the allowlisted SVG attributes are accepted (no xlink/xml namespaces).', { attribute: name })
    }
    if (!ALLOWED_ATTRIBUTES.has(name) && !/^aria-[a-z][a-z0-9-]*$/.test(name)) {
      failSvg(`inline SVG attribute "${name}" is not allowed`, 'use the allowlisted SVG presentation/geometry/accessibility attributes.', { attribute: name })
    }
    if (name === 'xmlns' && value !== SVG_NAMESPACE) {
      failSvg(`inline SVG xmlns "${value}" is not allowed`, `use the SVG namespace ${SVG_NAMESPACE}.`, { attribute: name, value })
    }
    if (value.includes('\\')) {
      failSvg(`inline SVG attribute "${name}" contains a backslash escape`, 'use plain values; CSS/URL escapes are not allowed.', { attribute: name })
    }
    for (const pattern of FORBIDDEN_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        failSvg(`inline SVG attribute "${name}" contains a forbidden value`, 'scripts, CSS url()/@import, javascript:/data: URLs and external references are rejected.', {
          attribute: name,
        })
      }
    }
  }

  private parseElement(depth: number): ElementNode {
    if (!this.startsWith('<')) {
      failSvg('inline SVG contains malformed markup', 'supply well-formed XML with one <svg> root.')
    }
    this.index += 1
    if (this.peek() === '/' || this.peek() === '!' || this.peek() === '?') {
      failSvg('inline SVG contains malformed markup', 'supply well-formed XML with one <svg> root.')
    }
    const name = this.readName()
    if (!ALLOWED_ELEMENTS.has(name)) {
      failSvg(`inline SVG element <${name}> is not allowed`, 'allowed elements: svg, g, path, rect, circle, ellipse, line, polyline, polygon, text, title, desc.', {
        element: name,
      })
    }
    if (depth > SVG_LIMITS.maxDepth) {
      failSvg(`inline SVG nesting exceeds depth ${SVG_LIMITS.maxDepth}`, 'flatten the vector artwork or use a smaller inline logo.', {
        maxDepth: SVG_LIMITS.maxDepth,
      })
    }
    this.elementCount += 1
    if (this.elementCount > SVG_LIMITS.maxElements) {
      failSvg(`inline SVG exceeds ${SVG_LIMITS.maxElements} elements`, 'simplify the vector logo or raise it to an inline path under the documented limit.', {
        maxElements: SVG_LIMITS.maxElements,
      })
    }

    const attrs: Array<[string, string]> = []
    const seen = new Set<string>()
    let selfClosing = false
    for (;;) {
      this.skipWhitespace()
      if (this.startsWith('/>')) {
        this.index += 2
        selfClosing = true
        break
      }
      if (this.peek() === '>') {
        this.index += 1
        break
      }
      if (this.index >= this.input.length) {
        failSvg('inline SVG contains an unterminated start tag', 'close every tag with > or />.')
      }
      const attrName = this.readName()
      this.skipWhitespace()
      if (this.peek() !== '=') {
        failSvg(`inline SVG attribute "${attrName}" needs a quoted value`, 'write name="value" for every attribute.')
      }
      this.index += 1
      this.skipWhitespace()
      const quote = this.peek()
      if (quote !== '"' && quote !== "'") {
        failSvg(`inline SVG attribute "${attrName}" needs a quoted value`, 'write name="value" for every attribute.')
      }
      this.index += 1
      const rawValue = this.readValue(quote)
      if (seen.has(attrName)) {
        failSvg(`inline SVG repeats attribute "${attrName}"`, 'keep one value per attribute.')
      }
      seen.add(attrName)
      const value = decodeEntities(rawValue)
      this.validateAttribute(attrName, value)
      attrs.push([attrName, value])
    }

    const node: ElementNode = { name, attrs, children: [] }
    if (selfClosing) return node

    for (;;) {
      if (this.index >= this.input.length) {
        failSvg(`inline SVG element <${name}> is not closed`, 'close every element; XML must be well-formed.')
      }
      if (this.startsWith('<!--')) {
        this.skipComment()
        continue
      }
      if (this.startsWith('<!')) {
        failSvg('inline SVG contains a declaration or DTD', 'DOCTYPE, ENTITY and CDATA declarations are not allowed.')
      }
      if (this.startsWith('<?')) {
        failSvg('inline SVG contains a processing instruction', 'processing instructions are not allowed.')
      }
      if (this.startsWith('</')) {
        this.index += 2
        const closing = this.readName()
        this.skipWhitespace()
        if (this.peek() !== '>') {
          failSvg(`inline SVG closing tag </${closing}> is malformed`, 'close every element with >.')
        }
        this.index += 1
        if (closing !== name) {
          failSvg(`inline SVG closing tag </${closing}> does not match <${name}>`, 'XML tags must be properly nested.')
        }
        break
      }
      if (this.peek() === '<') {
        node.children.push(this.parseElement(depth + 1))
        continue
      }
      const textStart = this.index
      const nextTag = this.input.indexOf('<', this.index)
      this.index = nextTag < 0 ? this.input.length : nextTag
      const rawText = this.input.slice(textStart, this.index)
      if (rawText.includes(']]>')) {
        failSvg('inline SVG text contains a forbidden ]]> sequence', 'escape text normally; CDATA sections are not allowed.')
      }
      const text = decodeEntities(rawText)
      if (TEXT_CONTAINERS.has(name)) {
        node.children.push(text)
      } else if (text.trim().length > 0) {
        failSvg(`inline SVG element <${name}> cannot contain text`, 'place text inside <text>, <title> or <desc>.', { element: name })
      }
    }

    if (LEAF_ELEMENTS.has(name) && node.children.length > 0) {
      failSvg(`inline SVG element <${name}> cannot have children`, 'shape primitives are empty elements.')
    }
    if (TEXT_CONTAINERS.has(name) && node.children.some((child) => typeof child !== 'string')) {
      failSvg(`inline SVG element <${name}> cannot contain child elements`, 'use text content directly; nested markup is not allowed.')
    }
    return node
  }

  parse(): ElementNode {
    this.skipMisc()
    if (this.peek() !== '<') {
      failSvg('inline SVG must contain a single <svg> root element', 'supply inline SVG beginning with <svg>.')
    }
    const root = this.parseElement(1)
    this.skipMisc()
    if (this.index !== this.input.length) {
      failSvg('inline SVG contains content after the root element', 'supply exactly one <svg> root element.')
    }
    if (root.name !== 'svg') {
      failSvg(`inline SVG root must be <svg>, got <${root.name}>`, 'wrap the vector artwork in <svg>.', { element: root.name })
    }
    return root
  }
}

function getAttr(node: ElementNode, name: string): string | undefined {
  for (const [key, value] of node.attrs) {
    if (key === name) return value
  }
  return undefined
}

function setAttr(node: ElementNode, name: string, value: string): void {
  for (const pair of node.attrs) {
    if (pair[0] === name) {
      pair[1] = value
      return
    }
  }
  node.attrs.push([name, value])
}

function applyOptions(root: ElementNode, options: SanitizeInlineSvgOptions): void {
  if (options.alt !== undefined && options.alt.length > 0) {
    const hasName = getAttr(root, 'aria-label') !== undefined || getAttr(root, 'aria-labelledby') !== undefined
    if (!hasName) setAttr(root, 'aria-label', options.alt)
    if (getAttr(root, 'role') === undefined) setAttr(root, 'role', 'img')
  }
  if (options.monochrome === true) {
    const visit = (node: ElementNode): void => {
      for (const pair of node.attrs) {
        if (PAINT_ATTRIBUTES.has(pair[0]) && pair[1].toLowerCase() !== 'none') pair[1] = 'currentColor'
      }
      for (const child of node.children) {
        if (typeof child !== 'string') visit(child)
      }
    }
    visit(root)
    setAttr(root, 'color', 'currentColor')
    if (getAttr(root, 'fill') === undefined) setAttr(root, 'fill', 'currentColor')
  }
}

function serialize(node: ElementNode): string {
  const attrs = node.attrs.map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('')
  if (node.children.length === 0) return `<${node.name}${attrs}/>`
  const body = node.children.map((child) => typeof child === 'string' ? escapeXml(child) : serialize(child)).join('')
  return `<${node.name}${attrs}>${body}</${node.name}>`
}

/**
 * Validate, sanitise and deterministically re-serialise one inline SVG.
 *
 * Allowlist only: `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`,
 * `polyline`, `polygon`, `text`, `title`, `desc`, and allowlisted geometry,
 * paint, transform and accessibility attributes. Anything else — scripts,
 * event handlers, `foreignObject`/`iframe`/`object`/`embed`, `<style>` or CSS
 * `url()`/`@import`, `javascript:`/`data:` URLs, `href`/`xlink:href`/`<use>`,
 * DOCTYPE/ENTITY, malformed XML, illegal control characters, or input over
 * {@link SVG_LIMITS} — throws `DocumentError` with code `E_SVG`.
 */
export function sanitizeInlineSvg(svg: string, options: SanitizeInlineSvgOptions = {}): string {
  if (typeof svg !== 'string') {
    failSvg('inline SVG must be a string', 'pass the SVG markup as a string.')
  }
  assertCleanInput(svg)
  const root = new Parser(svg).parse()
  applyOptions(root, options)
  return serialize(root)
}
