import type { Plot } from '../types/map'
import { useMapStore } from '../store/mapStore'
import { isSupabaseConfigured } from './supabase'
import { upsertPlotColumnsRemote } from './mapRemote'
import { UNIT_COLUMNS, withMeta, type UnitColumns } from '../utils/mapSupabaseSync'

export { UNIT_COLUMNS, withMeta }

function replacePlots(byId: Map<string, Plot>) {
  useMapStore.setState((s) => ({
    map: { ...s.map, plots: s.map.plots.map((p) => byId.get(p.id) ?? p) },
  }))
}

/**
 * Optimistically applies `makeNext` to each plot, then writes only `columns` to the server
 * in one request. On failure every touched plot is restored. `makeNext` returning null skips a plot.
 */
export async function persistPlotChanges(
  mapId: string,
  ids: readonly string[],
  makeNext: (plot: Plot) => Plot | null,
  columns: UnitColumns,
): Promise<{ error: string | null; count: number }> {
  const idSet = new Set(ids)
  const prev = new Map<string, Plot>()
  const next = new Map<string, Plot>()
  for (const p of useMapStore.getState().map.plots) {
    if (!idSet.has(p.id)) continue
    const n = makeNext(p)
    if (!n) continue
    prev.set(p.id, p)
    next.set(p.id, n)
  }
  if (next.size === 0) return { error: null, count: 0 }
  replacePlots(next)
  if (!isSupabaseConfigured()) return { error: null, count: next.size }
  const { error } = await upsertPlotColumnsRemote([...next.values()], mapId, columns)
  if (error) {
    replacePlots(prev)
    return { error, count: 0 }
  }
  return { error: null, count: next.size }
}
