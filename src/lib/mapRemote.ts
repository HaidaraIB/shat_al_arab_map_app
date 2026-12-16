import type { RealtimeChannel } from '@supabase/supabase-js'
import type { MapData, Plot } from '../types/map'
import type { MapZoneId } from '../config/zones'
import { getZoneConfig } from '../config/zones'
import { publicMapUrlForFile } from '../config/publicMap'
import { getSupabase } from './supabase'
import type { Database } from './database.types'
import {
  mapDataForDesignStorage,
  mergePlotStateIntoMap,
  plotStateRowsFromMap,
  plotToRemotePatch,
  type PlotStateRow,
  type PlotStateWrite,
} from '../utils/mapSupabaseSync'

let plotChannel: RealtimeChannel | null = null
let previewMode = false
/** Admins read full `plot_state`; sales read the masked `plot_public` mirror (RLS enforces this). */
let viewerIsAdmin = false

export function setPlotStateViewerIsAdmin(on: boolean) {
  viewerIsAdmin = on
}

type PlotPublicRow = Database['public']['Tables']['plot_public']['Row']

function plotStateRowFromPublic(r: PlotPublicRow): PlotStateRow {
  return {
    ...r,
    price: null,
    customer_name: null,
    note: null,
    reserved_at: null,
    reserved_until: null,
    updated_by: null,
  }
}

export function setPlotRealtimePreviewMode(on: boolean) {
  previewMode = on
}

export function getPlotRealtimePreviewMode(): boolean {
  return previewMode
}

function cloneMap(m: MapData): MapData {
  return JSON.parse(JSON.stringify(m)) as MapData
}

export async function fetchRemoteMapBundle(mapId: MapZoneId): Promise<{
  design: MapData | null
  plotStates: PlotStateRow[]
  error: string | null
}> {
  const supabase = getSupabase()
  if (!supabase) return { design: null, plotStates: [], error: null }

  const { data: mapRow, error: mapErr } = await supabase.from('maps').select('data').eq('id', mapId).maybeSingle()

  if (mapErr) return { design: null, plotStates: [], error: mapErr.message }

  let plotStates: PlotStateRow[]
  if (viewerIsAdmin) {
    const { data, error } = await supabase.from('plot_state').select('*').eq('map_id', mapId)
    if (error) return { design: null, plotStates: [], error: error.message }
    plotStates = (data ?? []) as PlotStateRow[]
  } else {
    const { data, error } = await supabase.from('plot_public').select('*').eq('map_id', mapId)
    if (error) return { design: null, plotStates: [], error: error.message }
    plotStates = ((data ?? []) as PlotPublicRow[]).map(plotStateRowFromPublic)
  }

  // A row without a plots array (e.g. created only to store a zone label) falls back to the seed file.
  const design = Array.isArray((mapRow?.data as { plots?: unknown } | undefined)?.plots)
    ? (mapRow!.data as unknown as MapData)
    : null
  return { design, plotStates, error: null }
}

export function mergeDesignAndPlotStates(design: MapData, plotStates: PlotStateRow[]): MapData {
  return mergePlotStateIntoMap(cloneMap(design), plotStates)
}

export async function publishDesignRemote(map: MapData, mapId: MapZoneId): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  const payload = mapDataForDesignStorage(map)
  const { error } = await supabase.from('maps').upsert({
    id: mapId,
    name: mapId,
    data: payload as unknown as Record<string, unknown>,
    updated_at: new Date().toISOString(),
  })
  return { error: error?.message ?? null }
}

export async function reseedPlotStateRemote(map: MapData, mapId: MapZoneId): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  const rows = plotStateRowsFromMap(map, mapId)
  const { error } = await supabase.from('plot_state').upsert(rows, { onConflict: 'map_id,plot_id' })
  return { error: error?.message ?? null }
}

/**
 * Writes only the listed columns for the given plots, so fields another admin changed
 * concurrently (e.g. status while we bulk-edit prices) are not overwritten.
 */
export async function upsertPlotColumnsRemote(
  plots: Plot[],
  mapId: MapZoneId,
  columns: readonly (keyof PlotStateWrite)[],
): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  if (plots.length === 0) return { error: null }
  const rows = plots.map((p) => {
    const full = plotToRemotePatch(p, mapId)
    const row: Partial<PlotStateWrite> & Pick<PlotStateWrite, 'map_id' | 'plot_id'> = { map_id: full.map_id, plot_id: full.plot_id }
    for (const c of columns) (row as Record<string, unknown>)[c] = full[c]
    return row
  })
  const { error } = await supabase.from('plot_state').upsert(rows, { onConflict: 'map_id,plot_id' })
  return { error: error?.message ?? null }
}

export function subscribePlotStateRealtime(
  onRow: (row: PlotStateRow) => void,
  mapId: MapZoneId,
): () => void {
  const supabase = getSupabase()
  if (!supabase) return () => {}

  if (plotChannel) {
    void supabase.removeChannel(plotChannel)
    plotChannel = null
  }

  plotChannel = supabase
    .channel(`plot_state_changes_${mapId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: viewerIsAdmin ? 'plot_state' : 'plot_public' },
      (payload) => {
        if (previewMode) return
        const raw = payload.new as PlotStateRow | PlotPublicRow | undefined
        if (raw && typeof raw.plot_id === 'string' && raw.map_id === mapId) {
          onRow(viewerIsAdmin ? (raw as PlotStateRow) : plotStateRowFromPublic(raw as PlotPublicRow))
        }
      },
    )
    .subscribe()

  return () => {
    if (plotChannel && supabase) {
      void supabase.removeChannel(plotChannel)
      plotChannel = null
    }
  }
}

export async function fetchSeedMapFromPublic(mapId: MapZoneId): Promise<MapData | null> {
  const zone = getZoneConfig(mapId)
  if (!zone.publicFile) return null // admin-created zone: no seed file
  try {
    const res = await fetch(publicMapUrlForFile(zone.publicFile), { cache: 'no-store' })
    if (!res.ok) return null
    return (await res.json()) as MapData
  } catch {
    return null
  }
}
