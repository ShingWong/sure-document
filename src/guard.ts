// SPDX-License-Identifier: MIT
/**
 * Closed-grammar guard evaluation (design §8, A5).
 *
 * Guards are declarative strings supplied by a layout or catalog: numeric
 * literals, scoped references, arithmetic, comparisons, `and`/`or`/`not`,
 * the aggregates (`sum/sub/mul/div/avg/count`) in colon or function form, and
 * `ifpresent`. They are parsed by a hand-written micro-parser — never `eval`,
 * `new Function` or a third-party parser — and every scope error fails closed
 * with the same codes as the renderer expressions.
 */
import { fail } from './errors.js'

export interface GuardContext {
  params?: Record<string, unknown>
  rows?: Record<string, unknown>[]
  row?: Record<string, unknown>
}

type Aggregate = 'sum' | 'sub' | 'mul' | 'div' | 'avg' | 'count'
type RefScope = 'param' | 'row' | 'totals' | 'record'

type Node =
  | { kind: 'literal'; value: number | string | boolean | null }
  | { kind: 'ref'; scope: RefScope; name: string }
  | { kind: 'range'; field: string }
  | { kind: 'unary'; op: '+' | '-' | 'not'; arg: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'logical'; op: 'and' | 'or'; left: Node; right: Node }
  | { kind: 'aggregate'; form: Aggregate; args: Node[] }
  | { kind: 'ifpresent'; probe: Node; then: Node }

type Token =
  | { type: 'number'; value: number; at: number }
  | { type: 'string'; value: string; at: number }
  | { type: 'ident'; value: string; at: number }
  | { type: 'op'; value: string; at: number }
  | { type: 'eof'; value: ''; at: number }

const AGGREGATES: readonly Aggregate[] = ['sum', 'sub', 'mul', 'div', 'avg', 'count']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function own(map: Record<string, unknown>, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, name)
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch)
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch)
}

function guardError(message: string, hint: string, rule: string, at?: number): never {
  fail('E_EXPR', message, hint, at === undefined ? { rule } : { rule, at })
}

function tokenize(rule: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < rule.length) {
    const ch = rule[i]!
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(rule[i + 1] ?? ''))) {
      const start = i
      while (i < rule.length && /[0-9]/.test(rule[i]!)) i += 1
      if (rule[i] === '.') {
        i += 1
        while (i < rule.length && /[0-9]/.test(rule[i]!)) i += 1
      }
      const raw = rule.slice(start, i)
      const value = Number(raw)
      if (!Number.isFinite(value)) guardError(`invalid number "${raw}" in guard`, 'use a finite numeric literal', rule, start)
      tokens.push({ type: 'number', value, at: start })
      continue
    }
    if (ch === "'" || ch === '"') {
      const quote = ch
      const start = i
      i += 1
      let out = ''
      let closed = false
      while (i < rule.length) {
        const c = rule[i]!
        if (c === '\\') {
          const next = rule[i + 1]
          if (next === undefined) break
          out += next === 'n' ? '\n' : next === 't' ? '\t' : next
          i += 2
          continue
        }
        if (c === quote) {
          i += 1
          closed = true
          break
        }
        out += c
        i += 1
      }
      if (!closed) guardError('unterminated string in guard', 'close string literals with matching quotes', rule, start)
      tokens.push({ type: 'string', value: out, at: start })
      continue
    }
    if (isIdentStart(ch)) {
      const start = i
      while (i < rule.length && isIdentPart(rule[i]!)) i += 1
      tokens.push({ type: 'ident', value: rule.slice(start, i), at: start })
      continue
    }
    const two = rule.slice(i, i + 2)
    if (['==', '!=', '<=', '>=', '->', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two, at: i })
      i += 2
      continue
    }
    if ('+-*/%<>()@.,:'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, at: i })
      i += 1
      continue
    }
    if (ch === '=' || ch === '!') {
      guardError(`unexpected "${ch}" in guard`, 'use == or != for comparison', rule, i)
    }
    if (ch === '&' || ch === '|') {
      guardError(`unexpected "${ch}" in guard`, 'use and / or or && / ||', rule, i)
    }
    guardError(`unexpected character "${ch}" in guard`, 'guards use the closed expression grammar', rule, i)
  }
  tokens.push({ type: 'eof', value: '', at: rule.length })
  return tokens
}

/** Parse one guard into a small AST; no code is ever generated or executed. */
function parseGuardTokens(rule: string): Node {
  const tokens = tokenize(rule)
  let pos = 0
  const peek = (): Token => tokens[pos]!
  const next = (): Token => tokens[pos++]!
  const isOp = (value: string): boolean => {
    const token = peek()
    return token.type === 'op' && token.value === value
  }
  const isWord = (value: string): boolean => {
    const token = peek()
    return token.type === 'ident' && token.value === value
  }
  const expectOp = (value: string, hint: string): void => {
    const token = next()
    if (token.type !== 'op' || token.value !== value) {
      guardError(`expected "${value}" in guard`, hint, rule, token.at)
    }
  }

  const parseExpression = (): Node => parseOr()
  const parseOr = (): Node => {
    let left = parseAnd()
    while (isWord('or') || isOp('||')) {
      next()
      left = { kind: 'logical', op: 'or', left, right: parseAnd() }
    }
    return left
  }
  const parseAnd = (): Node => {
    let left = parseNot()
    while (isWord('and') || isOp('&&')) {
      next()
      left = { kind: 'logical', op: 'and', left, right: parseNot() }
    }
    return left
  }
  const parseNot = (): Node => {
    if (isWord('not')) {
      next()
      return { kind: 'unary', op: 'not', arg: parseNot() }
    }
    return parseComparison()
  }
  const parseComparison = (): Node => {
    const left = parseAdditive()
    const token = peek()
    if (token.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(token.value)) {
      next()
      return { kind: 'binary', op: token.value, left, right: parseAdditive() }
    }
    if (isWord('in')) {
      next()
      return { kind: 'binary', op: 'in', left, right: parseAdditive() }
    }
    return left
  }
  const parseAdditive = (): Node => {
    let left = parseMultiplicative()
    while (isOp('+') || isOp('-')) {
      const token = next()
      const op = token.value as string
      left = { kind: 'binary', op, left, right: parseMultiplicative() }
    }
    return left
  }
  const parseMultiplicative = (): Node => {
    let left = parseUnary()
    while (isOp('*') || isOp('/') || isOp('%')) {
      const token = next()
      const op = token.value as string
      left = { kind: 'binary', op, left, right: parseUnary() }
    }
    return left
  }
  const parseUnary = (): Node => {
    if (isOp('+') || isOp('-')) {
      const op = next().value as '+' | '-'
      return { kind: 'unary', op, arg: parseUnary() }
    }
    if (isWord('not')) {
      next()
      return { kind: 'unary', op: 'not', arg: parseUnary() }
    }
    return parsePrimary()
  }

  const parseArgs = (name: string): Node[] => {
    expectOp('(', `use ${name}(arg, ...)`)
    const args: Node[] = []
    if (isOp(')')) {
      next()
      return args
    }
    while (true) {
      args.push(parseExpression())
      if (isOp(',')) {
        next()
        continue
      }
      expectOp(')', `close ${name}(...) with )`)
      return args
    }
  }

  const parseColonAggregate = (form: Aggregate): Node => {
    expectOp(':', `use ${form}: A, B`)
    const args: Node[] = []
    while (true) {
      args.push(parseAdditive())
      if (isOp(',')) {
        next()
        continue
      }
      return { kind: 'aggregate', form, args }
    }
  }

  const parsePrimary = (): Node => {
    const token = peek()
    if (token.type === 'number') {
      next()
      return { kind: 'literal', value: token.value }
    }
    if (token.type === 'string') {
      next()
      return { kind: 'literal', value: token.value }
    }
    if (token.type === 'op' && token.value === '(') {
      next()
      const inner = parseExpression()
      expectOp(')', 'close the parenthesized guard expression')
      return inner
    }
    if (token.type === 'op' && token.value === '@') {
      next()
      const name = next()
      if (name.type !== 'ident') guardError('@ must be followed by a parameter name', 'use @name or root.name', rule, name.at)
      return { kind: 'ref', scope: 'param', name: name.value }
    }
    if (token.type === 'op' && token.value === '.') {
      next()
      const name = next()
      if (name.type !== 'ident') guardError('. must be followed by a row field', 'use .field or row.field', rule, name.at)
      return { kind: 'ref', scope: 'row', name: name.value }
    }
    if (token.type === 'ident') {
      next()
      const id = token.value
      if (id === 'true') return { kind: 'literal', value: true }
      if (id === 'false') return { kind: 'literal', value: false }
      if (id === 'null') return { kind: 'literal', value: null }

      // Removed legacy forms fail closed with the same scope code as evaluate.
      if ((id === 'P' || id === 'F') && isOp(':')) {
        fail('E_SCOPE_INVALID', `removed form "${id}:"`, 'use @name for parameters or .name for row fields, not P:/F:', { rule })
      }
      if (id === 'ifpresent' && isOp('(')) {
        const args = parseArgs(id)
        if (args.length !== 2) guardError('ifpresent needs exactly two arguments', 'use ifpresent(probe, value)', rule, token.at)
        return { kind: 'ifpresent', probe: args[0]!, then: args[1]! }
      }
      if (id === 'ifpresent' && isOp(':')) {
        next()
        const probe = parseExpression()
        expectOp('->', 'use ifpresent: probe -> value')
        const then = parseExpression()
        return { kind: 'ifpresent', probe, then }
      }
      if ((AGGREGATES as readonly string[]).includes(id)) {
        if (isOp('(')) return { kind: 'aggregate', form: id as Aggregate, args: parseArgs(id) }
        if (isOp(':')) return parseColonAggregate(id as Aggregate)
        fail('E_SCOPE_INVALID', `bare identifier "${id}" has no scope`, 'use sum(...) or sum: A, B for an aggregate', { rule })
      }
      if (isOp('(')) {
        fail('E_EXPR', `unknown guard function "${id}"`, `supported: ${AGGREGATES.join(', ')}, ifpresent`, { rule })
      }
      if (isOp('.')) {
        next()
        const leaf = next()
        if (leaf.type !== 'ident') guardError(`expected a field after "${id}."`, 'use namespace.field', rule, leaf.at)
        if (id === 'root') return { kind: 'ref', scope: 'param', name: leaf.value }
        if (id === 'row') return { kind: 'ref', scope: 'row', name: leaf.value }
        if (id === 'totals') return { kind: 'ref', scope: 'totals', name: leaf.value }
        if (id === 'record') return { kind: 'ref', scope: 'record', name: leaf.value }
        if (id === 'rows') return { kind: 'range', field: leaf.value }
        fail('E_SCOPE_INVALID', `unknown namespace "${id}"`, 'use @/root., ./row., totals., record. or rows.', { rule })
      }
      fail('E_SCOPE_INVALID', `bare identifier "${id}" has no scope`, 'use @name/root.name, .name/row.name, totals.name, record.name or rows.name', { rule })
    }
    guardError('unexpected end of guard', 'supply a complete guard expression such as totals.total == sum(rows.amount)', rule, token.at)
  }

  const ast = parseExpression()
  const trailing = peek()
  if (trailing.type !== 'eof') {
    guardError(`unexpected token in guard`, 'check operators and parentheses in the guard expression', rule, trailing.at)
  }
  return ast
}

function usesRowScope(node: Node): boolean {
  switch (node.kind) {
    case 'literal': return false
    case 'ref': return node.scope === 'row'
    case 'range': return false
    case 'unary': return usesRowScope(node.arg)
    case 'binary': return usesRowScope(node.left) || usesRowScope(node.right)
    case 'logical': return usesRowScope(node.left) || usesRowScope(node.right)
    case 'aggregate': return node.args.some(usesRowScope)
    case 'ifpresent': return usesRowScope(node.probe) || usesRowScope(node.then)
  }
}

function scalarOf(value: unknown, label: string, rule: string): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('E_EXPR', `${label} is not a finite number`, 'supply finite numbers to a guard', { rule })
    return value
  }
  fail('E_EXPR', `${label} is not a scalar value`, 'supply a string, number, boolean or null to a guard', { rule })
}

function lookupRef(scope: RefScope, name: string, ctx: GuardContext, rule: string): string | number | boolean | null {
  if (name.length === 0) fail('E_SCOPE_INVALID', `empty ${scope} name`, 'supply a guard field name', { rule })
  if (scope === 'param') {
    const params = ctx.params ?? {}
    if (!own(params, name)) {
      fail('E_SCOPE_INVALID', `parameter @${name} does not exist`, 'declare it in data.params', { rule })
    }
    return scalarOf(params[name], `@${name}`, rule)
  }
  if (scope === 'row') {
    if (!ctx.row || !isRecord(ctx.row)) {
      fail('E_SCOPE_INVALID', `row field .${name} has no active row`, 'supply rows for a row-scoped guard', { rule })
    }
    if (!own(ctx.row, name)) {
      fail('E_SCOPE_INVALID', `row field .${name} does not exist`, 'declare it on every row', { rule })
    }
    return scalarOf(ctx.row[name], `.${name}`, rule)
  }
  if (scope === 'totals') {
    const totals = ctx.params?.totals
    if (!isRecord(totals) || !own(totals, name)) {
      fail('E_SCOPE_INVALID', `total totals.${name} does not exist`, 'supply data.params.totals with that field', { rule })
    }
    return scalarOf(totals[name], `totals.${name}`, rule)
  }
  const params = ctx.params ?? {}
  const record = isRecord(params.record) ? params.record : params
  if (!own(record, name)) {
    fail('E_SCOPE_INVALID', `record field record.${name} does not exist`, 'supply data.params.record with that field', { rule })
  }
  return scalarOf(record[name], `record.${name}`, rule)
}

function rangeValues(field: string, ctx: GuardContext, rule: string): unknown[] {
  const rows = ctx.rows
  if (!Array.isArray(rows)) {
    fail('E_SCOPE_INVALID', `rows.${field} has no rows data`, 'supply data.rows as an array of records', { rule })
  }
  return rows.map((row, index) => {
    if (!isRecord(row) || !own(row, field)) {
      fail('E_SCOPE_INVALID', `rows[${index}].${field} does not exist`, `declare ${field} on every row`, { rule })
    }
    return row[field]
  })
}

function numbersOf(values: unknown[], form: Aggregate, rule: string): number[] {
  return values.map((value, index) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail('E_EXPR', `operand ${index + 1} of ${form} is not a finite number`, 'supply finite numbers for a guard aggregate', { rule })
    }
    return value
  })
}

function flattenAggregateArgs(args: Node[], form: Aggregate, ctx: GuardContext, rule: string): unknown[] {
  const values: unknown[] = []
  for (const arg of args) {
    const evaluated = evaluateNode(arg, ctx, rule)
    if (evaluated && typeof evaluated === 'object' && '__range' in evaluated) {
      values.push(...evaluated.values)
    } else {
      values.push(evaluated)
    }
  }
  return values
}

function compareValues(op: string, left: unknown, right: unknown, rule: string): boolean {
  if (op === '==') return left === right
  if (op === '!=') return left !== right
  if (typeof left !== 'number' || typeof right !== 'number') {
    if (typeof left === 'string' && typeof right === 'string') {
      if (op === '<') return left < right
      if (op === '<=') return left <= right
      if (op === '>') return left > right
      if (op === '>=') return left >= right
    }
    fail('E_EXPR', `operator "${op}" needs comparable numbers or strings`, 'compare like-typed operands in guards', { rule })
  }
  if (op === '<') return left < right
  if (op === '<=') return left <= right
  if (op === '>') return left > right
  if (op === '>=') return left >= right
  return fail('E_EXPR', `unknown comparison operator "${op}"`, 'use ==, !=, <, <=, > or >=', { rule })
}

function requireBoolean(value: unknown, op: string, rule: string): boolean {
  if (typeof value !== 'boolean') {
    fail('E_EXPR', `operator "${op}" needs boolean operands`, 'compare values rather than coercing them', { rule })
  }
  return value
}

function requireNumber(value: unknown, op: string, rule: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail('E_EXPR', `operator "${op}" needs finite numeric operands`, 'supply numeric values to arithmetic in guards', { rule })
  }
  return value
}

type Evaluated = string | number | boolean | null | { __range: true; values: unknown[] }

function evaluateNode(node: Node, ctx: GuardContext, rule: string): Evaluated {
  switch (node.kind) {
    case 'literal': return node.value
    case 'ref': return lookupRef(node.scope, node.name, ctx, rule)
    case 'range': return { __range: true, values: rangeValues(node.field, ctx, rule) }
    case 'unary': {
      if (node.op === 'not') {
        return !requireBoolean(evaluateNode(node.arg, ctx, rule), 'not', rule)
      }
      const value = requireNumber(evaluateNode(node.arg, ctx, rule), node.op, rule)
      return node.op === '-' ? -value : value
    }
    case 'logical': {
      const left = requireBoolean(evaluateNode(node.left, ctx, rule), node.op, rule)
      if (node.op === 'and') return left ? requireBoolean(evaluateNode(node.right, ctx, rule), 'and', rule) : false
      return left ? true : requireBoolean(evaluateNode(node.right, ctx, rule), 'or', rule)
    }
    case 'binary': {
      const left = evaluateNode(node.left, ctx, rule)
      const right = evaluateNode(node.right, ctx, rule)
      const leftRange = left && typeof left === 'object' && '__range' in left
      const rightRange = right && typeof right === 'object' && '__range' in right
      if (node.op === 'in') {
        if (leftRange) fail('E_SCOPE_INVALID', 'a rows.field range is only valid as an aggregate operand', 'use sum(rows.field) or compare a scalar in rows.field', { rule })
        const values = rightRange ? (right as { __range: true; values: unknown[] }).values : undefined
        if (!values) fail('E_EXPR', '"in" needs an array range on the right', 'use in rows.field', { rule })
        return values.includes(left)
      }
      if (leftRange || rightRange) {
        fail('E_SCOPE_INVALID', 'a rows.field range is only valid as an aggregate operand', 'use sum(rows.field), avg(rows.field) or count(rows.field)', { rule })
      }
      if (['==', '!=', '<', '<=', '>', '>='].includes(node.op)) {
        return compareValues(node.op, left, right, rule)
      }
      const l = requireNumber(left, node.op, rule)
      const r = requireNumber(right, node.op, rule)
      switch (node.op) {
        case '+': return l + r
        case '-': return l - r
        case '*': return l * r
        case '/':
          if (r === 0) fail('E_EXPR', 'division by zero in guard', 'supply a non-zero divisor', { rule })
          return l / r
        case '%':
          if (r === 0) fail('E_EXPR', 'modulo by zero in guard', 'supply a non-zero divisor', { rule })
          return l % r
        default:
          return fail('E_EXPR', `unknown operator "${node.op}" in guard`, 'use +, -, *, /, % or a comparison', { rule })
      }
    }
    case 'aggregate': {
      const raw = flattenAggregateArgs(node.args, node.form, ctx, rule)
      if (node.form === 'count') return raw.length
      const numbers = numbersOf(raw, node.form, rule)
      if (numbers.length === 0) engineEmptyAggregate(node.form, rule)
      switch (node.form) {
        case 'sum': return numbers.reduce((total, value) => total + value, 0)
        case 'mul': return numbers.reduce((total, value) => total * value, 1)
        case 'sub': return numbers.slice(1).reduce((total, value) => total - value, numbers[0]!)
        case 'div': {
          let total = numbers[0]!
          for (const value of numbers.slice(1)) {
            if (value === 0) fail('E_EXPR', 'division by zero in guard', 'supply a non-zero divisor', { rule })
            total /= value
          }
          return total
        }
        case 'avg': return numbers.reduce((total, value) => total + value, 0) / numbers.length
        default: return fail('E_EXPR', `unknown aggregate "${String(node.form)}"`, 'use sum, sub, mul, div, avg or count', { rule })
      }
    }
    case 'ifpresent': {
      const probe = evaluateNode(node.probe, ctx, rule)
      if (probe === null) return null
      return evaluateNode(node.then, ctx, rule)
    }
  }
}

function engineEmptyAggregate(form: Aggregate, rule: string): never {
  fail('E_EXPR', `${form} has no operands`, `use ${form}(A, B)`, { rule })
}

/**
 * Evaluate one closed-grammar guard against the supplied data. Returns true
 * only when the guard evaluates to the boolean `true`; false or a non-boolean
 * result is a failing guard. Malformed expressions fail with `E_EXPR` and
 * scope errors with `E_SCOPE_INVALID` before any document is emitted.
 */
export function evaluateGuard(rule: string, ctx: GuardContext = {}): boolean {
  if (typeof rule !== 'string' || rule.trim().length === 0) {
    fail('E_EXPR', 'empty guard expression', 'supply a boolean guard over the document data', { rule })
  }
  const ast = parseGuardTokens(rule.trim())
  const result = (value: Evaluated): boolean => {
    if (value && typeof value === 'object' && '__range' in value) {
      fail('E_SCOPE_INVALID', 'a rows.field range is only valid as an aggregate operand', 'use sum(rows.field), avg(rows.field) or count(rows.field)', { rule })
    }
    return value === true
  }
  if (usesRowScope(ast)) {
    if (ctx.row) return result(evaluateNode(ast, ctx, rule))
    if (!Array.isArray(ctx.rows) || ctx.rows.length === 0) {
      fail('E_SCOPE_INVALID', 'a row-scoped guard has no active row', 'supply data.rows with at least one row', { rule })
    }
    return ctx.rows.every((row) => result(evaluateNode(ast, { ...ctx, row }, rule)))
  }
  return result(evaluateNode(ast, ctx, rule))
}
