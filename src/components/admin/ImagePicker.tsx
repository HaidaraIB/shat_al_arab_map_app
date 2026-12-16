import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ImagePlus, Images, Link2, Trash2, Upload, X } from 'lucide-react'
import { useToast } from '../ui/Toast'
import { ConfirmDialog } from '../map/ConfirmDialog'
import { LoadingSpinner } from '../ui/LoadingIndicator'
import {
  builtInImages,
  deleteUnitPlanImage,
  listUnitPlanLibrary,
  uploadUnitPlanImage,
  type LibraryImage,
} from '../../lib/unitPlanStorage'

type Props = {
  value: string[]
  onChange: (next: string[]) => void
  /** Shown faded when `value` is empty (what viewers see by inheritance). */
  inherited?: string[]
  inheritedLabel?: string
  disabled?: boolean
}

/** Ordered image list editor: upload, pick from library, add by URL, reorder, remove. */
export function ImagePicker({ value, onChange, inherited, inheritedLabel, disabled }: Props) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [urlDraft, setUrlDraft] = useState('')

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setUploading(true)
    const added: string[] = []
    try {
      for (const f of Array.from(files)) {
        if (!f.type.startsWith('image/')) {
          toast.error(`«${f.name}» ليس ملف صورة.`)
          continue
        }
        const { url, error } = await uploadUnitPlanImage(f)
        if (error || !url) toast.error(`تعذر رفع «${f.name}»: ${error}`)
        else added.push(url)
      }
      if (added.length) onChange([...value, ...added])
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= value.length) return
    const next = [...value]
    ;[next[i], next[j]] = [next[j]!, next[i]!]
    onChange(next)
  }

  const addUrl = () => {
    const u = urlDraft.trim()
    if (!/^(https?:\/\/|\/)/.test(u)) {
      toast.error('أدخل رابطًا يبدأ بـ https:// أو /')
      return
    }
    onChange([...value, u])
    setUrlDraft('')
  }

  const showInherited = value.length === 0 && inherited && inherited.length > 0

  return (
    <div className="space-y-2">
      <div className="flex gap-2 overflow-x-auto pb-1">
        {value.map((src, i) => (
          <div key={`${src}-${i}`} className="relative shrink-0 w-24 aspect-[4/3] rounded-xl overflow-hidden border-2 border-slate-200 bg-slate-50 group">
            <img src={src} alt={`صورة ${i + 1}`} className="w-full h-full object-cover" />
            <span className="absolute top-1 right-1 bg-slate-900/70 text-white text-[9px] font-black rounded px-1">{i + 1}</span>
            {!disabled && (
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-slate-900/60 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button type="button" aria-label="تحريك لليمين" onClick={() => move(i, -1)} className="p-1 text-white"><ChevronRight size={14} /></button>
                <button type="button" aria-label="إزالة الصورة" onClick={() => onChange(value.filter((_, k) => k !== i))} className="p-1 text-rose-300"><X size={14} /></button>
                <button type="button" aria-label="تحريك لليسار" onClick={() => move(i, 1)} className="p-1 text-white"><ChevronLeft size={14} /></button>
              </div>
            )}
          </div>
        ))}
        {showInherited &&
          inherited!.map((src, i) => (
            <div key={`inh-${src}-${i}`} className="shrink-0 w-24 aspect-[4/3] rounded-xl overflow-hidden border-2 border-dashed border-slate-200 opacity-50">
              <img src={src} alt="" className="w-full h-full object-cover" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
            </div>
          ))}
      </div>
      {showInherited && inheritedLabel && <p className="text-[10px] font-bold text-slate-400">{inheritedLabel}</p>}
      {!disabled && (
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void handleFiles(e.target.files)} />
          <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-[11px] font-black disabled:opacity-50">
            {uploading ? <LoadingSpinner size="sm" className="border-white/30 border-t-white" /> : <Upload size={13} />} رفع صور
          </button>
          <button type="button" onClick={() => setLibraryOpen(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-black hover:bg-slate-50">
            <Images size={13} /> من المكتبة
          </button>
          <div className="flex items-center gap-1 flex-1 min-w-[180px]">
            <input dir="ltr" value={urlDraft} onChange={(e) => setUrlDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addUrl()} placeholder="https://…" className="flex-1 min-w-0 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px]" aria-label="رابط صورة" />
            <button type="button" onClick={addUrl} className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50" aria-label="إضافة رابط"><Link2 size={13} /></button>
          </div>
          {value.length > 0 && (
            <button type="button" onClick={() => onChange([])} className="px-3 py-1.5 rounded-lg text-[11px] font-black text-slate-400 hover:text-rose-600">إزالة الكل</button>
          )}
        </div>
      )}
      {libraryOpen && (
        <LibraryModal
          onClose={() => setLibraryOpen(false)}
          onPick={(urls) => {
            onChange([...value, ...urls])
            setLibraryOpen(false)
          }}
        />
      )}
    </div>
  )
}

function LibraryModal({ onClose, onPick }: { onClose: () => void; onPick: (urls: string[]) => void }) {
  const toast = useToast()
  const [images, setImages] = useState<LibraryImage[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [toDelete, setToDelete] = useState<LibraryImage | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = async () => {
    const { images: uploaded, error } = await listUnitPlanLibrary()
    if (error) toast.error(`تعذر تحميل المكتبة: ${error}`)
    setImages([...uploaded, ...builtInImages()])
  }
  useEffect(() => {
    void load()
  }, [])

  const toggle = (url: string) => setPicked((p) => (p.includes(url) ? p.filter((u) => u !== url) : [...p, url]))

  return createPortal(
    <div className="fixed inset-0 z-[160] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="مكتبة الصور" dir="rtl">
      <button type="button" className="absolute inset-0 bg-slate-900/70" onClick={onClose} aria-label="إغلاق" />
      <div className="relative z-10 w-full max-w-3xl max-h-[85vh] bg-white rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between p-5 border-b border-slate-100">
          <h3 className="font-black text-slate-800 flex items-center gap-2"><ImagePlus size={18} /> مكتبة صور المخططات</h3>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="p-1.5 rounded-lg hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {!images ? (
            <div className="py-16 flex justify-center"><LoadingSpinner /></div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
              {images.map((img) => {
                const order = picked.indexOf(img.url)
                return (
                  <div key={img.url} className={`relative aspect-[4/3] rounded-xl overflow-hidden border-2 ${order >= 0 ? 'border-primary ring-2 ring-primary/30' : 'border-slate-100'}`}>
                    <button type="button" onClick={() => toggle(img.url)} className="w-full h-full" aria-pressed={order >= 0} aria-label={img.name}>
                      <img src={img.url} alt={img.name} className="w-full h-full object-cover" />
                    </button>
                    {order >= 0 && <span className="absolute top-1 right-1 bg-primary text-white text-[10px] font-black rounded-full w-5 h-5 flex items-center justify-center">{order + 1}</span>}
                    {img.path && (
                      <button type="button" onClick={() => setToDelete(img)} aria-label={`حذف ${img.name} من المكتبة`} className="absolute bottom-1 left-1 p-1 rounded-md bg-white/90 text-rose-600 hover:bg-white"><Trash2 size={12} /></button>
                    )}
                    {!img.path && <span className="absolute bottom-1 right-1 bg-white/90 text-slate-500 text-[9px] font-bold rounded px-1">{img.name}</span>}
                  </div>
                )
              })}
            </div>
          )}
        </div>
        <div className="p-4 border-t border-slate-100 flex items-center justify-between">
          <span className="text-xs font-bold text-slate-400">{picked.length} محددة</span>
          <button type="button" disabled={!picked.length} onClick={() => onPick(picked)} className="px-5 py-2 rounded-xl bg-primary text-white text-xs font-black disabled:opacity-40">إضافة المحدد</button>
        </div>
      </div>
      <ConfirmDialog
        open={toDelete !== null}
        title="حذف الصورة من المكتبة"
        message="ستُحذف الصورة نهائيًا. أي وحدة أو تصنيف يستخدمها لن يعرضها بعد الآن."
        confirmLabel="حذف"
        cancelLabel="إلغاء"
        confirmVariant="danger"
        confirmLoading={deleting}
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete?.path) return
          setDeleting(true)
          void deleteUnitPlanImage(toDelete.path).then(({ error }) => {
            setDeleting(false)
            if (error) toast.error(`تعذر الحذف: ${error}`)
            else {
              setPicked((p) => p.filter((u) => u !== toDelete.url))
              setImages((list) => list?.filter((i) => i.url !== toDelete.url) ?? null)
              toast.success('تم حذف الصورة.')
            }
            setToDelete(null)
          })
        }}
      />
    </div>,
    document.body,
  )
}
