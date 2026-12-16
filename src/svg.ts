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
   * are preserved. No label or role is injected when the root is already
   * `aria-hidden="true"` or presentational (`role="presentation"`/`"none"`).
   */
  alt?: string
  /**
   * Monochrome print variant: sets `color="currentColor"` on the root and
   * rewrites explicit `fill`, `stroke` and `color` paints (except `none` and
   * `transparent`) to `currentColor`.
   */
  monochrome?: boolean
}

/** Internal result of parsing and sanitising one SVG. */
export interface SanitizedInlineSvg {
  /** Deterministically re-serialised markup. */
  svg: string
  /** True when the parsed AST contains a shape primitive or non-whitespace text. */
  renderable: boolean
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

const ALLOWED_ARIA_ATTRIBUTES = new Set([
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'aria-hidden',
  'aria-roledescription',
])

const PAINT_ATTRIBUTES = new Set(['fill', 'stroke', 'color'])

const NON_NEGATIVE_LENGTH_ATTRIBUTES = new Set([
  'width', 'height', 'r', 'rx', 'ry', 'stroke-width', 'font-size',
])

const SIGNED_LENGTH_ATTRIBUTES = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'stroke-dashoffset',
])

const OPACITY_ATTRIBUTES = new Set(['opacity', 'fill-opacity', 'stroke-opacity'])

const KEYWORD_ATTRIBUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['fill-rule', new Set(['nonzero', 'evenodd'])],
  ['clip-rule', new Set(['nonzero', 'evenodd'])],
  ['stroke-linecap', new Set(['butt', 'round', 'square'])],
  ['stroke-linejoin', new Set(['miter', 'round', 'bevel'])],
  ['text-anchor', new Set(['start', 'middle', 'end'])],
  ['dominant-baseline', new Set([
    'auto', 'alphabetic', 'ideographic', 'middle', 'central', 'mathematical',
    'hanging', 'text-before-edge', 'text-after-edge', 'text-top', 'text-bottom',
  ])],
  ['font-style', new Set(['normal', 'italic', 'oblique'])],
  ['shape-rendering', new Set(['auto', 'optimizeSpeed', 'crispEdges', 'geometricPrecision'])],
  ['role', new Set(['img', 'presentation', 'none', 'graphics-document', 'graphics-object', 'graphics-symbol', 'group'])],
])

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

const NCNAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/
const RESERVED_FIGURE_ID_RE = /^figure-.*-(?:title|desc)$/

const DOM_CLOBBERING_IDS = new Set([
  'document', 'window', 'globalthis', 'location', 'top', 'self', 'parent',
  'frames', 'name', 'length', 'closed', 'close', 'open', 'focus', 'blur',
  'print', 'stop', 'alert', 'confirm', 'prompt', 'cookie', 'body', 'head',
  'forms', 'images', 'links', 'scripts', 'anchors', 'applets', 'embeds',
  'plugins', 'styles', 'elements', 'children', 'write', 'writeln', 'style',
  'action', 'method', 'submit', 'reset', 'encoding', 'enctype', 'target',
  'constructor', '__proto__', 'prototype', 'tostring', 'valueof',
  'hasownproperty', 'isprototypeof', 'propertyisenumerable', 'tolocalestring',
  '__definegetter__', '__definesetter__', '__lookupgetter__', '__lookupsetter__',
])

const SAFE_NAMED_COLORS = new Set([
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige',
  'bisque', 'black', 'blanchedalmond', 'blue', 'blueviolet', 'brown',
  'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral',
  'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan',
  'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki',
  'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred',
  'darksalmon', 'darkseagreen', 'darkslateblue', 'darkslategray',
  'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue',
  'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite',
  'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod',
  'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred',
  'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen',
  'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan',
  'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink',
  'lightsalmon', 'lightseagreen', 'lightskyblue', 'lightslategray',
  'lightslategrey', 'lightsteelblue', 'lightyellow', 'lime', 'limegreen',
  'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue',
  'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue',
  'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue',
  'mintcream', 'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace',
  'olive', 'olivedrab', 'orange', 'orangered', 'orchid', 'palegoldenrod',
  'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff',
  'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple', 'red',
  'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen',
  'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray',
  'slategrey', 'snow', 'springgreen', 'steelblue', 'tan', 'teal', 'thistle',
  'tomato', 'turquoise', 'violet', 'wheat', 'white', 'whitesmoke', 'yellow',
  'yellowgreen',
])

interface ElementNode {
  name: string
  attrs: Array<[string, string]>
  children: Array<ElementNode | string>
}

interface IdReference {
  attribute: string
  tokens: string[]
}

interface NumberToken {
  text: string
  value: number
}

const NUMBER_TOKEN_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/
const LENGTH_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|pt|pc|mm|cm|in|em|ex|rem|%)?$/i
const NON_NEGATIVE_LENGTH_RE = /^(?:\d+(?:\.\d*)?|\.\d+)(?:px|pt|pc|mm|cm|in|em|ex|rem|%)?$/i
const UNITLESS_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
const PATH_COMMANDS = new Set('MmZzLlHhVvCcSsQqTtAa')
const PATH_ARITY: ReadonlyMap<string, number> = new Map([
  ['M', 2], ['L', 2], ['T', 2], ['H', 1], ['V', 1], ['C', 6],
  ['S', 4], ['Q', 4], ['A', 7],
])
const TRANSFORM_ARITY: ReadonlyMap<string, readonly number[]> = new Map([
  ['matrix', [6]],
  ['translate', [1, 2]],
  ['scale', [1, 2]],
  ['rotate', [1, 3]],
  ['skewX', [1]],
  ['skewY', [1]],
])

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
  if (svg.length > SVG_LIMITS.maxBytes) {
    failSvg(
      `inline SVG exceeds ${SVG_LIMITS.maxBytes} bytes`,
      'simplify the vector logo or raise it to an inline path under the documented limit.',
      { length: svg.length, maxBytes: SVG_LIMITS.maxBytes },
    )
  }
  const bytes = utf8ByteLength(svg)
  if (bytes > SVG_LIMITS.maxBytes) {
    failSvg(
      `inline SVG exceeds ${SVG_LIMITS.maxBytes} bytes`,
      'simplify the vector logo or raise it to an inline path under the documented limit.',
      { bytes, maxBytes: SVG_LIMITS.maxBytes },
    )
  }
  if (svg.trim().length === 0) {
    failSvg('inline SVG is empty', 'supply an inline <svg>...</svg> logo or let the image fall back to a wordmark.')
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

const NAMED_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
])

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
    const named = NAMED_ENTITIES.get(body)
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

function isWsp(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r'
}

function parseNumberTokens(raw: string): NumberToken[] | undefined {
  let index = 0
  const out: NumberToken[] = []
  const skipWhitespace = (): void => {
    while (index < raw.length && isWsp(raw[index])) index += 1
  }
  skipWhitespace()
  if (index >= raw.length) return undefined
  for (;;) {
    const match = NUMBER_TOKEN_RE.exec(raw.slice(index))
    if (!match) return undefined
    const text = match[0] as string
    const value = Number(text)
    if (!Number.isFinite(value)) return undefined
    out.push({ text, value })
    index += text.length
    const beforeWhitespace = index
    skipWhitespace()
    if (index >= raw.length) break
    if (raw[index] === ',') {
      index += 1
      skipWhitespace()
      if (index >= raw.length) return undefined
      continue
    }
    if (index === beforeWhitespace) return undefined
  }
  return out
}

function isLengthValue(value: string, allowNegative: boolean): boolean {
  const trimmed = value.trim()
  return (allowNegative ? LENGTH_RE : NON_NEGATIVE_LENGTH_RE).test(trimmed)
}

function isLengthList(value: string, allowNegative: boolean): boolean {
  const tokens = parseNumberTokens(value)
  if (!tokens || tokens.length === 0) return false
  return tokens.every((token) => isLengthValue(token.text, allowNegative))
}

function isOpacityValue(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  if (trimmed.endsWith('%')) {
    const number = trimmed.slice(0, -1)
    if (!UNITLESS_NUMBER_RE.test(number)) return false
    const parsed = Number(number)
    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100
  }
  if (!UNITLESS_NUMBER_RE.test(trimmed)) return false
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
}

function isSafePaint(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length === 0) return false
  if (/^(?:none|transparent|currentcolor)$/i.test(trimmed)) return true
  if (SAFE_NAMED_COLORS.has(trimmed.toLowerCase())) return true
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) return true
  if (/^(?:rgb|rgba|hsl|hsla)\([^()]*\)$/i.test(trimmed)) {
    const inner = trimmed.slice(trimmed.indexOf('(') + 1, -1)
    return /^[\s0-9.,/%+\-]*$/.test(inner)
  }
  return false
}

function isStrictNumber(value: string): boolean {
  return UNITLESS_NUMBER_RE.test(value.trim())
}

function isViewBox(value: string): boolean {
  const tokens = parseNumberTokens(value)
  if (!tokens || tokens.length !== 4) return false
  return (tokens[2] as NumberToken).value > 0 && (tokens[3] as NumberToken).value > 0
}

function isPreserveAspectRatio(value: string): boolean {
  return /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(value.trim())
}

function isFontFamily(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= 256 && /^[A-Za-z0-9'"][A-Za-z0-9 _.,'"-]*$/.test(trimmed)
}

function isFontWeight(value: string): boolean {
  const trimmed = value.trim()
  if (['normal', 'bold', 'bolder', 'lighter'].includes(trimmed)) return true
  if (!/^[1-9]\d{0,2}$/.test(trimmed)) return false
  const numeric = Number(trimmed)
  return numeric >= 1 && numeric <= 1000
}

function isPathData(value: string): boolean {
  const data = value.trim()
  if (data.length === 0) return false
  const tokens: Array<{ kind: 'cmd'; value: string } | { kind: 'num'; value: number }> = []
  let index = 0
  let previousWasNumber = false
  while (index < data.length) {
    const char = data[index] as string
    if (isWsp(char)) {
      index += 1
      continue
    }
    if (char === ',') {
      if (!previousWasNumber) return false
      index += 1
      while (index < data.length && isWsp(data[index])) index += 1
      if (index >= data.length) return false
      if (!/[0-9+.\-]/.test(data[index] as string)) return false
      previousWasNumber = false
      continue
    }
    if (/[A-Za-z]/.test(char)) {
      if (!PATH_COMMANDS.has(char)) return false
      tokens.push({ kind: 'cmd', value: char })
      index += 1
      previousWasNumber = false
      continue
    }
    const match = NUMBER_TOKEN_RE.exec(data.slice(index))
    if (!match) return false
    const value = Number(match[0])
    if (!Number.isFinite(value)) return false
    tokens.push({ kind: 'num', value })
    index += match[0].length
    previousWasNumber = true
  }
  if (tokens.length === 0) return false

  let position = 0
  let command: string | undefined
  let seenMove = false
  while (position < tokens.length) {
    const token = tokens[position] as { kind: 'cmd'; value: string } | { kind: 'num'; value: number }
    if (token.kind === 'cmd') {
      command = token.value
      position += 1
    } else if (command === undefined) {
      return false
    }
    if (command === undefined) return false
    if (command === 'Z' || command === 'z') {
      if (!seenMove) return false
      if (position < tokens.length && (tokens[position] as { kind: string }).kind === 'num') return false
      command = undefined
      continue
    }
    const arity = PATH_ARITY.get(command.toUpperCase())
    if (arity === undefined) return false
    const start = position
    while (position < tokens.length && (tokens[position] as { kind: string }).kind === 'num') position += 1
    const count = position - start
    if (count === 0 || count % arity !== 0) return false
    if (!seenMove) {
      if (command !== 'M' && command !== 'm') return false
      seenMove = true
    }
    if (command === 'A' || command === 'a') {
      for (let base = start; base < position; base += 7) {
        const largeArc = tokens[base + 3] as { kind: 'num'; value: number }
        const sweep = tokens[base + 4] as { kind: 'num'; value: number }
        if ((largeArc.value !== 0 && largeArc.value !== 1) || (sweep.value !== 0 && sweep.value !== 1)) return false
      }
    }
    command = undefined
  }
  return seenMove
}

function isPoints(value: string): boolean {
  const tokens = parseNumberTokens(value)
  return tokens !== undefined && tokens.length >= 2 && tokens.length % 2 === 0
}

function isTransformList(value: string): boolean {
  const data = value.trim()
  if (data.length === 0) return false
  let index = 0
  let count = 0
  while (index < data.length) {
    while (index < data.length && isWsp(data[index])) index += 1
    if (index >= data.length) break
    if (data[index] === ',') {
      if (count === 0) return false
      index += 1
      while (index < data.length && isWsp(data[index])) index += 1
      if (index >= data.length) return false
    }
    const nameMatch = /^[A-Za-z]+/.exec(data.slice(index))
    if (!nameMatch) return false
    const name = nameMatch[0] as string
    index += name.length
    while (index < data.length && isWsp(data[index])) index += 1
    if (data[index] !== '(') return false
    const close = data.indexOf(')', index + 1)
    if (close < 0) return false
    const argsText = data.slice(index + 1, close)
    if (argsText.includes('(') || argsText.includes(')')) return false
    const args = parseNumberTokens(argsText)
    const allowedArities = TRANSFORM_ARITY.get(name)
    if (!args || !allowedArities || !allowedArities.includes(args.length)) return false
    index = close + 1
    count += 1
    if (index < data.length && !isWsp(data[index]) && data[index] !== ',') return false
  }
  return count > 0
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

function validateOptions(options: unknown): SanitizeInlineSvgOptions {
  if (options === undefined) return {}
  if (!isPlainObject(options)) {
    failSvg('inline SVG options must be a plain object or undefined', 'pass { alt?: string, monochrome?: boolean }.')
  }
  const alt = options.alt
  if (alt !== undefined) {
    if (typeof alt !== 'string') {
      failSvg('inline SVG alt option must be a string', 'supply plain text for the accessible name.', { type: typeof alt })
    }
    for (const char of alt) {
      const cp = char.codePointAt(0) as number
      if (!isXmlChar(cp)) {
        failSvg('inline SVG alt option contains an illegal control or XML character', 'remove control characters from the accessible label.', {
          codePoint: cp,
        })
      }
    }
  }
  const monochrome = options.monochrome
  if (monochrome !== undefined && typeof monochrome !== 'boolean') {
    failSvg('inline SVG monochrome option must be a boolean', 'set monochrome: true or false.', { type: typeof monochrome })
  }
  return {
    ...(alt !== undefined ? { alt } : {}),
    ...(monochrome !== undefined ? { monochrome } : {}),
  }
}

class Parser {
  private index = 0
  private elementCount = 0
  private readonly input: string
  private readonly ids = new Set<string>()
  private readonly idRefs: IdReference[] = []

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
      if (isWsp(char)) this.index += 1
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

  private validateId(elementName: string, value: string): void {
    if (elementName !== 'title' && elementName !== 'desc') {
      failSvg(
        `inline SVG id attribute is not allowed on <${elementName}>`,
        'ids are allowed only on <title>/<desc> referenced by same-SVG aria-labelledby/aria-describedby.',
        { element: elementName, attribute: 'id' },
      )
    }
    if (!NCNAME_RE.test(value)) {
      failSvg(`inline SVG id "${value}" is not a valid XML NCName`, 'use an ASCII NCName such as "mark-title" without spaces or colons.', {
        attribute: 'id',
      })
    }
    const lower = value.toLowerCase()
    if (DOM_CLOBBERING_IDS.has(lower)) {
      failSvg(`inline SVG id "${value}" is a DOM-clobbering name`, 'choose a scoped title/desc id that does not collide with document properties.', {
        attribute: 'id',
      })
    }
    if (RESERVED_FIGURE_ID_RE.test(lower)) {
      failSvg(`inline SVG id "${value}" collides with a generated figure id`, 'choose a title/desc id outside figure-*-title/figure-*-desc.', {
        attribute: 'id',
      })
    }
    if (this.ids.has(value)) {
      failSvg(`inline SVG repeats id "${value}"`, 'every id must be unique within the SVG.', { attribute: 'id', id: value })
    }
    this.ids.add(value)
  }

  private validateAria(name: string, value: string): void {
    const trimmed = value.trim()
    if (name === 'aria-label' || name === 'aria-roledescription') {
      if (trimmed.length === 0) {
        failSvg(`inline SVG ${name} cannot be empty`, 'supply plain accessible text for the ARIA attribute.', { attribute: name })
      }
      return
    }
    if (name === 'aria-hidden') {
      if (value !== 'true' && value !== 'false') {
        failSvg('inline SVG aria-hidden must be "true" or "false"', 'set aria-hidden to true or false.', { attribute: name })
      }
      return
    }
    if (trimmed.length === 0) {
      failSvg(`inline SVG ${name} must reference at least one id`, 'name a <title>/<desc> id defined in the same SVG.', { attribute: name })
    }
    const tokens = trimmed.split(/\s+/)
    for (const token of tokens) {
      if (!NCNAME_RE.test(token)) {
        failSvg(`inline SVG ${name} has an invalid id reference`, 'references must be ASCII XML NCNames separated by whitespace.', {
          attribute: name,
        })
      }
    }
    this.idRefs.push({ attribute: name, tokens: [...tokens] })
  }

  private invalidValue(name: string, rule: string): never {
    return failSvg(`inline SVG attribute "${name}" has a value outside the allowlist`, `use ${rule}.`, { attribute: name })
  }

  private validateAttribute(elementName: string, name: string, value: string): void {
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
    if (!ALLOWED_ATTRIBUTES.has(name) && !ALLOWED_ARIA_ATTRIBUTES.has(name)) {
      if (name.startsWith('aria-')) {
        failSvg(
          `inline SVG ARIA attribute "${name}" is not allowed`,
          'allowed ARIA attributes: aria-label, aria-labelledby, aria-describedby, aria-hidden, aria-roledescription.',
          { attribute: name },
        )
      }
      failSvg(`inline SVG attribute "${name}" is not allowed`, 'use the allowlisted SVG presentation/geometry/accessibility attributes.', { attribute: name })
    }
    if (name === 'xmlns' && value !== SVG_NAMESPACE) {
      failSvg(`inline SVG xmlns "${value}" is not allowed`, `use the SVG namespace ${SVG_NAMESPACE}.`, { attribute: name, value })
    }
    if (value.includes('\\')) {
      failSvg(`inline SVG attribute "${name}" contains a backslash escape`, 'use plain values; CSS/URL escapes are not allowed.', { attribute: name })
    }
    const compactValue = value.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase()
    for (const pattern of FORBIDDEN_VALUE_PATTERNS) {
      if (pattern.test(value) || pattern.test(compactValue)) {
        failSvg(`inline SVG attribute "${name}" contains a forbidden value`, 'scripts, CSS url()/@import, javascript:/data: URLs and external references are rejected.', {
          attribute: name,
        })
      }
    }

    if (ALLOWED_ARIA_ATTRIBUTES.has(name)) {
      this.validateAria(name, value)
      return
    }
    if (name === 'id') {
      this.validateId(elementName, value)
      return
    }
    if (name === 'xmlns') return
    if (name === 'version') {
      if (!/^1\.[01]$/.test(value.trim())) this.invalidValue(name, 'version 1.0 or 1.1')
      return
    }
    if (name === 'viewBox') {
      if (!isViewBox(value)) this.invalidValue(name, 'exactly four finite numbers with positive width and height')
      return
    }
    if (name === 'preserveAspectRatio') {
      if (!isPreserveAspectRatio(value)) this.invalidValue(name, 'none or xMinYMin/xMidYMid/xMaxYMax with optional meet/slice')
      return
    }
    if (name === 'd') {
      if (!isPathData(value)) this.invalidValue(name, 'a valid SVG path command/coordinate list')
      return
    }
    if (name === 'points') {
      if (!isPoints(value)) this.invalidValue(name, 'an even list of at least two finite coordinates')
      return
    }
    if (name === 'transform') {
      if (!isTransformList(value)) this.invalidValue(name, 'a valid allowlisted SVG transform list (translate/scale/rotate/matrix/skewX/skewY)')
      return
    }
    if (PAINT_ATTRIBUTES.has(name)) {
      if (!isSafePaint(value)) this.invalidValue(name, 'a safe paint keyword, hex color, rgb()/hsl() color or named color')
      return
    }
    if (NON_NEGATIVE_LENGTH_ATTRIBUTES.has(name)) {
      if (!isLengthValue(value, false)) this.invalidValue(name, 'a non-negative length in px/pt/pc/mm/cm/in/em/ex/rem/% (not vw/vh/calc)')
      return
    }
    if (SIGNED_LENGTH_ATTRIBUTES.has(name)) {
      if (!isLengthValue(value, true)) this.invalidValue(name, 'a length in px/pt/pc/mm/cm/in/em/ex/rem/% (not vw/vh/calc)')
      return
    }
    if (name === 'dx' || name === 'dy') {
      if (!isLengthList(value, true)) this.invalidValue(name, 'one or more lengths in px/pt/pc/mm/cm/in/em/ex/rem/% (not vw/vh/calc)')
      return
    }
    if (OPACITY_ATTRIBUTES.has(name)) {
      if (!isOpacityValue(value)) this.invalidValue(name, 'a number between 0 and 1 or a percentage between 0 and 100')
      return
    }
    if (name === 'stroke-dasharray') {
      if (value.trim().toLowerCase() !== 'none' && !isLengthList(value, false)) {
        this.invalidValue(name, 'none or a list of non-negative lengths')
      }
      return
    }
    if (name === 'stroke-miterlimit') {
      if (!isStrictNumber(value) || Number(value.trim()) < 1) this.invalidValue(name, 'a finite number >= 1')
      return
    }
    if (name === 'letter-spacing') {
      if (value.trim().toLowerCase() !== 'normal' && !isLengthValue(value, true)) {
        this.invalidValue(name, 'normal or a length in px/pt/pc/mm/cm/in/em/ex/rem/%')
      }
      return
    }
    if (name === 'font-family') {
      if (!isFontFamily(value)) this.invalidValue(name, 'a plain font-family name list')
      return
    }
    if (name === 'font-weight') {
      if (!isFontWeight(value)) this.invalidValue(name, 'normal, bold, bolder, lighter or a weight from 1 to 1000')
      return
    }
    const keywords = KEYWORD_ATTRIBUTES.get(name)
    if (keywords !== undefined) {
      if (!keywords.has(value.trim())) this.invalidValue(name, `one of: ${[...keywords].join(', ')}`)
      return
    }
    this.invalidValue(name, 'an allowlisted value')
  }

  private validateReferences(): void {
    const referenced = new Set<string>()
    for (const reference of this.idRefs) {
      for (const token of reference.tokens) {
        if (!this.ids.has(token)) {
          failSvg(
            `inline SVG ${reference.attribute} references missing id "${token}"`,
            'reference a <title> or <desc> id defined in the same SVG.',
            { attribute: reference.attribute, id: token },
          )
        }
        referenced.add(token)
      }
    }
    for (const id of this.ids) {
      if (!referenced.has(id)) {
        failSvg(
          `inline SVG id "${id}" is not referenced`,
          'only ids on <title>/<desc> referenced by same-SVG aria-labelledby/aria-describedby are accepted.',
          { attribute: 'id', id },
        )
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
    if (name === 'svg' && depth > 1) {
      failSvg('inline SVG cannot contain a nested <svg> element', 'flatten or merge nested SVG content into the single root <svg>.', {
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
      this.validateAttribute(name, attrName, value)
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
    this.validateReferences()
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
    const hidden = getAttr(root, 'aria-hidden') === 'true'
    const role = getAttr(root, 'role')
    const presentational = role === 'presentation' || role === 'none'
    if (!hidden && !presentational) {
      const hasName = getAttr(root, 'aria-label') !== undefined || getAttr(root, 'aria-labelledby') !== undefined
      if (!hasName) setAttr(root, 'aria-label', options.alt)
      if (role === undefined) setAttr(root, 'role', 'img')
    }
  }
  if (options.monochrome === true) {
    const visit = (node: ElementNode): void => {
      for (const pair of node.attrs) {
        if (PAINT_ATTRIBUTES.has(pair[0])) {
          const normalized = pair[1].trim().toLowerCase()
          if (normalized !== 'none' && normalized !== 'transparent') pair[1] = 'currentColor'
        }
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

function hasRenderableContent(node: ElementNode): boolean {
  if (LEAF_ELEMENTS.has(node.name)) return true
  if (node.name === 'text') {
    return node.children.some((child) => typeof child === 'string' && child.trim().length > 0)
  }
  for (const child of node.children) {
    if (typeof child !== 'string' && hasRenderableContent(child)) return true
  }
  return false
}

function serialize(node: ElementNode): string {
  const attrs = node.attrs.map(([name, value]) => ` ${name}="${escapeXml(value)}"`).join('')
  if (node.children.length === 0) return `<${node.name}${attrs}/>`
  const body = node.children.map((child) => typeof child === 'string' ? escapeXml(child) : serialize(child)).join('')
  return `<${node.name}${attrs}>${body}</${node.name}>`
}

/**
 * Internal parser entry point that also reports whether the parsed AST has
 * renderable content (a shape primitive or non-whitespace `<text>`). The
 * renderer uses this for wordmark fallback instead of regex-matching markup.
 */
export function sanitizeInlineSvgDetailed(svg: string, options: unknown = {}): SanitizedInlineSvg {
  if (typeof svg !== 'string') {
    failSvg('inline SVG must be a string', 'pass the SVG markup as a string.')
  }
  const validatedOptions = validateOptions(options)
  assertCleanInput(svg)
  const root = new Parser(svg).parse()
  applyOptions(root, validatedOptions)
  const renderable = hasRenderableContent(root)
  return { svg: serialize(root), renderable }
}

/**
 * Validate, sanitise and deterministically re-serialise one inline SVG.
 *
 * Allowlist only: `svg`, `g`, `path`, `rect`, `circle`, `ellipse`, `line`,
 * `polyline`, `polygon`, `text`, `title`, `desc`, and allowlisted geometry,
 * paint, transform and accessibility attributes. Anything else — scripts,
 * event handlers, `foreignObject`/`iframe`/`object`/`embed`/nested `<svg>`,
 * `<style>` or CSS `url()`/`@import`/`var()`/`image-set()`, `javascript:`/
 * `data:` URLs, `href`/`xlink:href`/`<use>`, DOCTYPE/ENTITY, malformed XML,
 * illegal control characters, invalid IDs/ARIA or input over
 * {@link SVG_LIMITS} — throws `DocumentError` with code `E_SVG`.
 */
export function sanitizeInlineSvg(svg: string, options: SanitizeInlineSvgOptions = {}): string {
  return sanitizeInlineSvgDetailed(svg, options).svg
}
