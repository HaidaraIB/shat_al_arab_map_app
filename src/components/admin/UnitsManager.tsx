import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownUp,
  BadgeDollarSign,
  Banknote,
  Check,
  CircleDot,
  Clock,
  Download,
  Image as ImageIcon,
  ListChecks,
  RotateCcw,
  Ruler,
  SquareDashedBottom,
  Tag,
  Upload,
  UserRound,
  X,
} from 'lucide-react'
import type { Unit } from '../../types'
import { UnitStatus } from '../../types'
import type { PlotStatus } from '../../types/map'
import { useMapStore } from '../../store/mapStore'
import { applyCategoryTemplates, type CategoryConfigs } from '../../utils/legacyBlocksFromMap'
import { bulkColumns, bulkPatch, planUnitsImport, unitsToCsvRows, type BulkAction, type ImportResult, type NumMode } from '../../utils/bulkEdit'
import { downloadText, parseCsv, toCsv } from '../../utils/csv'
import { unitStatusLabelAr } from '../../utils/plotStatus'
import { persistPlotChanges, UNIT_COLUMNS, withMeta } from '../../lib/unitWrites'
import { ConfirmDialog } from '../map/ConfirmDialog'
import { useToast } from '../ui/Toast'
import { ImagePicker } from './ImagePicker'

type Props = {
  units: Unit[]
  mapId: string
  zoneLabel: string
  categories: string[]
  templates: CategoryConfigs
  reservationOptions: number[]
  /** Ids selected on the map, handed over once. */
  preselectedIds: string[]
  onConsumePreselect: () => void
  onOpenUnit: (u: Unit) => void
}

type ActionKind = BulkAction['kind'] | 'template'
type SortKey = 'code' | 'price' | 'employeePrice' | 'area' | 'status'

const ACTION_LABELS: Record<ActionKind, string> = {
  status: 'تغيير الحالة',
  price: 'السعر الداخلي',
  employeePrice: 'سعر المندوب',
  area: 'المساحة',
  category: 'التصنيف',
  unitType: 'النوع',
  images: 'صور المخطط',
  extend: 'تمديد الحجز',
  booking: 'بيانات الحاجز',
  template: 'قالب التصنيف',
}

const STATUS_OPTIONS: { value: PlotStatus; label: string }[] = [
  { value: 'available', label: 'متاحة' },
  { value: 'reserved', label: 'حجز مبدئي' },
  { value: 'sold', label: 'حجز نهائي' },
  { value: 'employee_reserved', label: 'حجز للموظف' },
]

const STATUS_TONE: Record<string, string> = {
  available: 'bg-green-100 text-green-700',
  reserved: 'bg-amber-100 text-amber-700',
  sold: 'bg-red-100 text-red-800',
  employee_reserved: 'bg-violet-100 text-violet-800',
}

const field = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-primary/20'
const fmt = (n?: number) => (n != null ? n.toLocaleString() : '—')

const ACTION_GROUPS: { title: string; items: ActionKind[] }[] = [
  { title: 'الحجز', items: ['status', 'extend', 'booking'] },
  { title: 'الأسعار', items: ['price', 'employeePrice', 'template'] },
  { title: 'خصائص الوحدة', items: ['area', 'category', 'unitType', 'images'] },
]

const ACTION_HINTS: Record<ActionKind, string> = {
  status: 'متاحة، حجز مبدئي، نهائي، أو للموظف',
  extend: 'إضافة ساعات إلى الحجوزات المبدئية',
  booking: 'تعديل اسم الحاجز أو الملاحظات',
  price: 'تعيين قيمة، نسبة مئوية، أو إضافة مبلغ',
  employeePrice: 'السعر الذي يراه المندوبون',
  template: 'إعادة الأسعار والمساحة من قالب التصنيف',
  area: 'تعيين قيمة أو إضافة / طرح',
  category: 'تصنيف محدد أو تلقائي حسب البلوك',
  unitType: 'ركن، عادي، أو تلقائي حسب الموقع',
  images: 'صور خاصة أو العودة إلى صور التصنيف',
}

const ACTION_ICONS: Record<ActionKind, React.ReactNode> = {
  status: <CircleDot size={16} aria-hidden="true" />,
  price: <Banknote size={16} aria-hidden="true" />,
  employeePrice: <BadgeDollarSign size={16} aria-hidden="true" />,
  area: <Ruler size={16} aria-hidden="true" />,
  category: <Tag size={16} aria-hidden="true" />,
  unitType: <SquareDashedBottom size={16} aria-hidden="true" />,
  images: <ImageIcon size={16} aria-hidden="true" />,
  extend: <Clock size={16} aria-hidden="true" />,
  booking: <UserRound size={16} aria-hidden="true" />,
  template: <RotateCcw size={16} aria-hidden="true" />,
}

const STATUS_DOT: Record<string, string> = {
  available: 'bg-green-500',
  reserved: 'bg-amber-500',
  sold: 'bg-red-600',
  employee_reserved: 'bg-violet-600',
}

/** Arabic counted noun: وحدة واحدة / وحدتين / 3 وحدات / 11 وحدة. */
function unitsAr(n: number): string {
  if (n === 1) return 'وحدة واحدة'
  if (n === 2) return 'وحدتين'
  if (n >= 3 && n <= 10) return `${n} وحدات`
  return `${n.toLocaleString()} وحدة`
}

const ctl =
  'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition-colors placeholder:font-medium placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20'

/** Labeled control. `group` for button groups, which carry their own aria-label (a <label> would forward clicks to the first button). */
function Field({ label, children, group = false }: { label: string; children: React.ReactNode; group?: boolean }) {
  const Tag = group ? 'div' : 'label'
  return (
    <Tag className="flex flex-col gap-1.5">
      <span className="text-[11px] font-bold text-slate-500">{label}</span>
      {children}
    </Tag>
  )
}

/** Full-width choice buttons; `columns` lays them out as a grid of tiles. */
function Choices<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  columns,
}: {
  value: T
  options: { value: T; label: string; dot?: string }[]
  onChange: (v: T) => void
  ariaLabel: string
  columns?: number
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${columns ?? options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const on = value === o.value
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`flex h-10 items-center justify-center gap-2 rounded-xl border px-2 text-xs font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${on ? 'border-primary bg-primary/10 text-primary' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}
          >
            {o.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${o.dot}`} aria-hidden="true" />}
            <span className="truncate">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function UnitsManager({ units, mapId, zoneLabel, categories, templates, reservationOptions, preselectedIds, onConsumePreselect, onOpenUnit }: Props) {
  const toast = useToast()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'all' | UnitStatus>('all')
  const [block, setBlock] = useState('all')
  const [category, setCategory] = useState('all')
  const [type, setType] = useState('all')
  const [minPrice, setMinPrice] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [onlySelected, setOnlySelected] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'code', dir: 1 })
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // Bulk action form
  const [kind, setKind] = useState<ActionKind>('status')
  const [statusVal, setStatusVal] = useState<PlotStatus>('sold')
  const [customer, setCustomer] = useState('')
  const [note, setNote] = useState('')
  const [hours, setHours] = useState(reservationOptions[0] ?? 24)
  const [numMode, setNumMode] = useState<NumMode>('set')
  const [numVal, setNumVal] = useState('')
  const [round, setRound] = useState(0)
  const [catVal, setCatVal] = useState('')
  const [typeVal, setTypeVal] = useState<'' | 'ركن' | 'عادي'>('')
  const [images, setImages] = useState<string[]>([])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  // CSV import
  const fileRef = useRef<HTMLInputElement>(null)
  const [importPlan, setImportPlan] = useState<ImportResult | null>(null)

  useEffect(() => {
    if (!preselectedIds.length) return
    setSelected(new Set(preselectedIds))
    setOnlySelected(true)
    onConsumePreselect()
  }, [preselectedIds])

  const blocks = useMemo(() => Array.from(new Set(units.map((u) => u.block))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), [units])

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase()
    const min = minPrice ? Number(minPrice) : null
    const max = maxPrice ? Number(maxPrice) : null
    const list = units.filter((u) => {
      if (onlySelected && !selected.has(u.id)) return false
      if (status !== 'all' && u.status !== status) return false
      if (block !== 'all' && u.block !== block) return false
      if (category !== 'all' && (u.category ?? '') !== category) return false
      if (type !== 'all' && u.unitType !== type) return false
      if (min != null && (u.price ?? -1) < min) return false
      if (max != null && (u.price ?? Infinity) > max) return false
      if (!term) return true
      return [u.id, u.propertyCode, u.number, u.block, u.customerName, u.note].some((v) => v?.toLowerCase().includes(term))
    })
    const val = (u: Unit): string | number =>
      sort.key === 'code' ? u.propertyCode ?? u.id : sort.key === 'status' ? u.status : (u[sort.key] ?? -1)
    return list.sort((a, b) => {
      const x = val(a)
      const y = val(b)
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * sort.dir
    })
  }, [units, q, status, block, category, type, minPrice, maxPrice, onlySelected, selected, sort])

  const allFilteredSelected = filtered.length > 0 && filtered.every((u) => selected.has(u.id))
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  const toggleAllFiltered = () =>
    setSelected((s) => {
      const n = new Set(s)
      if (allFilteredSelected) filtered.forEach((u) => n.delete(u.id))
      else filtered.forEach((u) => n.add(u.id))
      return n
    })

  const buildAction = (): BulkAction | 'template' | string => {
    const n = Number(numVal)
    switch (kind) {
      case 'status':
        return { kind, status: statusVal, customerName: customer, note, hours: statusVal === 'reserved' ? hours : undefined }
      case 'price':
      case 'employeePrice':
        if (numVal.trim() === '' || !Number.isFinite(n)) return 'أدخل قيمة رقمية.'
        return { kind, mode: numMode, value: n, round }
      case 'area':
        if (numVal.trim() === '' || !Number.isFinite(n)) return 'أدخل قيمة رقمية.'
        return { kind, mode: numMode === 'pct' ? 'set' : numMode, value: n }
      case 'category':
        return { kind, value: catVal || null }
      case 'unitType':
        return { kind, value: typeVal || null }
      case 'images':
        return { kind, value: images.length ? images : null }
      case 'extend':
        return { kind, hours }
      case 'booking':
        if (!customer.trim() && !note.trim()) return 'أدخل اسم الحاجز أو ملاحظة.'
        return { kind, customerName: customer, note }
      case 'template':
        return 'template'
    }
  }

  const describe = (): string => {
    const n = selected.size
    switch (kind) {
      case 'status':
        return `تغيير حالة ${unitsAr(n)} إلى «${STATUS_OPTIONS.find((o) => o.value === statusVal)?.label}». ستُستبدل بيانات الحجز الحالية لهذه الوحدات.`
      case 'price':
      case 'employeePrice':
        return `${ACTION_LABELS[kind]} لـ ${unitsAr(n)}: ${numMode === 'set' ? `تعيين ${Number(numVal).toLocaleString()}` : numMode === 'pct' ? `تغيير بنسبة ${numVal}%` : `إضافة ${Number(numVal).toLocaleString()}`}.`
      case 'template':
        return `إعادة كتابة السعرين والمساحة لـ ${unitsAr(n)} من قالب تصنيف كل منها (القيم اليدوية ستُستبدل).`
      default:
        return `تطبيق «${ACTION_LABELS[kind]}» على ${unitsAr(n)}.`
    }
  }

  const requestApply = () => {
    const a = buildAction()
    if (typeof a === 'string' && a !== 'template') return toast.error(a)
    setConfirmOpen(true)
  }

  const apply = async () => {
    const a = buildAction()
    const ids = [...selected]
    setBusy(true)
    try {
      let res: { error: string | null; count: number }
      if (a === 'template') {
        const map = useMapStore.getState().map
        const { map: next, changedIds } = applyCategoryTemplates(map, templates, templates, 'all', new Set(ids))
        const byId = new Map(next.plots.map((p) => [p.id, p]))
        res = await persistPlotChanges(mapId, changedIds, (p) => byId.get(p.id) ?? null, UNIT_COLUMNS.template)
      } else if (typeof a === 'string') return
      else {
        const now = new Date()
        res = await persistPlotChanges(mapId, ids, (p) => bulkPatch(p, a, now), bulkColumns(a))
      }
      if (res.error) toast.error(`لم يُطبَّق التغيير: ${res.error}`)
      else toast.success(res.count ? `تم تحديث ${unitsAr(res.count)}.` : 'لا توجد وحدات ينطبق عليها هذا الإجراء.')
      setConfirmOpen(false)
    } finally {
      setBusy(false)
    }
  }

  const exportCsv = (list: Unit[]) => {
    const date = new Date().toISOString().slice(0, 10)
    downloadText(`units-${mapId}-${date}.csv`, toCsv(unitsToCsvRows(list)))
  }

  const onImportFile = async (file?: File) => {
    if (!file) return
    const plan = planUnitsImport(parseCsv(await file.text()), units)
    if (fileRef.current) fileRef.current.value = ''
    if (!plan.changes.length && !plan.errors.length) return toast.info('لا توجد تغييرات في الملف.')
    setImportPlan(plan)
  }

  const applyImport = async () => {
    if (!importPlan) return
    setBusy(true)
    try {
      const { patches, columns } = importPlan
      const res = await persistPlotChanges(mapId, [...patches.keys()], (p) => withMeta(p, patches.get(p.id)!), [...columns])
      if (res.error) toast.error(`فشل الاستيراد: ${res.error}`)
      else {
        toast.success(`تم تحديث ${res.count} وحدة من الملف.`)
        setImportPlan(null)
      }
    } finally {
      setBusy(false)
    }
  }

  const sortBtn = (key: SortKey, label: string) => (
    <button type="button" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }))} className="inline-flex items-center gap-1 font-black">
      {label}
      <ArrowDownUp size={11} className={sort.key === key ? 'text-primary' : 'opacity-30'} />
    </button>
  )

  const selectedCodes = useMemo(
    () => units.filter((u) => selected.has(u.id)).map((u) => u.propertyCode ?? u.number),
    [units, selected],
  )

  const renderForm = () => {
    switch (kind) {
      case 'status':
        return (
          <>
            <Field group label="الحالة الجديدة">
              <Choices ariaLabel="الحالة الجديدة" columns={2} value={statusVal} onChange={setStatusVal} options={STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label, dot: STATUS_DOT[o.value] }))} />
            </Field>
            {statusVal !== 'available' && (
              <>
                <Field label="اسم الحاجز (اختياري)">
                  <input className={ctl} value={customer} onChange={(e) => setCustomer(e.target.value)} />
                </Field>
                <Field label="ملاحظات (اختياري)">
                  <input className={ctl} value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
              </>
            )}
            {statusVal === 'reserved' && (
              <Field group label="مدة الحجز">
                <Choices ariaLabel="مدة الحجز" value={hours} onChange={setHours} options={reservationOptions.map((h) => ({ value: h, label: `${h} ساعة` }))} />
              </Field>
            )}
            <p className="text-[11px] font-medium text-slate-500">تُستبدل بيانات الحجز الحالية للوحدات المحددة.</p>
          </>
        )
      case 'price':
      case 'employeePrice':
      case 'area': {
        const mode = kind === 'area' && numMode === 'pct' ? 'set' : numMode
        return (
          <>
            <Field group label="طريقة التعديل">
              <Choices
                ariaLabel="طريقة التعديل"
                value={mode}
                onChange={setNumMode}
                options={[
                  { value: 'set' as NumMode, label: 'تعيين' },
                  ...(kind !== 'area' ? [{ value: 'pct' as NumMode, label: 'نسبة %' }] : []),
                  { value: 'add' as NumMode, label: 'إضافة / طرح' },
                ]}
              />
            </Field>
            <Field label={mode === 'pct' ? 'النسبة (سالبة للتخفيض)' : mode === 'add' ? 'المقدار (سالب للطرح)' : 'القيمة الجديدة'}>
              <div className="relative">
                <input type="number" dir="ltr" className={`${ctl} pl-12 text-left tabular-nums`} value={numVal} onChange={(e) => setNumVal(e.target.value)} placeholder="0" />
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                  {mode === 'pct' ? '%' : kind === 'area' ? 'م²' : 'IQD'}
                </span>
              </div>
            </Field>
            {kind !== 'area' && (
              <Field label="التقريب">
                <select className={ctl} value={round} onChange={(e) => setRound(Number(e.target.value))}>
                  <option value={0}>بدون تقريب</option>
                  <option value={1000}>لأقرب 1,000</option>
                  <option value={100000}>لأقرب 100,000</option>
                  <option value={1000000}>لأقرب 1,000,000</option>
                </select>
              </Field>
            )}
          </>
        )
      }
      case 'category':
        return (
          <Field label="التصنيف الجديد">
            <select className={ctl} value={catVal} onChange={(e) => setCatVal(e.target.value)}>
              <option value="">تلقائي (حسب البلوك)</option>
              {categories.map((c) => <option key={c} value={c}>تصنيف {c}</option>)}
            </select>
          </Field>
        )
      case 'unitType':
        return (
          <Field group label="النوع الجديد">
            <Choices ariaLabel="النوع الجديد" value={typeVal} onChange={setTypeVal} options={[{ value: '' as const, label: 'تلقائي' }, { value: 'ركن' as const, label: 'ركن' }, { value: 'عادي' as const, label: 'عادي' }]} />
          </Field>
        )
      case 'extend':
        return (
          <>
            <Field group label="تمديد بمقدار">
              <Choices ariaLabel="مدة التمديد" value={hours} onChange={setHours} options={reservationOptions.map((h) => ({ value: h, label: `+${h} ساعة` }))} />
            </Field>
            <p className="text-[11px] font-medium text-slate-500">يُطبَّق على الوحدات المحجوزة مبدئيًا فقط.</p>
          </>
        )
      case 'booking':
        return (
          <>
            <Field label="اسم الحاجز">
              <input className={ctl} placeholder="فارغ = بدون تغيير" value={customer} onChange={(e) => setCustomer(e.target.value)} />
            </Field>
            <Field label="ملاحظات">
              <input className={ctl} placeholder="فارغ = بدون تغيير" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <p className="text-[11px] font-medium text-slate-500">يُطبَّق على الوحدات المحجوزة فقط.</p>
          </>
        )
      case 'images':
        return (
          <>
            <ImagePicker value={images} onChange={setImages} />
            <p className="text-[11px] font-medium text-slate-500">بدون صور = إرجاع الوحدات المحددة إلى صور تصنيفها.</p>
          </>
        )
      case 'template':
        return (
          <p className="text-xs font-medium leading-relaxed text-slate-600">
            يُعاد كتابة السعر الداخلي وسعر المندوب والمساحة لكل وحدة من قالب تصنيفها في الإعدادات، وتُستبدل القيم المعدّلة يدويًا.
          </p>
        )
    }
  }


  return (
    <div className="h-full min-h-0 flex flex-col p-4 md:p-8 gap-4 overflow-y-auto xl:overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">إدارة الوحدات — {zoneLabel}</h2>
          <p className="text-slate-400 font-bold mt-1 text-sm">حدد وحدات من الجدول أو من الخريطة (Ctrl + نقر) لتعديلها دفعة واحدة. انقر أي صف لفتح الوحدة.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => exportCsv(selected.size ? units.filter((u) => selected.has(u.id)) : filtered)} className="flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-black text-slate-600 hover:bg-slate-50">
            <Download size={14} /> تصدير CSV {selected.size ? `(${selected.size} محددة)` : `(${filtered.length})`}
          </button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void onImportFile(e.target.files?.[0])} />
          <button type="button" onClick={() => fileRef.current?.click()} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-black">
            <Upload size={14} /> استيراد CSV
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 items-center bg-white rounded-2xl border border-slate-200 p-3">
        <input aria-label="بحث" value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث بالكود، الرقم، البلوك، العميل…" className={`${field} flex-1 min-w-[200px]`} />
        <select aria-label="الحالة" className={field} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="all">كل الحالات</option>
          {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select aria-label="البلوك" className={field} value={block} onChange={(e) => setBlock(e.target.value)}>
          <option value="all">كل البلوكات</option>
          {blocks.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <select aria-label="التصنيف" className={field} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">كل التصنيفات</option>
          {categories.map((c) => <option key={c} value={c}>تصنيف {c}</option>)}
          <option value="">غير مصنفة</option>
        </select>
        <select aria-label="النوع" className={field} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">كل الأنواع</option>
          <option value="ركن">ركن</option>
          <option value="عادي">عادي</option>
        </select>
        <input aria-label="أقل سعر" type="number" value={minPrice} onChange={(e) => setMinPrice(e.target.value)} placeholder="سعر من" className={`${field} w-28`} />
        <input aria-label="أعلى سعر" type="number" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="إلى" className={`${field} w-28`} />
        <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 px-2">
          <input type="checkbox" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} /> المحددة فقط
        </label>
      </div>

      <div className="flex flex-col gap-4 xl:flex-row xl:flex-1 xl:min-h-0">
      {/* Below xl the page scrolls; the table keeps its own fixed-height scroll area */}
      <div className="h-[65dvh] xl:h-auto xl:flex-1 xl:min-h-0 min-w-0 overflow-auto bg-white rounded-2xl border border-slate-200">
        <table className="w-full text-right text-xs border-collapse whitespace-nowrap">
          <thead className="sticky top-0 bg-slate-50 z-10 text-slate-500">
            <tr className="border-b border-slate-200">
              <th className="p-3 w-10"><input type="checkbox" aria-label="تحديد كل الوحدات الظاهرة" checked={allFilteredSelected} onChange={toggleAllFiltered} /></th>
              <th className="p-3">{sortBtn('code', 'الوحدة')}</th>
              <th className="p-3">البلوك</th>
              <th className="p-3">التصنيف</th>
              <th className="p-3">النوع</th>
              <th className="p-3">{sortBtn('area', 'المساحة')}</th>
              <th className="p-3">{sortBtn('price', 'السعر الداخلي')}</th>
              <th className="p-3">{sortBtn('employeePrice', 'سعر المندوب')}</th>
              <th className="p-3">{sortBtn('status', 'الحالة')}</th>
              <th className="p-3">الحاجز</th>
              <th className="p-3">صور</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {filtered.map((u) => (
              <tr key={u.id} onClick={() => onOpenUnit(u)} className={`cursor-pointer hover:bg-slate-50 ${selected.has(u.id) ? 'bg-primary/5' : ''}`}>
                <td className="p-3" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label={`تحديد ${u.propertyCode ?? u.id}`} checked={selected.has(u.id)} onChange={() => toggle(u.id)} />
                </td>
                <td className="p-3 font-black text-slate-800">{u.propertyCode ?? u.number}</td>
                <td className="p-3 font-bold">{u.block}</td>
                <td className="p-3 font-bold">{u.category ?? '—'}{u.categoryOverride && <span className="text-primary" title="معدّل يدويًا"> •</span>}</td>
                <td className="p-3 font-bold">{u.unitType}{u.unitTypeOverride && <span className="text-primary" title="معدّل يدويًا"> •</span>}</td>
                <td className="p-3 tabular-nums">{fmt(u.area)}</td>
                <td className="p-3 tabular-nums font-black text-slate-800">{fmt(u.price)}</td>
                <td className="p-3 tabular-nums font-black text-emerald-700">{fmt(u.employeePrice)}</td>
                <td className="p-3"><span className={`px-2 py-0.5 rounded-lg text-[10px] font-black ${STATUS_TONE[u.status] ?? ''}`}>{unitStatusLabelAr(u.status, true)}</span></td>
                <td className="p-3 font-bold text-slate-600">{u.customerName ?? ''}</td>
                <td className="p-3 text-slate-400">{u.images?.length ? `${u.images.length} خاصة` : 'التصنيف'}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={11} className="p-12 text-center text-slate-400 font-bold">لا توجد وحدات مطابقة.</td></tr>
            )}
          </tbody>
        </table>
      </div>

        <aside aria-label="تعديل جماعي" className="flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white xl:max-h-none xl:w-[360px]">
          <div className="space-y-3 border-b border-slate-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-black text-slate-900">تعديل جماعي</h3>
              {selected.size > 0 && (
                <button type="button" onClick={() => setSelected(new Set())} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-800">
                  <X size={14} aria-hidden="true" /> إلغاء التحديد
                </button>
              )}
            </div>
            {selected.size === 0 ? (
              <p className="text-xs font-medium leading-relaxed text-slate-500">حدد وحدات من الجدول، أو من الخريطة بالضغط على Ctrl مع النقر، ثم اختر الإجراء.</p>
            ) : (
              <div className="space-y-2">
                <p className="flex items-center gap-2 text-sm font-black text-primary">
                  <ListChecks size={16} aria-hidden="true" /> المحدد: {unitsAr(selected.size)}
                </p>
                <div className="flex flex-wrap gap-1">
                  {selectedCodes.slice(0, 12).map((c) => (
                    <span key={c} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-600 tabular-nums">{c}</span>
                  ))}
                  {selectedCodes.length > 12 && (
                    <span className="rounded-md px-1.5 py-0.5 text-[11px] font-bold text-slate-400">+{selectedCodes.length - 12}</span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className={`min-h-0 flex-1 space-y-4 overflow-y-auto p-3 ${selected.size === 0 ? 'pointer-events-none opacity-50' : ''}`} aria-disabled={selected.size === 0}>
            {ACTION_GROUPS.map((g) => (
              <div key={g.title}>
                <p className="px-1 pb-1.5 text-[11px] font-bold text-slate-400">{g.title}</p>
                <div className="space-y-1">
                  {g.items.map((k) => {
                    const open = kind === k && selected.size > 0
                    return (
                      <div key={k} className={`rounded-xl border transition-colors ${open ? 'border-primary/30 bg-primary/[0.04]' : 'border-transparent hover:bg-slate-50'}`}>
                        <button type="button" aria-expanded={open} onClick={() => setKind(k)} className="flex w-full items-center gap-3 rounded-xl p-2.5 text-right focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
                          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${open ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500'}`}>{ACTION_ICONS[k]}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold text-slate-800">{ACTION_LABELS[k]}</span>
                            <span className="block truncate text-[11px] font-medium text-slate-500">{ACTION_HINTS[k]}</span>
                          </span>
                        </button>
                        {open && <div className="space-y-3 px-3 pb-3 pt-1">{renderForm()}</div>}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-100 p-3">
            <button
              type="button"
              disabled={selected.size === 0}
              onClick={requestApply}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-black text-white shadow-sm transition-opacity hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 disabled:opacity-40"
            >
              <Check size={16} aria-hidden="true" />
              {selected.size ? `تطبيق على ${unitsAr(selected.size)}` : 'حدد وحدات أولًا'}
            </button>
          </div>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="تأكيد الإجراء الجماعي"
        message={confirmOpen ? describe() : ''}
        confirmLabel="تطبيق"
        cancelLabel="إلغاء"
        confirmVariant={kind === 'status' || kind === 'template' ? 'amber' : 'primary'}
        confirmLoading={busy}
        onConfirm={() => void apply()}
        onCancel={() => setConfirmOpen(false)}
      />

      <ConfirmDialog
        open={importPlan !== null}
        title="معاينة الاستيراد"
        message={importPlan ? `${importPlan.changes.length} تغيير على ${importPlan.patches.size} وحدة${importPlan.errors.length ? ` · ${importPlan.errors.length} خطأ سيتم تجاهله` : ''}.` : ''}
        confirmLabel="تطبيق التغييرات"
        cancelLabel="إلغاء"
        disableConfirm={!importPlan?.patches.size}
        confirmLoading={busy}
        onConfirm={() => void applyImport()}
        onCancel={() => setImportPlan(null)}
      >
        {importPlan && (
          <div className="max-h-[45vh] overflow-auto text-xs space-y-3">
            {importPlan.errors.length > 0 && (
              <ul className="rounded-xl bg-rose-50 border border-rose-100 p-3 text-rose-800 font-bold space-y-1">
                {importPlan.errors.slice(0, 50).map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            )}
            <table className="w-full text-right">
              <thead className="text-slate-400"><tr><th className="p-1">الوحدة</th><th className="p-1">الحقل</th><th className="p-1">من</th><th className="p-1">إلى</th></tr></thead>
              <tbody>
                {importPlan.changes.slice(0, 500).map((c, i) => (
                  <tr key={i} className="border-t border-slate-100"><td className="p-1 font-black">{c.code}</td><td className="p-1">{c.label}</td><td className="p-1 text-slate-400">{c.from}</td><td className="p-1 font-bold">{c.to}</td></tr>
                ))}
              </tbody>
            </table>
            {importPlan.changes.length > 500 && <p className="text-slate-400">… و{importPlan.changes.length - 500} تغيير آخر</p>}
          </div>
        )}
      </ConfirmDialog>
    </div>
  )
}
