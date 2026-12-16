import { create } from 'zustand'

/** Zone id = `maps.id`. Built-in zones ship a seed file; admin-created zones start empty. */
export type MapZoneId = string

export type MapZoneConfig = {
  id: MapZoneId
  labelAr: string
  titleAr: string
  /** Seed design in `public/` (built-in zones only). */
  publicFile?: string
  sortOrder: number
}

export const MAP_ZONES: readonly MapZoneConfig[] = [
  { id: 'default', labelAr: 'الزون الأول', titleAr: 'مخطط الزون الأول', publicFile: 'map-default.json', sortOrder: 0 },
  { id: 'zone3', labelAr: 'الزون الثالث', titleAr: 'مخطط الزون الثالث', publicFile: 'map-zone3.json', sortOrder: 1 },
] as const

export function isBuiltInZone(id: MapZoneId): boolean {
  return MAP_ZONES.some((z) => z.id === id)
}

/** Zone list as loaded from `maps` (falls back to the built-ins until loaded). */
export const useZonesStore = create<{ zones: MapZoneConfig[]; setZones: (z: MapZoneConfig[]) => void }>((set) => ({
  zones: [...MAP_ZONES],
  setZones: (zones) => set({ zones }),
}))

export function zoneFromRow(row: { id: string; label: string | null; sort_order: number }): MapZoneConfig {
  const builtIn = MAP_ZONES.find((z) => z.id === row.id)
  const labelAr = row.label?.trim() || builtIn?.labelAr || row.id
  return { id: row.id, labelAr, titleAr: `مخطط ${labelAr}`, publicFile: builtIn?.publicFile, sortOrder: row.sort_order }
}

export function getZoneConfig(mapId: MapZoneId): MapZoneConfig {
  return (
    useZonesStore.getState().zones.find((z) => z.id === mapId) ??
    MAP_ZONES.find((z) => z.id === mapId) ?? { id: mapId, labelAr: mapId, titleAr: `مخطط ${mapId}`, sortOrder: 99 }
  )
}
