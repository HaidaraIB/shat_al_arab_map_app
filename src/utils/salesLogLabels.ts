export const SALES_ACTION_AR: Record<string, string> = {
  reserved: 'حجز مبدئي',
  sold: 'حجز نهائي',
  released: 'إلغاء حجز',
  employee_reserved: 'حجز للموظف',
  price_changed: 'تغيير السعر الداخلي',
  employee_price_changed: 'تغيير سعر المندوب',
  details_changed: 'تعديل بيانات الوحدة',
}

const FIELD_AR: Record<string, string> = {
  price: 'السعر',
  employee_price: 'سعر المندوب',
  area: 'المساحة',
  category: 'التصنيف',
  unit_type: 'النوع',
  images: 'الصور',
  customer_name: 'الحاجز',
  note: 'الملاحظات',
  reserved_until: 'انتهاء الحجز',
}

function show(field: string, v: unknown): string {
  if (v == null || v === '') return field === 'category' || field === 'unit_type' ? 'تلقائي' : '—'
  if (Array.isArray(v)) return `${v.length} صورة`
  if (field === 'reserved_until' && typeof v === 'string') return new Date(v).toLocaleString('ar-IQ')
  if (typeof v === 'number') return v.toLocaleString()
  return String(v)
}

/** "المساحة: 200 ← 220 · التصنيف: تلقائي ← B" from the trigger's {field: [old, new]} diff. */
export function describeLogDetails(details: Record<string, unknown> | null | undefined): string {
  if (!details) return ''
  return Object.entries(details)
    .map(([k, v]) => {
      const [from, to] = Array.isArray(v) ? v : [undefined, v]
      return `${FIELD_AR[k] ?? k}: ${show(k, from)} ← ${show(k, to)}`
    })
    .join(' · ')
}
