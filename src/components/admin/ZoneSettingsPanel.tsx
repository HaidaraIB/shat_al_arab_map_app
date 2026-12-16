import React, { useState } from 'react'
import { AlertTriangle, Plus, RotateCcw, Save, Trash2, Undo2 } from 'lucide-react'
import type { CategoryPricingConfig } from '../../utils/legacyBlocksFromMap'
import {
  DEFAULT_CATEGORIES,
  DEFAULT_CATEGORY_CONFIG,
  cloneCategories,
  type ZonePublicSettings,
  type ZoneSettings,
} from '../../lib/zoneSettings'
import { staticCategoryImages } from '../../utils/unitPlanImages'
import { LoadingIndicator, LoadingSpinner } from '../ui/LoadingIndicator'
import { useToast } from '../ui/Toast'
import { ImagePicker } from './ImagePicker'

type Props = {
  zoneLabel: string
  /** false while loading or when loading failed (saving is blocked). */
  loaded: boolean
  /** true only when loading actually failed; false + !loaded means still loading. */
  loadFailed: boolean
  onServer: boolean
  draft: ZoneSettings
  setDraft: React.Dispatch<React.SetStateAction<ZoneSettings>>
  draftPublic: ZonePublicSettings
  setDraftPublic: React.Dispatch<React.SetStateAction<ZonePublicSettings>>
  dirty: boolean
  saving: boolean
  onSave: () => void
  onDiscard: () => void
  /** Extra admin sections (e.g. zone management). */
  children?: React.ReactNode
}

const CATEGORY_FIELDS: { key: keyof CategoryPricingConfig; label: string; step?: number; tone?: string }[] = [
  { key: 'basePrice', label: 'السعر الداخلي الأساسي (IQD)', step: 1000 },
  { key: 'baseEmployeePrice', label: 'سعر المندوب الأساسي (IQD)', step: 1000, tone: 'bg-emerald-50 border-emerald-100 text-emerald-800' },
  { key: 'baseArea', label: 'المساحة (م²)' },
  { key: 'cornerPremium', label: 'زيادة سعر الركن (%)' },
  { key: 'cornerAreaBonus', label: 'زيادة مساحة الركن (م²)' },
]

const inputCls = 'w-full bg-slate-50 border border-slate-100 rounded-xl px-4 py-2 font-black text-slate-700 outline-none focus:ring-2 focus:ring-primary/20'
const labelCls = 'text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2'

export function ZoneSettingsPanel({
  zoneLabel,
  loaded,
  loadFailed,
  onServer,
  draft,
  setDraft,
  draftPublic,
  setDraftPublic,
  dirty,
  saving,
  onSave,
  onDiscard,
  children,
}: Props) {
  const toast = useToast()
  const [newCat, setNewCat] = useState('')
  const [optionsText, setOptionsText] = useState(draft.reservationOptions.join('، '))
  React.useEffect(() => setOptionsText(draft.reservationOptions.join('، ')), [draft.reservationOptions.join(',')])

  const setField = (cat: string, key: keyof CategoryPricingConfig, value: number) =>
    setDraft((d) => ({ ...d, categories: { ...d.categories, [cat]: { ...d.categories[cat]!, [key]: value } } }))

  const addCategory = () => {
    const key = newCat.trim().toUpperCase()
    if (!/^[A-Z0-9]{1,10}$/.test(key)) {
      toast.error('اسم التصنيف: حروف لاتينية أو أرقام فقط (حتى 10).')
      return
    }
    if (draft.categories[key]) {
      toast.error(`التصنيف ${key} موجود.`)
      return
    }
    setDraft((d) => ({ ...d, categories: { ...d.categories, [key]: { ...DEFAULT_CATEGORY_CONFIG } } }))
    setNewCat('')
  }

  const removeCategory = (cat: string) =>
    setDraft((d) => {
      const next = cloneCategories(d.categories)
      delete next[cat]
      return { ...d, categories: next }
    })

  const setImages = (cat: string, kind: 'normal' | 'corner', urls: string[]) =>
    setDraftPublic((p) => ({
      ...p,
      categoryImages: {
        ...p.categoryImages,
        [cat]: { normal: p.categoryImages[cat]?.normal ?? [], corner: p.categoryImages[cat]?.corner ?? [], [kind]: urls },
      },
    }))

  const commitOptions = () => {
    const opts = optionsText
      .split(/[,،\s]+/)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
    if (!opts.length) {
      toast.error('أدخل مدة واحدة على الأقل بالساعات.')
      setOptionsText(draft.reservationOptions.join('، '))
      return
    }
    setDraft((d) => ({ ...d, reservationOptions: Array.from(new Set<number>(opts)).sort((a, b) => a - b) }))
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto flex flex-col p-4 md:p-8 gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">إعدادات {zoneLabel}</h2>
          <p className="text-slate-400 font-bold mt-1 tracking-tight">قوالب التصنيفات، صور المخططات، الحجز والزونات — تُحفظ على الخادم لجميع المدراء</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={onSave} disabled={!loaded || !dirty || saving} className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white rounded-2xl text-xs font-black hover:opacity-95 disabled:opacity-40 disabled:pointer-events-none">
            {saving ? <LoadingSpinner size="sm" className="border-white/30 border-t-white" /> : <Save size={16} />}
            <span>حفظ التغييرات</span>
          </button>
          <button type="button" onClick={onDiscard} disabled={!loaded || !dirty || saving} className="flex items-center gap-2 px-5 py-2.5 bg-slate-100 text-slate-600 rounded-2xl text-xs font-black hover:bg-slate-200 disabled:opacity-40">
            <Undo2 size={16} /> <span>تجاهل التعديلات</span>
          </button>
          <button type="button" disabled={!loaded} onClick={() => setDraft((d) => ({ ...d, categories: cloneCategories(DEFAULT_CATEGORIES) }))} className="flex items-center gap-2 px-5 py-2.5 bg-slate-100 text-slate-600 rounded-2xl text-xs font-black hover:bg-slate-200 disabled:opacity-40">
            <RotateCcw size={16} /> <span>القوالب الافتراضية</span>
          </button>
        </div>
      </div>

      {loadFailed && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800">تعذر تحميل إعدادات هذا الزون من الخادم — الحفظ معطّل حتى لا تُستبدل الإعدادات الحالية.</div>
      )}
      {!loaded && !loadFailed && (
        <div className="py-16 flex justify-center">
          <LoadingIndicator size="lg" message={`جاري تحميل إعدادات ${zoneLabel}…`} label={`جاري تحميل إعدادات ${zoneLabel}`} />
        </div>
      )}
      {loaded && !onServer && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900 flex gap-3 items-start">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <span>إعدادات هذا الزون لم تُحفظ على الخادم بعد؛ القيم المعروضة مأخوذة من هذا المتصفح أو من أسعار الوحدات الحالية. اضغط «حفظ التغييرات» لاعتمادها ومشاركتها مع جميع المدراء.</span>
        </div>
      )}

      {/* Zone-specific form only once this zone's settings arrived (otherwise it showed the previous zone's values) */}
      {loaded && (<>
      <p className="text-xs font-bold text-slate-500 leading-relaxed">
        القالب يُستخدم لملء قيم الوحدات. لكل وحدة سعرها ومساحتها وصورها الخاصة؛ عند الحفظ ستختار على أي وحدات تُطبَّق تغييرات القالب، والقيم التي عُدّلت يدويًا على وحدة معينة تبقى كما هي بشكل افتراضي.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-6">
        {Object.entries(draft.categories).map(([cat, cfg]) => (
          <section key={cat} className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-sm space-y-4" aria-label={`تصنيف ${cat}`}>
            <div className="flex items-center justify-between">
              <span className="px-4 py-1 rounded-xl text-[11px] font-black bg-slate-900 text-white">تصنيف {cat}</span>
              <button type="button" onClick={() => removeCategory(cat)} className="p-1.5 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50" aria-label={`حذف قالب التصنيف ${cat}`} title="حذف القالب (الوحدات تحتفظ بقيمها)">
                <Trash2 size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {CATEGORY_FIELDS.map((f) => (
                <div key={f.key} className={f.key === 'basePrice' || f.key === 'baseEmployeePrice' ? 'col-span-2' : ''}>
                  <label className={labelCls} htmlFor={`cat-${cat}-${f.key}`}>{f.label}</label>
                  <input
                    id={`cat-${cat}-${f.key}`}
                    type="number"
                    step={f.step}
                    className={`${inputCls} ${f.tone ?? ''}`}
                    value={cfg[f.key]}
                    onChange={(e) => setField(cat, f.key, Number(e.target.value))}
                  />
                </div>
              ))}
            </div>
            {(['normal', 'corner'] as const).map((kind) => (
              <div key={kind}>
                <span className={labelCls}>صور المخطط الافتراضية — {kind === 'corner' ? 'ركن' : 'عادي'}</span>
                <ImagePicker
                  value={draftPublic.categoryImages[cat]?.[kind] ?? []}
                  onChange={(urls) => setImages(cat, kind, urls)}
                  inherited={staticCategoryImages(cat, kind === 'corner')}
                  inheritedLabel="بدون اختيار تُعرض الصور المرفقة مع التطبيق (إن وُجدت)."
                />
              </div>
            ))}
          </section>
        ))}

        <section className="bg-white/60 p-6 rounded-[32px] border-2 border-dashed border-slate-200 flex flex-col justify-center gap-3" aria-label="إضافة تصنيف">
          <label className={labelCls} htmlFor="new-cat">إضافة تصنيف جديد</label>
          <div className="flex gap-2">
            <input id="new-cat" dir="ltr" value={newCat} onChange={(e) => setNewCat(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCategory()} placeholder="D" className={inputCls} />
            <button type="button" onClick={addCategory} className="shrink-0 flex items-center gap-1 px-4 rounded-xl bg-slate-900 text-white text-xs font-black"><Plus size={14} /> إضافة</button>
          </div>
          <p className="text-[10px] font-bold text-slate-400">البلوكات التي يبدأ عنوانها بهذا الحرف تتبع التصنيف تلقائيًا، ويمكن تعيينه يدويًا لأي وحدة.</p>
        </section>
      </div>

      <section className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-4" aria-label="إعدادات الحجز">
        <h3 className="md:col-span-2 font-black text-slate-800">الحجز المبدئي</h3>
        <div>
          <label className={labelCls} htmlFor="res-options">مدد الحجز المتاحة (ساعات، مفصولة بفواصل)</label>
          <input id="res-options" dir="ltr" className={inputCls} value={optionsText} onChange={(e) => setOptionsText(e.target.value)} onBlur={commitOptions} />
        </div>
        <div>
          <label className={labelCls} htmlFor="res-default">المدة المختارة افتراضيًا</label>
          <select id="res-default" className={inputCls} value={draft.reservationHours} onChange={(e) => setDraft((d) => ({ ...d, reservationHours: Number(e.target.value) }))}>
            {Array.from(new Set([...draft.reservationOptions, draft.reservationHours])).map((h) => (
              <option key={h} value={h}>{h} ساعة</option>
            ))}
          </select>
        </div>
      </section>
      </>)}

      {children}
    </div>
  )
}
