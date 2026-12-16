import type { Plot, PlotStatus } from '../types/map'
import type { Unit } from '../types'
import type { PlotStateWrite } from './mapSupabaseSync'
import { applyStatusToPlot, UNIT_COLUMNS, withMeta } from './mapSupabaseSync'

export type NumMode = 'set' | 'pct' | 'add'

export type BulkAction =
  | { kind: 'status'; status: PlotStatus; customerName?: string; note?: string; hours?: number }
  | { kind: 'price' | 'employeePrice'; mode: NumMode; value: number; round: number }
  | { kind: 'area'; mode: 'set' | 'add'; value: number }
  | { kind: 'category'; value: string | null }
  | { kind: 'unitType'; value: 'ركن' | 'عادي' | null }
  | { kind: 'images'; value: string[] | null }
  | { kind: 'extend'; hours: number }
  | { kind: 'booking'; customerName?: string; note?: string }

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

export function adjustNumber(cur: number | null, mode: NumMode, value: number, round = 0): number | null {
  if (mode !== 'set' && cur == null) return null // nothing to adjust from
  const raw = mode === 'set' ? value : mode === 'pct' ? cur! * (1 + value / 100) : cur! + value
  const r = round > 0 ? Math.round(raw / round) * round : raw
  return Math.max(0, r)
}

/** New plot for one bulk action, or null when the action does not apply to this plot. */
export function bulkPatch(plot: Plot, a: BulkAction, now = new Date()): Plot | null {
  const meta = (plot.meta ?? {}) as Record<string, unknown>
  switch (a.kind) {
    case 'status': {
      const reservedUntil = a.status === 'reserved' && a.hours ? new Date(now.getTime() + a.hours * 3600000).toISOString() : undefined
      return applyStatusToPlot(plot, a.status, { customerName: a.customerName, note: a.note, reservedUntil }, now)
    }
    case 'price':
    case 'employeePrice': {
      const next = adjustNumber(num(meta[a.kind]), a.mode, a.value, a.round)
      return next == null || next === num(meta[a.kind]) ? null : withMeta(plot, { [a.kind]: next })
    }
    case 'area': {
      const next = adjustNumber(num(meta.area), a.mode, a.value)
      return next == null || next === num(meta.area) ? null : withMeta(plot, { area: next })
    }
    case 'category':
      return withMeta(plot, { categoryOverride: a.value || undefined })
    case 'unitType':
      return withMeta(plot, { unitTypeOverride: a.value || undefined })
    case 'images':
      return withMeta(plot, { images: a.value && a.value.length ? a.value : undefined })
    case 'extend': {
      if (plot.status !== 'reserved') return null
      const cur = typeof meta.reservedUntil === 'string' ? new Date(meta.reservedUntil).getTime() : NaN
      const from = Number.isFinite(cur) && cur > now.getTime() ? cur : now.getTime()
      return withMeta(plot, { reservedUntil: new Date(from + a.hours * 3600000).toISOString() })
    }
    case 'booking': {
      if (plot.status === 'available') return null
      const patch: Record<string, unknown> = {}
      if (a.customerName?.trim()) patch.customerName = a.customerName.trim()
      if (a.note?.trim()) patch.note = a.note.trim()
      return Object.keys(patch).length ? withMeta(plot, patch) : null
    }
  }
}

export function bulkColumns(a: BulkAction): readonly (keyof PlotStateWrite)[] {
  switch (a.kind) {
    case 'status':
      return UNIT_COLUMNS.status
    case 'price':
      return UNIT_COLUMNS.price
    case 'employeePrice':
      return UNIT_COLUMNS.employeePrice
    case 'area':
      return UNIT_COLUMNS.area
    case 'category':
      return UNIT_COLUMNS.category
    case 'unitType':
      return UNIT_COLUMNS.unitType
    case 'images':
      return UNIT_COLUMNS.images
    case 'extend':
      return ['reserved_until']
    case 'booking':
      return UNIT_COLUMNS.booking
  }
}

// ── CSV export / import ─────────────────────────────────────────────────────

const STATUS_AR: Record<string, string> = {
  available: 'متاحة',
  reserved: 'حجز مبدئي',
  sold: 'محجوزة نهائياً',
  employee_reserved: 'حجز للموظف',
}

/** Header: Arabic label + machine key in parentheses (the key is what import reads). */
export const CSV_COLUMNS = [
  ['المعرف', 'id'],
  ['كود العقار', 'property_code'],
  ['البلوك', 'block'],
  ['رقم الوحدة', 'number'],
  ['الحالة', 'status'],
  ['التصنيف', 'category'],
  ['النوع', 'unit_type'],
  ['المساحة', 'area'],
  ['السعر الداخلي', 'price'],
  ['سعر المندوب', 'employee_price'],
  ['اسم الحاجز', 'customer_name'],
  ['الملاحظات', 'note'],
  ['ينتهي الحجز', 'reserved_until'],
  ['الصور', 'images'],
] as const

export function unitsToCsvRows(units: Unit[]): unknown[][] {
  return [
    CSV_COLUMNS.map(([ar, key]) => `${ar} (${key})`),
    ...units.map((u) => [
      u.id,
      u.propertyCode ?? '',
      u.block,
      u.number,
      STATUS_AR[u.status] ?? u.status,
      u.category ?? '',
      u.unitType ?? '',
      u.area ?? '',
      u.price ?? '',
      u.employeePrice ?? '',
      u.customerName ?? '',
      u.note ?? '',
      u.reservedUntil ?? '',
      (u.images ?? []).join(' | '),
    ]),
  ]
}

export type ImportChange = { plotId: string; code: string; field: string; label: string; from: string; to: string }
export type ImportResult = { changes: ImportChange[]; patches: Map<string, Record<string, unknown>>; columns: Set<keyof PlotStateWrite>; errors: string[] }

const AUTO_WORDS = new Set(['auto', 'تلقائي'])
const CLEAR_WORDS = new Set(['-', 'none', 'بدون'])

/**
 * Turns CSV rows into per-unit patches. Rows match by `id`, else `property_code`.
 * Empty cell = unchanged. Category / type: «تلقائي» clears the override. Images: «-» clears.
 * Status, block, number and reserved_until are informational and never imported.
 */
export function planUnitsImport(rows: string[][], units: Unit[]): ImportResult {
  const res: ImportResult = { changes: [], patches: new Map(), columns: new Set(), errors: [] }
  if (rows.length < 2) {
    res.errors.push('الملف لا يحتوي على صفوف بيانات.')
    return res
  }
  const keys = rows[0]!.map((h) => (h.match(/\(([a-z_]+)\)\s*$/)?.[1] ?? h.trim()).toLowerCase())
  const col = (k: string) => keys.indexOf(k)
  if (col('id') < 0 && col('property_code') < 0) {
    res.errors.push('يجب أن يحتوي الملف على عمود المعرف (id) أو كود العقار (property_code).')
    return res
  }
  const byId = new Map(units.map((u) => [u.id, u]))
  const byCode = new Map(units.filter((u) => u.propertyCode).map((u) => [u.propertyCode!, u]))
  const label = Object.fromEntries(CSV_COLUMNS.map(([ar, k]) => [k, ar])) as Record<string, string>

  rows.slice(1).forEach((r, i) => {
    const get = (k: string) => (col(k) >= 0 ? (r[col(k)] ?? '').trim() : '')
    const u = byId.get(get('id')) ?? byCode.get(get('property_code'))
    if (!u) {
      res.errors.push(`السطر ${i + 2}: لم يتم العثور على الوحدة «${get('id') || get('property_code')}».`)
      return
    }
    const patch: Record<string, unknown> = {}
    const note = (field: string, metaKey: string, col: keyof PlotStateWrite, from: unknown, to: unknown, shown: string) => {
      patch[metaKey] = to
      res.columns.add(col)
      res.changes.push({ plotId: u.id, code: u.propertyCode ?? u.id, field, label: label[field] ?? field, from: from == null || from === '' ? '—' : String(from), to: shown })
    }
    for (const [field, metaKey, colName, cur] of [
      ['price', 'price', 'price', u.price],
      ['employee_price', 'employeePrice', 'employee_price', u.employeePrice],
      ['area', 'area', 'area', u.area],
    ] as const) {
      const raw = get(field).replace(/[,\s]/g, '')
      if (!raw) continue
      const n = Number(raw)
      if (!Number.isFinite(n) || n < 0) {
        res.errors.push(`السطر ${i + 2}: قيمة غير صالحة في «${label[field]}»: ${get(field)}`)
        continue
      }
      if (cur !== n) note(field, metaKey, colName, cur, n, String(n))
    }
    const cat = get('category')
    if (cat) {
      const v = AUTO_WORDS.has(cat.toLowerCase()) ? undefined : cat.toUpperCase()
      if (v !== u.categoryOverride && !(v && v === u.category && !u.categoryOverride)) note('category', 'categoryOverride', 'category', u.category, v, v ?? 'تلقائي')
    }
    const type = get('unit_type')
    if (type) {
      const v = AUTO_WORDS.has(type.toLowerCase()) ? undefined : type
      if (v && v !== 'ركن' && v !== 'عادي') res.errors.push(`السطر ${i + 2}: النوع يجب أن يكون «ركن» أو «عادي» أو «تلقائي».`)
      else if (v !== u.unitTypeOverride && !(v && v === u.unitType && !u.unitTypeOverride)) note('unit_type', 'unitTypeOverride', 'unit_type', u.unitType, v, v ?? 'تلقائي')
    }
    const imgs = get('images')
    if (imgs) {
      const v = CLEAR_WORDS.has(imgs.toLowerCase()) ? [] : imgs.split('|').map((s) => s.trim()).filter(Boolean)
      if (v.join('|') !== (u.images ?? []).join('|')) note('images', 'images', 'images', (u.images ?? []).length, v.length ? v : undefined, v.length ? `${v.length} صورة` : 'صور التصنيف')
    }
    if (u.status !== 'available') {
      for (const [field, metaKey, cur] of [
        ['customer_name', 'customerName', u.customerName],
        ['note', 'note', u.note],
      ] as const) {
        const v = get(field)
        if (v && v !== (cur ?? '')) note(field, metaKey, field, cur, v, v)
      }
    }
    if (Object.keys(patch).length) res.patches.set(u.id, patch)
  })
  return res
}
