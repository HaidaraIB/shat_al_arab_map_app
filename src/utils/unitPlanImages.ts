import type { ZonePublicSettings } from '../lib/zoneSettings'

/** Built-in plan files shipped in `public/` (A1.png, AN1.png …) — last fallback. */
export function staticCategoryImages(category: string, corner: boolean): string[] {
  const prefix = corner ? `${category}N` : category
  return [1, 2, 3].map((n) => `/${prefix}${n}.png`)
}

/** Images for one category + type: admin-set defaults, else the shipped files. */
export function categoryPlanImages(
  category: string,
  corner: boolean,
  settings?: ZonePublicSettings | null,
): string[] {
  const set = settings?.categoryImages[category]
  const list = corner ? set?.corner : set?.normal
  return list && list.length ? list : staticCategoryImages(category, corner)
}

/** Unit's own images → category defaults (admin-set) → shipped static files. */
export function getUnitPlanImageUrls(
  unit: { category?: string; unitType?: 'ركن' | 'عادي'; images?: string[] },
  settings?: ZonePublicSettings | null,
): string[] | null {
  if (unit.images && unit.images.length) return unit.images
  if (!unit.category) return null
  return categoryPlanImages(unit.category, unit.unitType === 'ركن', settings)
}
