import type { Block as MapBlock, Plot } from '../types/map'
import type { MapData } from '../types/map'
import type { Block, Unit } from '../types'
import { UnitStatus } from '../types'
import { polygonBounds } from './geometry'
import { toolbarGridDimensions } from './blockToolbarGrid'
import { resolvePlotUnitType } from './plotCornerDetection'

export type CategoryPricingConfig = {
  basePrice: number
  baseEmployeePrice: number
  baseArea: number
  cornerPremium: number
  cornerAreaBonus: number
}

export type CategoryConfigs = Record<string, CategoryPricingConfig>

/** Which units a category-template change is written to. */
export type TemplateApplyScope = 'following' | 'available' | 'all' | 'none'

function parseMetaNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

export function categoryDefaults(
  cfg: CategoryPricingConfig,
  isCorner: boolean,
): { price: number; employeePrice: number; area: number } {
  const cornerMul = 1 + cfg.cornerPremium / 100
  return {
    price: isCorner ? cfg.basePrice * cornerMul : cfg.basePrice,
    employeePrice: isCorner ? cfg.baseEmployeePrice * cornerMul : cfg.baseEmployeePrice,
    area: isCorner ? cfg.baseArea + cfg.cornerAreaBonus : cfg.baseArea,
  }
}

function plotCategoryAndCorner(map: MapData, plot: Plot): { cat: string | undefined; isCorner: boolean } {
  const mapBlock = map.blocks.find((b) => b.id === plot.blockId)
  return {
    cat: resolvePlotCategory(plot, mapBlock, effectiveBlockLabel(map, plot.blockId)),
    isCorner: resolvePlotUnitType(plot, mapBlock) === 'ركن',
  }
}

/** Fills missing price/area from category rules without overwriting plot-specific values (display only). */
export function enrichMapDataFromCategoryConfigs(map: MapData, configs: CategoryConfigs): MapData {
  return {
    ...map,
    plots: map.plots.map((plot) => {
      const { cat, isCorner } = plotCategoryAndCorner(map, plot)
      if (!cat || !configs[cat]) return plot
      const meta = { ...(plot.meta ?? {}) } as Record<string, unknown>
      const defaults = categoryDefaults(configs[cat], isCorner)
      return {
        ...plot,
        meta: {
          ...meta,
          price: parseMetaNum(meta.price) ?? defaults.price,
          employeePrice: parseMetaNum(meta.employeePrice) ?? defaults.employeePrice,
          area: parseMetaNum(meta.area) ?? defaults.area,
        },
      }
    }),
  }
}

const TEMPLATE_FIELDS = ['price', 'employeePrice', 'area'] as const

/** Values within 1 IQD / 1 m² count as equal (corner prices are computed with a float multiplier). */
function sameValue(a: number | null, b: number | null): boolean {
  return a != null && b != null && Math.abs(a - b) < 1
}

/**
 * Writes category template values to units. Scope:
 *   following — per field, only where the unit still holds the previous template value
 *               (fields an admin set by hand on that unit are kept)
 *   available — every field of available units
 *   all       — every field of every unit in the category
 *   none      — nothing (template saved for later use only)
 * `onlyIds` restricts to a selection. Returns the new map and the ids that changed.
 */
export function applyCategoryTemplates(
  map: MapData,
  next: CategoryConfigs,
  prev: CategoryConfigs,
  scope: TemplateApplyScope,
  onlyIds?: ReadonlySet<string>,
): { map: MapData; changedIds: string[] } {
  const changedIds: string[] = []
  if (scope === 'none') return { map, changedIds }
  const plots = map.plots.map((plot) => {
    if (onlyIds && !onlyIds.has(plot.id)) return plot
    if (scope === 'available' && plot.status !== 'available') return plot
    const { cat, isCorner } = plotCategoryAndCorner(map, plot)
    if (!cat || !next[cat]) return plot
    const meta = { ...(plot.meta ?? {}) } as Record<string, unknown>
    const want = categoryDefaults(next[cat], isCorner)
    const old = prev[cat] ? categoryDefaults(prev[cat], isCorner) : null
    let changed = false
    for (const f of TEMPLATE_FIELDS) {
      const cur = parseMetaNum(meta[f])
      const follows = cur == null || (old != null && sameValue(cur, old[f]))
      if (scope === 'following' && !follows) continue
      if (sameValue(cur, want[f])) continue
      meta[f] = want[f]
      changed = true
    }
    if (!changed) return plot
    changedIds.push(plot.id)
    return { ...plot, meta }
  })
  return { map: changedIds.length ? { ...map, plots } : map, changedIds }
}

/** Block title as shown on the map: marker label wins, then persisted `block.label`. */
export function effectiveBlockLabel(map: MapData, blockId: string): string {
  const b = map.blocks.find((x) => x.id === blockId)
  const marker = map.labels.find((l) => l.id === `blk-marker-${blockId}`)
  const fromMarker = marker?.text?.trim()
  if (fromMarker) return fromMarker
  if (b) return (b.label || b.id).trim()
  if (blockId === 'custom') return 'مخصص'
  return blockId
}

function firstLatinClassificationLetter(label: string): string | undefined {
  const m = label.trim().match(/^([A-Za-z])/)
  return m ? m[1]!.toUpperCase() : undefined
}

function normalizeCategory(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim().toUpperCase() : undefined
}

/** Category when inserting a new plot: same rules as existing plots, with empty meta. */
export function categoryForNewPlotInBlock(
  map: MapData,
  mapBlock: MapBlock,
  blockId: string,
): string | undefined {
  const display = effectiveBlockLabel(map, blockId)
  return resolvePlotCategory({ meta: {} } as Plot, mapBlock, display)
}

/** Category: per-unit admin override, then block classification / title letter, then legacy plot meta. */
export function resolvePlotCategory(
  plot: Plot,
  mapBlock: MapBlock | undefined,
  blockDisplayLabel: string,
): string | undefined {
  const meta = (plot.meta ?? {}) as Record<string, unknown>
  return (
    normalizeCategory(meta.categoryOverride) ??
    normalizeCategory(mapBlock?.classification) ??
    firstLatinClassificationLetter(blockDisplayLabel) ??
    normalizeCategory(meta.category)
  )
}

/** Matches on-map label + block title, e.g. "A6-23" for block A6 and unit text "23". */
export function formatPropertyCode(map: MapData, plot: Plot): string {
  const num = (plot.number ?? '').trim()
  const mapBlock = map.blocks.find((b) => b.id === plot.blockId)
  if (!mapBlock) {
    return num || plot.id
  }
  const blockTitle = effectiveBlockLabel(map, plot.blockId)
  if (!num) return blockTitle
  return `${blockTitle}-${num}`
}

export function plotToLegacyUnit(plot: Plot, map: MapData, mapBlock: MapBlock | undefined): Unit {
  const meta = (plot.meta ?? {}) as Record<string, unknown>
  const blockDisplay = effectiveBlockLabel(map, plot.blockId)
  const category = resolvePlotCategory(plot, mapBlock, blockDisplay)

  return {
    id: plot.id,
    block: blockDisplay,
    propertyCode: formatPropertyCode(map, plot),
    number: plot.number,
    status: plot.status as UnitStatus,
    price: typeof meta.price === 'number' ? meta.price : undefined,
    employeePrice: typeof meta.employeePrice === 'number' ? meta.employeePrice : undefined,
    area: typeof meta.area === 'number' ? meta.area : undefined,
    unitType: resolvePlotUnitType(plot, mapBlock),
    unitTypeOverride:
      meta.unitTypeOverride === 'ركن' || meta.unitTypeOverride === 'عادي' ? meta.unitTypeOverride : undefined,
    category,
    categoryOverride: normalizeCategory(meta.categoryOverride),
    images: Array.isArray(meta.images) ? (meta.images as unknown[]).filter((x): x is string => typeof x === 'string') : undefined,
    customerName: typeof meta.customerName === 'string' ? meta.customerName : undefined,
    note: typeof meta.note === 'string' ? meta.note : undefined,
    reservedAt: typeof meta.reservedAt === 'string' ? meta.reservedAt : undefined,
    reservedUntil: typeof meta.reservedUntil === 'string' ? meta.reservedUntil : undefined,
  }
}

function boundsOfPlots(plots: Plot[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of plots) {
    const bb = polygonBounds(p.polygon)
    minX = Math.min(minX, bb.minX)
    minY = Math.min(minY, bb.minY)
    maxX = Math.max(maxX, bb.maxX)
    maxY = Math.max(maxY, bb.maxY)
  }
  return { minX, minY, maxX, maxY }
}

/** Dashboard `Block[]` derived from vector map data (single source of truth). */
export function legacyBlocksFromMapData(map: MapData): Block[] {
  const registeredIds = new Set(map.blocks.map((b) => b.id))

  const fromRegistered = map.blocks.map((b) => {
    const bb = polygonBounds(b.polygon)
    const plots = map.plots.filter((p) => p.blockId === b.id)
    const units: Unit[] = plots.map((p) => plotToLegacyUnit(p, map, b))
    const tg = toolbarGridDimensions(b)
    return {
      id: b.id,
      name: effectiveBlockLabel(map, b.id),
      units,
      layout: {
        x: bb.minX,
        y: bb.minY,
        width: Math.max(0, bb.maxX - bb.minX),
        height: Math.max(0, bb.maxY - bb.minY),
        cols: tg.cols,
        rows: tg.rows,
      },
    }
  })

  const orphanPlots = map.plots.filter((p) => !registeredIds.has(p.blockId))
  if (orphanPlots.length === 0) return fromRegistered

  const bb = boundsOfPlots(orphanPlots)
  return [
    ...fromRegistered,
    {
      id: '__orphan__',
      name: 'وحدات خارج الكتل',
      units: orphanPlots.map((p) => plotToLegacyUnit(p, map, undefined)),
      layout: {
        x: bb.minX,
        y: bb.minY,
        width: Math.max(0, bb.maxX - bb.minX),
        height: Math.max(0, bb.maxY - bb.minY),
        cols: 1,
        rows: 1,
      },
    },
  ]
}
