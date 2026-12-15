// SPDX-License-Identifier: MIT
/**
 * Pure flow-table pagination planner.
 *
 * Given measured row heights and the printable body box, cut a table into
 * per-sheet slices. The planner owns no HTML and reads no ambient state: it
 * only applies physical point arithmetic, repeated-header height, keep-with-
 * row rules, and optional carried-forward / brought-forward / total bands.
 * Every row lands on exactly one slice; no row is ever split.
 */
import { fail } from './errors.js'

export interface FlowBody {
  x: number
  y: number
  width: number
  height: number
}

export interface FlowCarryPlan {
  /** Per-row numeric values in the carried-forward column. */
  values: number[]
  /** Opening amount included in every cumulative band. */
  opening: number
  broughtForward: boolean
  carriedForward: boolean
  total: boolean
}

export interface FlowTablePlanInput {
  startSheet: number
  startY: number
  body: FlowBody
  headerHeight: number
  rowHeights: number[]
  bandHeight: number
  repeatHeader: boolean
  carry?: FlowCarryPlan
}

export interface FlowTableSlice {
  sheet: number
  startY: number
  rowStart: number
  rowEnd: number
  showHeader: boolean
  broughtForward?: number
  carriedForward?: number
  total?: number
  height: number
  endY: number
}

export interface FlowTablePlan {
  slices: FlowTableSlice[]
  nextSheet: number
  nextY: number
}

const EPS = 1e-6

/**
 * Plan a single flowing table across one or more physical sheets. The caller
 * positions the surrounding document; this function only guarantees that every
 * emitted slice sits inside the body box (margins, gutter, header and footer
 * already subtracted) and that each continued sheet can repeat its `<thead>`.
 */
export function planFlowTable(input: FlowTablePlanInput): FlowTablePlan {
  const { startSheet, body, headerHeight, rowHeights, bandHeight, repeatHeader, carry } = input
  const bottom = body.y + body.height
  const rowCount = rowHeights.length

  if (startYOutOfBody(input.startY, body)) {
    fail(
      'E_PAGE',
      'flow table starts outside the printable body',
      'keep a flow table inside the sheet margins, gutter and running furniture.',
      { startY: input.startY, body },
    )
  }
  if (headerHeight > body.height + EPS) {
    fail('E_LAYOUT', 'table header is taller than the printable body', 'reduce the header content or enlarge the body box.', {
      headerHeight,
      bodyHeight: body.height,
    })
  }

  if (rowCount === 0) {
    const y = input.startY
    if (y + headerHeight > bottom + EPS) {
      fail('E_LAYOUT', 'table header does not fit at the declared position', 'move the table up inside the printable body.', {
        startY: y,
        headerHeight,
        bodyHeight: body.height,
      })
    }
    const slice: FlowTableSlice = {
      sheet: startSheet,
      startY: y,
      rowStart: 0,
      rowEnd: 0,
      showHeader: true,
      height: headerHeight,
      endY: y + headerHeight,
    }
    if (carry?.total) slice.total = carry.opening
    return { slices: [slice], nextSheet: startSheet, nextY: y + headerHeight }
  }

  const prefixH = new Array<number>(rowCount + 1).fill(0)
  for (let i = 0; i < rowCount; i += 1) {
    prefixH[i + 1] = prefixH[i]! + rowHeights[i]!
  }
  const prefixV = new Array<number>(rowCount + 1).fill(0)
  if (carry) {
    prefixV[0] = carry.opening
    for (let i = 0; i < rowCount; i += 1) {
      prefixV[i + 1] = prefixV[i]! + (carry.values[i] ?? 0)
    }
  }

  const slices: FlowTableSlice[] = []
  let sheet = startSheet
  let rowIndex = 0
  let chunk = 0

  while (rowIndex < rowCount) {
    const startY = chunk === 0 ? input.startY : body.y
    const isContinuation = chunk > 0
    const showHeader = !isContinuation || repeatHeader
    const sliceHeaderH = showHeader ? headerHeight : 0
    if (startY + sliceHeaderH > bottom + EPS) {
      fail('E_LAYOUT', 'table header is taller than the printable body', 'reduce the header content or enlarge the body box.', {
        headerHeight,
        bodyHeight: body.height,
      })
    }

    const broughtOn = isContinuation && carry?.broughtForward === true
    const broughtForward = broughtOn ? prefixV[rowIndex] : undefined
    const contentY = startY + sliceHeaderH + (broughtOn ? bandHeight : 0)
    if (contentY > bottom + EPS) {
      fail('E_LAYOUT', 'brought-forward band leaves no room for table rows', 'reduce the band or body furniture, or shorten the label.', {
        bandHeight,
        bodyHeight: body.height,
      })
    }

    const remainingH = prefixH[rowCount]! - prefixH[rowIndex]!
    const totalOn = carry?.total === true
    const allFitWithTotal = remainingH + (totalOn ? bandHeight : 0) <= bottom - contentY + EPS
    const willBreak = !allFitWithTotal
    const carriedOn = willBreak && carry?.carriedForward === true
    const rowLimit = bottom - (carriedOn ? bandHeight : 0)

    let end = rowIndex
    let y = contentY
    while (end < rowCount) {
      const rh = rowHeights[end]!
      if (y + rh > rowLimit + EPS) break
      y += rh
      end += 1
    }

    // When only the final total band made the chunk overflow, keep the last
    // row for the next sheet so the total band still lands inside the body.
    if (end === rowCount && willBreak) {
      if (end - 1 <= rowIndex) {
        fail('E_LAYOUT', 'a table row and its total band are taller than the printable body', 'split the row content or drop the total band.', {
          rowHeight: rowHeights[rowIndex],
          bandHeight,
          bodyHeight: body.height,
        })
      }
      end -= 1
      y = contentY + (prefixH[end]! - prefixH[rowIndex]!)
    }

    if (end === rowIndex) {
      const rh = rowHeights[rowIndex]!
      fail(
        'E_LAYOUT',
        'a table row is taller than the printable body',
        'split the row across rows; a row is never split across a sheet boundary.',
        { rowHeight: rh, headerHeight, bandHeight, bodyHeight: body.height },
      )
    }

    let carriedForward: number | undefined
    let total: number | undefined
    if (end < rowCount) {
      if (carriedOn) {
        if (y + bandHeight > bottom + EPS) {
          fail('E_LAYOUT', 'carried-forward band does not fit inside the printable body', 'reduce the band or body furniture.', {
            bandHeight,
            bodyHeight: body.height,
          })
        }
        carriedForward = prefixV[end]
        y += bandHeight
      }
    } else if (totalOn) {
      if (y + bandHeight > bottom + EPS) {
        fail('E_LAYOUT', 'total band does not fit inside the printable body', 'reduce the band or body furniture.', {
          bandHeight,
          bodyHeight: body.height,
        })
      }
      total = prefixV[rowCount]!
      y += bandHeight
    }

    slices.push({
      sheet,
      startY,
      rowStart: rowIndex,
      rowEnd: end,
      showHeader,
      ...(broughtForward !== undefined ? { broughtForward } : {}),
      ...(carriedForward !== undefined ? { carriedForward } : {}),
      ...(total !== undefined ? { total } : {}),
      height: y - startY,
      endY: y,
    })

    rowIndex = end
    chunk += 1
    if (rowIndex < rowCount) sheet += 1
  }

  const last = slices[slices.length - 1]!
  return { slices, nextSheet: last.sheet, nextY: last.endY }
}

function startYOutOfBody(startY: number, body: FlowBody): boolean {
  return startY < body.y - EPS || startY > body.y + body.height + EPS
}
