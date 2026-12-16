import type { Plot, PlotStatus, MapData } from '../types/map'
import type { Database, UnitTypeDb } from '../lib/database.types'

export type PlotStateRow = Database['public']['Tables']['plot_state']['Row']
export type PlotStateWrite = Omit<PlotStateRow, 'updated_at' | 'updated_by'>

/** Booking fields — cleared when a unit is released. */
const BOOKING_META_KEYS = ['customerName', 'note', 'reservedAt', 'reservedUntil'] as const

/**
 * Fields owned by `plot_state` (live, per unit) rather than the design document.
 * `area` is not listed: the design keeps it as a fallback for units without a row.
 */
const STATE_META_KEYS = [
  ...BOOKING_META_KEYS,
  'price',
  'employeePrice',
  'categoryOverride',
  'unitTypeOverride',
  'images',
] as const

export type UnitBooking = { customerName?: string; note?: string; reservedUntil?: string }

function compactMeta(meta: Record<string, unknown>): Record<string, unknown> | undefined {
  for (const k of Object.keys(meta)) if (meta[k] === undefined) delete meta[k]
  return Object.keys(meta).length ? meta : undefined
}

/** Removes booking fields only (prices and unit attributes are kept). */
export function clearBookingMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  const next = { ...(meta ?? {}) }
  for (const k of BOOKING_META_KEYS) delete next[k]
  return next
}

/** Removes every plot_state-owned field (used for the neutral design document). */
export function stripStateMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  const next = { ...(meta ?? {}) }
  for (const k of STATE_META_KEYS) delete next[k]
  return next
}

/** One place that decides what a status change does to a plot's booking fields. */
export function applyStatusToPlot(plot: Plot, status: PlotStatus, booking: UnitBooking = {}, now = new Date()): Plot {
  const base = clearBookingMeta(plot.meta as Record<string, unknown> | undefined)
  if (status === 'available') return { ...plot, status, meta: compactMeta(base) }
  return {
    ...plot,
    status,
    meta: compactMeta({
      ...base,
      customerName: booking.customerName?.trim() || undefined,
      note: booking.note?.trim() || undefined,
      reservedAt: status === 'reserved' ? now.toISOString() : undefined,
      reservedUntil: status === 'reserved' ? booking.reservedUntil : undefined,
    }),
  }
}

/** Keeps `target` geometry but copies live status + state fields from `live` (undo must not revert server-side sales). */
export function overlayLivePlotState(target: MapData, live: MapData): MapData {
  const liveById = new Map(live.plots.map((p) => [p.id, p]))
  return {
    ...target,
    plots: target.plots.map((p) => {
      const l = liveById.get(p.id)
      if (!l) return p
      const meta = stripStateMeta(p.meta as Record<string, unknown> | undefined)
      const liveMeta = (l.meta ?? {}) as Record<string, unknown>
      for (const k of [...STATE_META_KEYS, 'area'] as const) {
        if (liveMeta[k] !== undefined) meta[k] = liveMeta[k]
      }
      return { ...p, status: l.status, meta: compactMeta(meta) }
    }),
  }
}

/** Map document stored in `maps.data` — plots neutral (available, no live fields). */
export function mapDataForDesignStorage(map: MapData): MapData {
  return {
    ...map,
    plots: map.plots.map((p) => ({
      ...p,
      status: 'available' as PlotStatus,
      meta: stripStateMeta(p.meta as Record<string, unknown> | undefined),
    })),
  }
}

function setOrDelete(meta: Record<string, unknown>, key: string, value: unknown) {
  if (value == null || value === '' || (Array.isArray(value) && value.length === 0)) delete meta[key]
  else meta[key] = value
}

export function mergePlotStateIntoMap(map: MapData, rows: PlotStateRow[]): MapData {
  const byId = new Map(rows.map((r) => [r.plot_id, r]))
  return {
    ...map,
    plots: map.plots.map((p) => {
      const row = byId.get(p.id)
      if (!row) return p
      const meta = { ...(p.meta ?? {}) } as Record<string, unknown>
      setOrDelete(meta, 'price', row.price)
      setOrDelete(meta, 'employeePrice', row.employee_price)
      setOrDelete(meta, 'customerName', row.customer_name)
      setOrDelete(meta, 'note', row.note)
      setOrDelete(meta, 'reservedAt', row.reserved_at)
      setOrDelete(meta, 'reservedUntil', row.reserved_until)
      // area: a NULL row keeps the design value as fallback.
      if (row.area != null) meta.area = Number(row.area)
      setOrDelete(meta, 'categoryOverride', row.category)
      setOrDelete(meta, 'unitTypeOverride', row.unit_type)
      setOrDelete(meta, 'images', row.images)
      return {
        ...p,
        status: row.status as PlotStatus,
        meta: compactMeta(meta),
      }
    }),
  }
}

function metaNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : v != null && v !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

function metaStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

export function plotToRemotePatch(plot: Plot, mapId: string): PlotStateWrite {
  const meta = (plot.meta ?? {}) as Record<string, unknown>
  const unitType = meta.unitTypeOverride
  const images = Array.isArray(meta.images) ? (meta.images as unknown[]).filter((x): x is string => typeof x === 'string') : []
  return {
    map_id: mapId,
    plot_id: plot.id,
    status: plot.status,
    price: metaNum(meta.price),
    employee_price: metaNum(meta.employeePrice),
    customer_name: metaStr(meta.customerName),
    note: metaStr(meta.note),
    reserved_at: metaStr(meta.reservedAt),
    reserved_until: metaStr(meta.reservedUntil),
    area: metaNum(meta.area),
    category: metaStr(meta.categoryOverride),
    unit_type: unitType === 'ركن' || unitType === 'عادي' ? (unitType as UnitTypeDb) : null,
    images: images.length ? images : null,
  }
}

export function plotStateRowsFromMap(map: MapData, mapId: string): PlotStateWrite[] {
  return map.plots.map((p) => plotToRemotePatch(p, mapId))
}

export type UnitColumns = readonly (keyof PlotStateWrite)[]

/** plot_state columns each kind of edit is allowed to touch. */
export const UNIT_COLUMNS = {
  status: ['status', 'customer_name', 'note', 'reserved_at', 'reserved_until'],
  booking: ['customer_name', 'note', 'reserved_until'],
  price: ['price'],
  employeePrice: ['employee_price'],
  area: ['area'],
  category: ['category'],
  unitType: ['unit_type'],
  images: ['images'],
  template: ['price', 'employee_price', 'area'],
} as const satisfies Record<string, UnitColumns>

/** Shallow meta patch helper: `undefined` values delete the key. */
export function withMeta(plot: Plot, patch: Record<string, unknown>): Plot {
  const meta = { ...(plot.meta ?? {}), ...patch } as Record<string, unknown>
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete meta[k]
  return { ...plot, meta: Object.keys(meta).length ? meta : undefined }
}
