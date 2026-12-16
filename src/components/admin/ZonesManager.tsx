import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { isBuiltInZone, useZonesStore, type MapZoneId } from '../../config/zones'
import { createZone, deleteZone, updateZone } from '../../lib/zonesRemote'
import { ConfirmDialog } from '../map/ConfirmDialog'
import { useToast } from '../ui/Toast'

type Props = {
  activeMapId: MapZoneId
  onSwitchZone: (id: MapZoneId) => void
}

/** Add, rename, reorder and delete zones (map tabs). */
export function ZonesManager({ activeMapId, onSwitchZone }: Props) {
  const toast = useToast()
  const zones = useZonesStore((s) => s.zones)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [labelDraft, setLabelDraft] = useState('')
  const [newLabel, setNewLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)

  const run = async (fn: () => Promise<{ error: string | null }>, ok: string) => {
    setBusy(true)
    try {
      const { error } = await fn()
      if (error) toast.error(error)
      else toast.success(ok)
      return !error
    } finally {
      setBusy(false)
    }
  }

  const move = async (index: number, dir: -1 | 1) => {
    const other = zones[index + dir]
    const cur = zones[index]
    if (!other || !cur) return
    // Re-number everything so equal sort_order values cannot block reordering.
    const order = zones.map((z) => z.id)
    ;[order[index], order[index + dir]] = [order[index + dir]!, order[index]!]
    await run(async () => {
      for (let i = 0; i < order.length; i++) {
        const { error } = await updateZone(order[i]!, { sort_order: i })
        if (error) return { error }
      }
      return { error: null }
    }, 'تم تغيير الترتيب.')
  }

  return (
    <section className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-sm space-y-4" aria-label="إدارة الزونات">
      <div>
        <h3 className="font-black text-slate-800">الزونات</h3>
        <p className="text-xs font-bold text-slate-400 mt-1">الزون الجديد يبدأ فارغًا؛ ارسم بلوكاته ووحداته من وضع التعديل في الخريطة ثم انشر التصميم.</p>
      </div>
      <ul className="divide-y divide-slate-100">
        {zones.map((z, i) => (
          <li key={z.id} className="flex items-center gap-3 py-3">
            {editingId === z.id ? (
              <>
                <input aria-label="اسم الزون" value={labelDraft} onChange={(e) => setLabelDraft(e.target.value)} className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold" autoFocus />
                <button type="button" aria-label="حفظ الاسم" disabled={busy || !labelDraft.trim()} onClick={() => void run(() => updateZone(z.id, { label: labelDraft.trim() }), 'تم تغيير اسم الزون.').then((ok) => ok && setEditingId(null))} className="p-2 rounded-lg bg-primary text-white disabled:opacity-40"><Check size={14} /></button>
                <button type="button" aria-label="إلغاء" onClick={() => setEditingId(null)} className="p-2 rounded-lg bg-slate-100 text-slate-500"><X size={14} /></button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => onSwitchZone(z.id)} className={`flex-1 text-right font-black ${z.id === activeMapId ? 'text-primary' : 'text-slate-700'}`}>
                  {z.labelAr}
                  {z.id === activeMapId && <span className="text-[10px] font-bold text-slate-400 mr-2">(الحالي)</span>}
                </button>
                <button type="button" aria-label="تحريك للأعلى" disabled={busy || i === 0} onClick={() => void move(i, -1)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-50 disabled:opacity-30"><ArrowUp size={14} /></button>
                <button type="button" aria-label="تحريك للأسفل" disabled={busy || i === zones.length - 1} onClick={() => void move(i, 1)} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-50 disabled:opacity-30"><ArrowDown size={14} /></button>
                <button type="button" aria-label={`إعادة تسمية ${z.labelAr}`} onClick={() => { setEditingId(z.id); setLabelDraft(z.labelAr) }} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-50"><Pencil size={14} /></button>
                <button type="button" aria-label={`حذف ${z.labelAr}`} disabled={busy || isBuiltInZone(z.id)} title={isBuiltInZone(z.id) ? 'الزونات الأساسية لا تُحذف' : undefined} onClick={() => setDeleteId(z.id)} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30"><Trash2 size={14} /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <input aria-label="اسم الزون الجديد" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="مثال: الزون الرابع" className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold" />
        <button
          type="button"
          disabled={busy || !newLabel.trim()}
          onClick={() =>
            void (async () => {
              setBusy(true)
              const { id, error } = await createZone(newLabel)
              setBusy(false)
              if (error || !id) return toast.error(error ?? 'تعذر إنشاء الزون.')
              setNewLabel('')
              toast.success('تم إنشاء الزون.')
              onSwitchZone(id)
            })()
          }
          className="flex items-center gap-1 px-4 rounded-xl bg-slate-900 text-white text-xs font-black disabled:opacity-40"
        >
          <Plus size={14} /> إضافة زون
        </button>
      </div>
      <ConfirmDialog
        open={deleteId !== null}
        title="حذف الزون"
        message="سيُحذف تصميم الزون وجميع وحداته وإعداداته نهائيًا. يُرفض الحذف إذا كانت فيه وحدات محجوزة أو مباعة."
        confirmLabel="حذف"
        cancelLabel="إلغاء"
        confirmVariant="danger"
        confirmLoading={busy}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          const id = deleteId!
          if (id === activeMapId) onSwitchZone('default')
          void run(() => deleteZone(id), 'تم حذف الزون.').then(() => setDeleteId(null))
        }}
      />
    </section>
  )
}
