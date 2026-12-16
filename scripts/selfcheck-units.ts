// Self-check for per-unit data, template scopes, bulk edits and CSV. Run: npx tsx scripts/selfcheck-units.ts
import assert from 'node:assert/strict'
import type { MapData, Plot } from '../src/types/map'
import { applyCategoryTemplates, legacyBlocksFromMapData, type CategoryConfigs } from '../src/utils/legacyBlocksFromMap'
import { applyStatusToPlot, mergePlotStateIntoMap, plotToRemotePatch, type PlotStateRow } from '../src/utils/mapSupabaseSync'
import { adjustNumber, bulkPatch, planUnitsImport, unitsToCsvRows } from '../src/utils/bulkEdit'
import { parseCsv, toCsv } from '../src/utils/csv'
import { getUnitPlanImageUrls } from '../src/utils/unitPlanImages'

const cfg = (price: number): CategoryConfigs => ({
  A: { basePrice: price, baseEmployeePrice: price, baseArea: 200, cornerPremium: 10, cornerAreaBonus: 20 },
})
const plot = (id: string, row: number, col: number, meta: Record<string, unknown> = {}): Plot => ({
  id, number: id, status: 'available', blockId: 'b1', polygon: [], meta: { row, col, ...meta },
})
const map: MapData = {
  meta: { width: 10, height: 10 },
  blocks: [{ id: 'b1', label: 'A1', polygon: [], rows: 3, cols: 3 }],
  plots: [
    plot('normal', 1, 0, { price: 100, employeePrice: 100, area: 200 }), // follows old template
    plot('corner', 0, 0, { price: 110, employeePrice: 110, area: 220 }), // corner, follows
    plot('custom', 1, 2, { price: 999, employeePrice: 100, area: 200 }), // hand-set price
    { ...plot('sold', 2, 1, { price: 100, employeePrice: 100, area: 200 }), status: 'sold' },
  ],
  roads: [], facilities: [], labels: [],
}

// Template scope "following": hand-set fields survive, others move with the template.
{
  const { map: m, changedIds } = applyCategoryTemplates(map, cfg(200), cfg(100), 'following')
  const by = Object.fromEntries(m.plots.map((p) => [p.id, p.meta!]))
  assert.equal(by.normal.price, 200)
  assert.ok(Math.abs((by.corner.price as number) - 220) < 1e-6)
  assert.equal(by.custom.price, 999, 'hand-set price kept')
  assert.equal(by.custom.employeePrice, 200, 'untouched field follows template')
  assert.deepEqual(changedIds.sort(), ['corner', 'custom', 'normal', 'sold'])
  assert.equal(applyCategoryTemplates(map, cfg(200), cfg(100), 'available').changedIds.includes('sold'), false)
  assert.equal(applyCategoryTemplates(map, cfg(200), cfg(100), 'all').map.plots.find((p) => p.id === 'custom')!.meta!.price, 200)
  assert.equal(applyCategoryTemplates(map, cfg(200), cfg(100), 'none').changedIds.length, 0)
}

// Status changes keep prices (previously bulk release wiped them on the server).
{
  const booked = applyStatusToPlot(map.plots[0]!, 'reserved', { customerName: ' Ali ', reservedUntil: '2030-01-01T00:00:00.000Z' })
  assert.equal(booked.meta!.customerName, 'Ali')
  const released = applyStatusToPlot(booked, 'available')
  assert.equal(released.meta!.price, 100)
  assert.equal(released.meta!.customerName, undefined)
  assert.equal(plotToRemotePatch(released, 'default').price, 100)
}

// plot_state overrides flow into units; NULL area keeps the design fallback.
{
  const row = { plot_id: 'normal', map_id: 'default', status: 'available', price: 5, employee_price: 6, area: null,
    category: 'B', unit_type: 'ركن', images: ['/x.png'], customer_name: null, note: null, reserved_at: null,
    reserved_until: null, updated_at: '', updated_by: null } as PlotStateRow
  const merged = mergePlotStateIntoMap(map, [row])
  const u = legacyBlocksFromMapData(merged)[0]!.units.find((x) => x.id === 'normal')!
  assert.equal(u.category, 'B')
  assert.equal(u.unitType, 'ركن')
  assert.equal(u.area, 200)
  assert.deepEqual(getUnitPlanImageUrls(u), ['/x.png'])
  assert.deepEqual(getUnitPlanImageUrls({ ...u, images: [] }, { categoryImages: { B: { normal: [], corner: ['/bc.png'] } } }), ['/bc.png'])
  assert.deepEqual(getUnitPlanImageUrls({ category: 'A', unitType: 'عادي' }), ['/A1.png', '/A2.png', '/A3.png'])
  const back = plotToRemotePatch(merged.plots.find((p) => p.id === 'normal')!, 'default')
  assert.equal(back.category, 'B')
  assert.equal(back.unit_type, 'ركن')
}

// Bulk math.
assert.equal(adjustNumber(1000, 'pct', 10, 100), 1100)
assert.equal(adjustNumber(1049, 'set', 1049, 100), 1000)
assert.equal(adjustNumber(null, 'pct', 10), null)
assert.equal(adjustNumber(50, 'add', -100), 0)
assert.equal(bulkPatch(map.plots[0]!, { kind: 'extend', hours: 5 }), null, 'extend only applies to reservations')
assert.equal(bulkPatch(map.plots[0]!, { kind: 'price', mode: 'pct', value: 50, round: 0 })!.meta!.price, 150)

// CSV round trip + import plan.
{
  const tricky = [['a,b', 'he said "hi"', 'line\nbreak', '=SUM(A1)', '-5']]
  const parsed = parseCsv(toCsv(tricky))
  assert.deepEqual(parsed, [['a,b', 'he said "hi"', 'line\nbreak', "'=SUM(A1)", '-5']])

  const units = legacyBlocksFromMapData(map)[0]!.units
  const rows = parseCsv(toCsv(unitsToCsvRows(units)))
  assert.equal(planUnitsImport(rows, units).changes.length, 0, 'unchanged export imports as no-op')
  const pi = rows[0]!.findIndex((h) => h.endsWith('(price)'))
  rows[1]![pi] = '123,000'
  const ti = rows[0]!.findIndex((h) => h.endsWith('(unit_type)'))
  rows[2]![ti] = 'خطأ'
  const plan = planUnitsImport(rows, units)
  assert.equal(plan.patches.get(rows[1]![0]!)!.price, 123000)
  assert.equal(plan.errors.length, 1)
}

console.log('selfcheck-units: all checks passed')
