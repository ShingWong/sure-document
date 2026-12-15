// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest'
import { DocumentError, evaluateGuard, renderDocument } from '../src/index.js'

const synthetic = { synthetic: true, seed: 20261115 }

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

describe('evaluateGuard — closed grammar', () => {
  it('evaluates comparisons, arithmetic, aggregates and logical operators', () => {
    const ctx = {
      params: { totals: { total: 30, credit: 30 }, record: { grand: 7, subtotal: 4, tax: 3 }, rate: 2 },
      rows: [{ amount: 10, fee: 5 }, { amount: 15, fee: 0 }],
    }
    expect(evaluateGuard('totals.total == 30', ctx)).toBe(true)
    expect(evaluateGuard('totals.total == sum(rows.amount) + sum(rows.fee)', ctx)).toBe(true)
    expect(evaluateGuard('sum(rows.amount) == sum: rows.amount', ctx)).toBe(true)
    expect(evaluateGuard('avg(rows.amount) == 12.5', ctx)).toBe(true)
    expect(evaluateGuard('sub(40, sum(rows.amount), 15) == 0', ctx)).toBe(true)
    expect(evaluateGuard('mul(@rate, 5) == 10 and not false', ctx)).toBe(true)
    expect(evaluateGuard('record.grand == record.subtotal + record.tax', ctx)).toBe(true)
    expect(evaluateGuard('count(rows.amount) == 2', ctx)).toBe(true)
    expect(evaluateGuard('10 in rows.amount', ctx)).toBe(true)
    expect(evaluateGuard('ifpresent(@rate, true) and ifpresent: @rate -> @rate == 2', ctx)).toBe(true)
  })

  it('returns false for a failing comparison or null probe and true only for boolean true', () => {
    expect(evaluateGuard('1 == 2', {})).toBe(false)
    expect(evaluateGuard('ifpresent(@missingNull, true)', { params: { missingNull: null } })).toBe(false)
    expect(evaluateGuard('@value', { params: { value: 1 } })).toBe(false)
  })

  it('evaluates row-scoped guards over every row', () => {
    expect(evaluateGuard('.amount > 0', { rows: [{ amount: 1 }, { amount: 2 }] })).toBe(true)
    expect(evaluateGuard('.amount > 0', { rows: [{ amount: 1 }, { amount: -2 }] })).toBe(false)
    expectCode(() => evaluateGuard('.amount > 0', { rows: [] }), 'E_SCOPE_INVALID')
  })

  it('fails closed on removed forms, bare identifiers, unknown functions and scope errors', () => {
    expectCode(() => evaluateGuard('P:amount == 1', {}), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('amount == 1', {}), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('min(rows.amount) > 0', { rows: [{ amount: 1 }] }), 'E_EXPR')
    expectCode(() => evaluateGuard('@absent == 1', {}), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('totals.absent == 1', { params: { totals: {} } }), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('record.absent == 1', { params: { record: {} } }), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('rows.amount == 1', { rows: [{ amount: 1 }] }), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('sum(rows.amount) == 1', {}), 'E_SCOPE_INVALID')
    expectCode(() => evaluateGuard('1 / 0 == 1', {}), 'E_EXPR')
    expectCode(() => evaluateGuard('1 == 1 and', {}), 'E_EXPR')
    expectCode(() => evaluateGuard('', {}), 'E_EXPR')
  })
})

describe('layout guards — E_GUARD fail closed', () => {
  const base = {
    mode: 'fixed',
    sheet: { size: 'letter' },
    bands: [{ elements: [{ kind: 'text', x: 36, y: 36, w: 200, h: 14, text: 'Balance' }] }],
  }
  const data = {
    ...synthetic,
    params: { totals: { total: 3 } },
    rows: [{ amount: 1 }, { amount: 2 }],
  }

  it('renders only when every guard evaluates true', () => {
    const result = renderDocument({
      layout: { ...base, guards: ['totals.total == sum(rows.amount)', '.amount > 0'] },
      data,
    })
    expect(result.sheetCount).toBe(1)
    expect(result.html).toContain('Balance')
  })

  it('throws E_GUARD with the rule and emits no document when a guard fails', () => {
    const error = expectCode(() => renderDocument({
      layout: { ...base, guards: ['totals.total == 4'] },
      data,
    }), 'E_GUARD')
    expect(error.details).toEqual({ rule: 'totals.total == 4' })
    expect(error.hint).toMatch(/Recompute server-side/)
  })

  it('rejects malformed guards before any output with the closed grammar error codes', () => {
    expectCode(() => renderDocument({ layout: { ...base, guards: ['amount == 1'] }, data }), 'E_SCOPE_INVALID')
    expectCode(() => renderDocument({ layout: { ...base, guards: ['upper(rows.amount)'] }, data }), 'E_EXPR')
    expectCode(() => renderDocument({ layout: { ...base, guards: [42] }, data }), 'E_LAYOUT')
  })
})
