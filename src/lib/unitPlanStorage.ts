import { getSupabase } from './supabase'
import { staticCategoryImages } from '../utils/unitPlanImages'

const BUCKET = 'unit-plans'
const FOLDER = 'library'

export type LibraryImage = { url: string; name: string; path: string | null }

/** Shipped plan files in `public/`, always offered in the library. */
export function builtInImages(): LibraryImage[] {
  return ['A', 'B', 'C'].flatMap((c) =>
    [false, true].flatMap((corner) =>
      staticCategoryImages(c, corner).map((url) => ({ url, name: url.slice(1), path: null })),
    ),
  )
}

export async function uploadUnitPlanImage(file: File): Promise<{ url: string | null; error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { url: null, error: 'Cloud backend is not configured' }
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '')
  const path = `${FOLDER}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    cacheControl: '31536000',
    contentType: file.type || undefined,
    upsert: false,
  })
  if (error) return { url: null, error: error.message }
  return { url: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, error: null }
}

export async function listUnitPlanLibrary(): Promise<{ images: LibraryImage[]; error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { images: [], error: null }
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .list(FOLDER, { limit: 1000, sortBy: { column: 'created_at', order: 'desc' } })
  if (error) return { images: [], error: error.message }
  const images = (data ?? [])
    .filter((f) => f.id && !f.name.startsWith('.'))
    .map((f) => {
      const path = `${FOLDER}/${f.name}`
      return { url: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, name: f.name, path }
    })
  return { images, error: null }
}

export async function deleteUnitPlanImage(path: string): Promise<{ error: string | null }> {
  const supabase = getSupabase()
  if (!supabase) return { error: 'Cloud backend is not configured' }
  const { error } = await supabase.storage.from(BUCKET).remove([path])
  return { error: error?.message ?? null }
}
