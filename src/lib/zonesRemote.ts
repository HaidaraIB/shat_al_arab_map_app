import { getSupabase } from './supabase'
import { isBuiltInZone, MAP_ZONES, useZonesStore, zoneFromRow, type MapZoneConfig } from '../config/zones'

export async function loadZones(): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: null }
  const { data, error } = await supabase.from('maps').select('id, label, sort_order').order('sort_order').order('id')
  if (error) return { error: error.message }
  const zones: MapZoneConfig[] = (data ?? []).map(zoneFromRow)
  // Built-in zones stay available even before their row exists (first publish creates it).
  for (const b of MAP_ZONES) if (!zones.some((z) => z.id === b.id)) zones.push({ ...b })
  zones.sort((a, b) => a.sortOrder - b.sortOrder)
  useZonesStore.getState().setZones(zones)
  return { error: null }
}

export async function createZone(label: string): Promise<{ id: string | null; error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { id: null, error: 'Cloud backend is not configured' }
  const id = `zone-${Date.now().toString(36)}`
  const maxOrder = Math.max(0, ...useZonesStore.getState().zones.map((z) => z.sortOrder))
  const { error } = await supabase.from('maps').insert({
    id,
    name: id,
    label: label.trim(),
    sort_order: maxOrder + 1,
    data: { meta: { name: label.trim(), width: 1600, height: 1100, version: 1 }, plots: [], roads: [], blocks: [], facilities: [], labels: [] },
  })
  if (error) return { id: null, error: error.message }
  const r = await loadZones()
  return { id, error: r.error }
}

export async function updateZone(id: string, patch: { label?: string; sort_order?: number }): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  // Built-in zones may not have a row yet (never published): upsert keeps their design untouched otherwise.
  const { data: existing } = await supabase.from('maps').select('id').eq('id', id).maybeSingle()
  const { error } = existing
    ? await supabase.from('maps').update(patch).eq('id', id)
    : await supabase.from('maps').insert({ id, name: id, data: {}, ...patch })
  if (error) return { error: error.message }
  return loadZones()
}

/** Deletes an admin-created zone; refuses while any unit is sold or held. */
export async function deleteZone(id: string): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  if (isBuiltInZone(id)) return { error: 'لا يمكن حذف الزونات الأساسية.' }
  const { count, error: countErr } = await supabase
    .from('plot_state')
    .select('plot_id', { count: 'exact', head: true })
    .eq('map_id', id)
    .neq('status', 'available')
  if (countErr) return { error: countErr.message }
  if ((count ?? 0) > 0) return { error: `يوجد ${count} وحدة محجوزة أو مباعة في هذا الزون — ألغِ حجزها أولًا.` }
  for (const table of ['plot_state', 'zone_settings', 'zone_public_settings'] as const) {
    const { error } = await supabase.from(table).delete().eq('map_id', id)
    if (error) return { error: error.message }
  }
  const { error } = await supabase.from('maps').delete().eq('id', id)
  if (error) return { error: error.message }
  return loadZones()
}
