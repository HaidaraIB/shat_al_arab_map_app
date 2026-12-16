import type { MapData } from '../types/map'
import type { CategoryConfigs, CategoryPricingConfig } from '../utils/legacyBlocksFromMap'
import { resolvePlotCategory, effectiveBlockLabel } from '../utils/legacyBlocksFromMap'
import { resolvePlotUnitType } from '../utils/plotCornerDetection'
import { getSupabase } from './supabase'

/** Admin-only zone settings (`zone_settings.data`). */
export type ZoneSettings = {
  categories: CategoryConfigs
  /** Default initial-reservation length (hours) preselected in the booking form. */
  reservationHours: number
  /** Duration buttons offered when booking. */
  reservationOptions: number[]
  /** Manual override of the dashboard collection rate; null = computed. */
  collectionRate: number | null
}

export type CategoryImages = { normal: string[]; corner: string[] }

/** Staff-readable zone settings (`zone_public_settings.data`). */
export type ZonePublicSettings = {
  categoryImages: Record<string, CategoryImages>
}

export const DEFAULT_CATEGORY_CONFIG: CategoryPricingConfig = {
  basePrice: 200000000,
  baseEmployeePrice: 200000000,
  baseArea: 200,
  cornerPremium: 15,
  cornerAreaBonus: 20,
}

export const DEFAULT_CATEGORIES: CategoryConfigs = {
  A: { basePrice: 250000000, baseEmployeePrice: 250000000, baseArea: 200, cornerPremium: 15, cornerAreaBonus: 20 },
  B: { basePrice: 220000000, baseEmployeePrice: 220000000, baseArea: 200, cornerPremium: 15, cornerAreaBonus: 20 },
  C: { basePrice: 180000000, baseEmployeePrice: 180000000, baseArea: 200, cornerPremium: 15, cornerAreaBonus: 20 },
}

export function defaultZoneSettings(): ZoneSettings {
  return {
    categories: cloneCategories(DEFAULT_CATEGORIES),
    reservationHours: 24,
    reservationOptions: [24, 48, 72],
    collectionRate: null,
  }
}

export function cloneCategories(c: CategoryConfigs): CategoryConfigs {
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { ...v }]))
}

export function cloneZoneSettings(s: ZoneSettings): ZoneSettings {
  return { ...s, categories: cloneCategories(s.categories), reservationOptions: [...s.reservationOptions] }
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function parseCategory(raw: unknown): CategoryPricingConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const basePrice = num(o.basePrice)
  const baseArea = num(o.baseArea)
  if (basePrice == null || baseArea == null) return null
  return {
    basePrice,
    baseEmployeePrice: num(o.baseEmployeePrice) ?? basePrice,
    baseArea,
    cornerPremium: num(o.cornerPremium) ?? 0,
    cornerAreaBonus: num(o.cornerAreaBonus) ?? 0,
  }
}

function parseCategories(raw: unknown): CategoryConfigs | null {
  if (!raw || typeof raw !== 'object') return null
  const out: CategoryConfigs = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const c = parseCategory(v)
    if (c) out[k.trim().toUpperCase()] = c
  }
  return Object.keys(out).length ? out : null
}

/** Tolerant parse of a stored settings document; missing fields get defaults. */
export function parseZoneSettings(raw: unknown): ZoneSettings {
  const d = defaultZoneSettings()
  if (!raw || typeof raw !== 'object') return d
  const o = raw as Record<string, unknown>
  const options = Array.isArray(o.reservationOptions)
    ? (o.reservationOptions as unknown[]).map(num).filter((n): n is number => n != null && n > 0)
    : []
  return {
    categories: parseCategories(o.categories) ?? d.categories,
    reservationHours: num(o.reservationHours) ?? d.reservationHours,
    reservationOptions: options.length ? options : d.reservationOptions,
    collectionRate: num(o.collectionRate),
  }
}

export function parseZonePublicSettings(raw: unknown): ZonePublicSettings {
  const out: ZonePublicSettings = { categoryImages: {} }
  const imgs = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).categoryImages : null
  if (!imgs || typeof imgs !== 'object') return out
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [])
  for (const [k, v] of Object.entries(imgs as Record<string, unknown>)) {
    const o = (v ?? {}) as Record<string, unknown>
    out.categoryImages[k] = { normal: strs(o.normal), corner: strs(o.corner) }
  }
  return out
}

export async function fetchZoneSettings(mapId: string): Promise<{
  settings: ZoneSettings | null
  error: string | null
}> {
  const supabase = getSupabase()
  if (!supabase) return { settings: null, error: null }
  const { data, error } = await supabase.from('zone_settings').select('data').eq('map_id', mapId).maybeSingle()
  if (error) return { settings: null, error: error.message }
  return { settings: data ? parseZoneSettings(data.data) : null, error: null }
}

export async function saveZoneSettings(mapId: string, settings: ZoneSettings): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  const { error } = await supabase
    .from('zone_settings')
    .upsert({ map_id: mapId, data: settings as unknown as Record<string, unknown> })
  return { error: error?.message ?? null }
}

export async function fetchZonePublicSettings(mapId: string): Promise<ZonePublicSettings> {
  const supabase = getSupabase()
  if (!supabase) return { categoryImages: {} }
  const { data, error } = await supabase.from('zone_public_settings').select('data').eq('map_id', mapId).maybeSingle()
  if (error) console.warn('[zone_public_settings]', error.message)
  return parseZonePublicSettings(data?.data)
}

export async function saveZonePublicSettings(mapId: string, s: ZonePublicSettings): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  const { error } = await supabase
    .from('zone_public_settings')
    .upsert({ map_id: mapId, data: s as unknown as Record<string, unknown> })
  return { error: error?.message ?? null }
}

// ── One-time migration from the old per-browser storage ─────────────────────

function readLocalJson(key: string): unknown {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

/** Settings this browser held before they moved to the server (null if none). */
export function legacyLocalZoneSettings(mapId: string): ZoneSettings | null {
  const cats =
    parseCategories(readLocalJson(`shat_al_arab_category_configs_${mapId}_v1`)) ??
    (mapId === 'default' ? parseCategories(readLocalJson('shat_al_arab_category_configs_v1')) : null)
  const prefs = readLocalJson(`shat_al_arab_zone_prefs_${mapId}_v1`) as Record<string, unknown> | null
  if (!cats && !prefs) return null
  const d = defaultZoneSettings()
  return {
    ...d,
    categories: cats ?? d.categories,
    reservationHours: num(prefs?.reservationDuration) ?? d.reservationHours,
    collectionRate: num(prefs?.manualCollectionRate),
  }
}

/** Reads category templates back from current unit values (normal + corner unit per category). */
export function deriveCategoriesFromMap(map: MapData, base: CategoryConfigs = DEFAULT_CATEGORIES): CategoryConfigs {
  const out = cloneCategories(base)
  const byCat = new Map<string, { normal?: Record<string, unknown>; corner?: Record<string, unknown> }>()
  for (const p of map.plots) {
    const block = map.blocks.find((b) => b.id === p.blockId)
    const cat = resolvePlotCategory(p, block, effectiveBlockLabel(map, p.blockId))
    if (!cat) continue
    const slot = byCat.get(cat) ?? {}
    const isCorner = resolvePlotUnitType(p, block) === 'ركن'
    if (isCorner) slot.corner ??= (p.meta ?? {}) as Record<string, unknown>
    else slot.normal ??= (p.meta ?? {}) as Record<string, unknown>
    byCat.set(cat, slot)
  }
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
  for (const [cat, { normal, corner }] of byCat) {
    const cfg = { ...(out[cat] ?? DEFAULT_CATEGORY_CONFIG) }
    if (normal) {
      cfg.basePrice = n(normal.price) ?? cfg.basePrice
      cfg.baseEmployeePrice = n(normal.employeePrice) ?? cfg.baseEmployeePrice
      cfg.baseArea = n(normal.area) ?? cfg.baseArea
    }
    const cp = n(corner?.price)
    if (cp != null && cfg.basePrice > 0) cfg.cornerPremium = Math.round((cp / cfg.basePrice - 1) * 10000) / 100
    const ca = n(corner?.area)
    if (ca != null) cfg.cornerAreaBonus = Math.round(ca - cfg.baseArea)
    out[cat] = cfg
  }
  return out
}
