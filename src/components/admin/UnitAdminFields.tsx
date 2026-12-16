import React, { useEffect, useMemo, useState } from 'react'
import { Save } from 'lucide-react'
import type { Unit } from '../../types'
import { UnitStatus } from '../../types'
import type { PlotStateWrite } from '../../utils/mapSupabaseSync'
import { useMapStore } from '../../store/mapStore'
import { effectiveBlockLabel, resolvePlotCategory } from '../../utils/legacyBlocksFromMap'
import { resolvePlotUnitType } from '../../utils/plotCornerDetection'
import { categoryPlanImages } from '../../utils/unitPlanImages'
import type { ZonePublicSettings } from '../../lib/zoneSettings'
import { persistPlotChanges, withMeta } from '../../lib/unitWrites'
import { useToast } from '../ui/Toast'
import { LoadingSpinner } from '../ui/LoadingIndicator'
import { ImagePicker } from './ImagePicker'

type Props = {
  unit: Unit
  mapId: string
  categories: string[]
  publicSettings: ZonePublicSettings | null
}

type Draft = {
  price: string
  employeePrice: string
  area: string
  category: string
  unitType: '' | 'ركن' | 'عادي'
  images: string[]
  customerName: string
  note: string
  reservedUntil: string
}

/** `datetime-local` wants local time without zone. */
function toLocalInput(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const off = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - off).toISOString().slice(0, 16)
}

function draftFromUnit(u: Unit): Draft {
  return {
    price: u.price != null ? String(u.price) : '',
    employeePrice: u.employeePrice != null ? String(u.employeePrice) : '',
    area: u.area != null ? String(u.area) : '',
    category: u.categoryOverride ?? '',
    unitType: u.unitTypeOverride ?? '',
    images: u.images ?? [],
    customerName: u.customerName ?? '',
    note: u.note ?? '',
    reservedUntil: toLocalInput(u.reservedUntil),
  }
}

const inputCls =
  'w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-black text-sm text-slate-800 outline-none focus:ring-2 focus:ring-primary/20'
const labelCls = 'text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1.5'

/** Admin-only editor for every per-unit field; saves only what changed, in one request. */
export function UnitAdminFields({ unit, mapId, categories, publicSettings }: Props) {
  const toast = useToast()
  const map = useMapStore((s) => s.map)
  const [draft, setDraft] = useState(() => draftFromUnit(unit))
  const [saving, setSaving] = useState(false)
  const base = useMemo(() => draftFromUnit(unit), [unit])
  // Unit objects are rebuilt on every realtime change of any plot; reset only when this unit's values change.
  const baseKey = JSON.stringify(base)
  useEffect(() => setDraft(base), [baseKey])

  // What the unit falls back to without overrides.
  const auto = useMemo(() => {
    const plot = map.plots.find((p) => p.id === unit.id)
    if (!plot) return { category: undefined as string | undefined, unitType: 'عادي' as const }
    const block = map.blocks.find((b) => b.id === plot.blockId)
    const bare = withMeta(plot, { categoryOverride: undefined, unitTypeOverride: undefined })
    return {
      category: resolvePlotCategory(bare, block, effectiveBlockLabel(map, plot.blockId)),
      unitType: resolvePlotUnitType(bare, block),
    }
  }, [map, unit.id])

  const effCategory = draft.category || auto.category
  const effCorner = (draft.unitType || auto.unitType) === 'ركن'
  const inheritedImages = effCategory ? categoryPlanImages(effCategory, effCorner, publicSettings) : []
  const booked = unit.status !== UnitStatus.AVAILABLE
  const categoryOptions = Array.from(new Set([...categories, ...(draft.category ? [draft.category] : [])]))

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }))
  const changed = (k: keyof Draft) => JSON.stringify(draft[k]) !== JSON.stringify(base[k])
  const dirty = (Object.keys(draft) as (keyof Draft)[]).some(changed)

  const extendHours = (h: number) => {
    const from = draft.reservedUntil ? new Date(draft.reservedUntil) : new Date()
    const start = from.getTime() < Date.now() ? new Date() : from
    set('reservedUntil', toLocalInput(new Date(start.getTime() + h * 3600000).toISOString()))
  }

  const save = async () => {
    const numOrUndef = (s: string) => (s.trim() === '' ? undefined : Number(s))
    for (const k of ['price', 'employeePrice', 'area'] as const) {
      const n = numOrUndef(draft[k])
      if (n !== undefined && (!Number.isFinite(n) || n < 0)) {
        toast.error('أدخل أرقامًا صحيحة للسعر والمساحة.')
        return
      }
    }
    const patch: Record<string, unknown> = {}
    const cols = new Set<keyof PlotStateWrite>()
    const add = (k: keyof Draft, metaKey: string, value: unknown, col: keyof PlotStateWrite) => {
      if (!changed(k)) return
      patch[metaKey] = value
      cols.add(col)
    }
    add('price', 'price', numOrUndef(draft.price), 'price')
    add('employeePrice', 'employeePrice', numOrUndef(draft.employeePrice), 'employee_price')
    add('area', 'area', numOrUndef(draft.area), 'area')
    add('category', 'categoryOverride', draft.category || undefined, 'category')
    add('unitType', 'unitTypeOverride', draft.unitType || undefined, 'unit_type')
    add('images', 'images', draft.images.length ? draft.images : undefined, 'images')
    if (booked) {
      add('customerName', 'customerName', draft.customerName.trim() || undefined, 'customer_name')
      add('note', 'note', draft.note.trim() || undefined, 'note')
      if (unit.status === UnitStatus.RESERVED) {
        add('reservedUntil', 'reservedUntil', draft.reservedUntil ? new Date(draft.reservedUntil).toISOString() : undefined, 'reserved_until')
      }
    }
    if (cols.size === 0) return
    setSaving(true)
    try {
      const { error } = await persistPlotChanges(mapId, [unit.id], (p) => withMeta(p, patch), [...cols])
      if (error) toast.error(`تعذر الحفظ على الخادم: ${error}`)
      else toast.success('تم حفظ بيانات الوحدة.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4 rounded-3xl border border-slate-200 p-5">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="ua-price">السعر الداخلي (IQD)</label>
          <input id="ua-price" type="number" step={1000} min={0} className={inputCls} value={draft.price} onChange={(e) => set('price', e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="ua-emp">سعر المندوب (IQD)</label>
          <input id="ua-emp" type="number" step={1000} min={0} className={`${inputCls} bg-emerald-50 border-emerald-100`} value={draft.employeePrice} onChange={(e) => set('employeePrice', e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="ua-area">المساحة (م²)</label>
          <input id="ua-area" type="number" min={0} className={inputCls} value={draft.area} onChange={(e) => set('area', e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="ua-cat">التصنيف</label>
          <select id="ua-cat" className={inputCls} value={draft.category} onChange={(e) => set('category', e.target.value)}>
            <option value="">تلقائي ({auto.category ? `تصنيف ${auto.category}` : 'غير محدد'})</option>
            {categoryOptions.map((c) => (
              <option key={c} value={c}>تصنيف {c}</option>
            ))}
          </select>
        </div>
        <div className="col-span-2">
          <label className={labelCls} htmlFor="ua-type">النوع</label>
          <select id="ua-type" className={inputCls} value={draft.unitType} onChange={(e) => set('unitType', e.target.value as Draft['unitType'])}>
            <option value="">تلقائي حسب موقعها في البلوك ({auto.unitType})</option>
            <option value="ركن">ركن</option>
            <option value="عادي">عادي</option>
          </select>
        </div>
      </div>

      <div>
        <span className={labelCls}>صور مخطط هذه الوحدة</span>
        <ImagePicker
          value={draft.images}
          onChange={(v) => set('images', v)}
          inherited={inheritedImages}
          inheritedLabel={effCategory ? `بدون صور خاصة تُعرض صور تصنيف ${effCategory} (${effCorner ? 'ركن' : 'عادي'}).` : undefined}
        />
      </div>

      {booked && (
        <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100">
          <div className="col-span-2">
            <label className={labelCls} htmlFor="ua-cust">اسم الحاجز</label>
            <input id="ua-cust" className={inputCls} value={draft.customerName} onChange={(e) => set('customerName', e.target.value)} />
          </div>
          <div className="col-span-2">
            <label className={labelCls} htmlFor="ua-note">الملاحظات</label>
            <textarea id="ua-note" className={`${inputCls} font-medium min-h-[70px]`} value={draft.note} onChange={(e) => set('note', e.target.value)} />
          </div>
          {unit.status === UnitStatus.RESERVED && (
            <div className="col-span-2">
              <label className={labelCls} htmlFor="ua-until">ينتهي الحجز المبدئي في</label>
              <div className="flex gap-2">
                <input id="ua-until" type="datetime-local" className={inputCls} value={draft.reservedUntil} onChange={(e) => set('reservedUntil', e.target.value)} />
                {[24, 48].map((h) => (
                  <button key={h} type="button" onClick={() => extendHours(h)} className="shrink-0 px-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-700 text-[11px] font-black">+{h}س</button>
                ))}
              </div>
              <p className="text-[10px] font-bold text-slate-400 mt-1">اتركه فارغًا ليبقى الحجز بلا انتهاء تلقائي.</p>
            </div>
          )}
        </div>
      )}

      <button type="button" onClick={() => void save()} disabled={!dirty || saving} className="w-full flex items-center justify-center gap-2 py-3 rounded-2xl bg-slate-900 text-white text-sm font-black disabled:opacity-30">
        {saving ? <LoadingSpinner size="sm" className="border-white/30 border-t-white" /> : <Save size={16} />} حفظ تعديلات الوحدة
      </button>
    </div>
  )
}
