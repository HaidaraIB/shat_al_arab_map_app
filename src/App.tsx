import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Building2, 
  CheckCircle2, 
  Circle, 
  Search, 
  Map as MapIcon, 
  LayoutGrid, 
  TrendingUp,
  Filter,
  LogOut,
  User as UserIcon,
  Users as UsersIcon,
  Settings,
  Bell,
  ChevronLeft,
  ChevronRight,
  Info,
  Maximize2,
  Minimize2,
  Save,
  RotateCcw,
  UserPlus,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  Table2,
  ListChecks,
} from 'lucide-react';
import { Unit, UnitStatus, Block } from './types';
import type { Plot, PlotStatus } from './types/map';
import { isUnitAvailableForSales, unitStatusDetailAr, unitStatusLabelAr } from './utils/plotStatus';
import type { MapData } from './types/map';
import { legacyBlocksFromMapData, enrichMapDataFromCategoryConfigs, applyCategoryTemplates, type TemplateApplyScope } from './utils/legacyBlocksFromMap';
import { MapCanvas } from './components/map/MapCanvas';
import { ConfirmDialog } from './components/map/ConfirmDialog';
import { UnitPlanGallery } from './components/UnitPlanGallery';
import { getUnitPlanImageUrls } from './utils/unitPlanImages';
import { SALES_ACTION_AR, describeLogDetails } from './utils/salesLogLabels';
import { LoadingIndicator, LoadingSpinner } from './components/ui/LoadingIndicator';
import { useToast } from './components/ui/Toast';
import { useMapStore, bootstrapPublicMap } from './store/mapStore';
import { getZoneConfig, useZonesStore, type MapZoneId } from './config/zones';
import { loadZones } from './lib/zonesRemote';
import { UnitsManager } from './components/admin/UnitsManager';
import { ZonesManager } from './components/admin/ZonesManager';
import {
  cloneZoneSettings,
  defaultZoneSettings,
  deriveCategoriesFromMap,
  fetchZonePublicSettings,
  fetchZoneSettings,
  legacyLocalZoneSettings,
  saveZonePublicSettings,
  saveZoneSettings,
  type ZonePublicSettings,
  type ZoneSettings,
} from './lib/zoneSettings';
import { persistPlotChanges, UNIT_COLUMNS, withMeta } from './lib/unitWrites';
import { applyStatusToPlot } from './utils/mapSupabaseSync';
import { UnitAdminFields } from './components/admin/UnitAdminFields';
import { ZoneSettingsPanel } from './components/admin/ZoneSettingsPanel';
import { useAuth } from './lib/auth';
import { getSupabase, isSupabaseConfigured } from './lib/supabase';
import { setPlotStateViewerIsAdmin } from './lib/mapRemote';
import { createEmployee, updateEmployee, deleteEmployee } from './lib/employees';
import type { Database } from './lib/database.types';
import type { UserRole } from './lib/database.types';

type SalesLogRow = Database['public']['Tables']['sales_log']['Row'];
type ProfileRow = Database['public']['Tables']['profiles']['Row'];

/** Matches Tailwind's `lg` breakpoint: below it the sidebar is an overlay drawer. */
const isDesktop = () => window.matchMedia('(min-width: 1024px)').matches;

export default function App() {
  const toast = useToast();
  const { profile, isAdmin, signOut } = useAuth();
  /** Saved (server) zone settings — admin only; null while loading or if loading failed. */
  const [zoneSettings, setZoneSettings] = useState<ZoneSettings | null>(null);
  const [draftSettings, setDraftSettings] = useState<ZoneSettings>(() => defaultZoneSettings());
  const [settingsOnServer, setSettingsOnServer] = useState(true);
  /** Distinguishes a real load failure from "still loading" (both leave zoneSettings null). */
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const [settingsNeedDerive, setSettingsNeedDerive] = useState(false);
  const [publicSettings, setPublicSettings] = useState<ZonePublicSettings>({ categoryImages: {} });
  const [draftPublicSettings, setDraftPublicSettings] = useState<ZonePublicSettings>({ categoryImages: {} });
  const [applyScopeOpen, setApplyScopeOpen] = useState(false);
  const [applyScope, setApplyScope] = useState<TemplateApplyScope>('following');
  const [settingsSaveLoading, setSettingsSaveLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<'all' | UnitStatus>('all');
  const [selectedUnit, setSelectedUnit] = useState<Unit | null>(null);
  const [view, setView] = useState<'dashboard' | 'map' | 'units' | 'settings' | 'sales_reports' | 'notifications' | 'profile' | 'users'>('map');
  const [unitsPreselect, setUnitsPreselect] = useState<string[]>([]);
  const [teamProfiles, setTeamProfiles] = useState<ProfileRow[]>([]);
  const [salesLog, setSalesLog] = useState<SalesLogRow[]>([]);
  const [reservationDuration, setReservationDuration] = useState<number>(24);
  const manualCollectionRate = zoneSettings?.collectionRate ?? null;
  const [isEditingCollection, setIsEditingCollection] = useState(false);
  const [tempCollection, setTempCollection] = useState<string>('');

  const [isSidebarOpen, setIsSidebarOpen] = useState(isDesktop);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [bookingName, setBookingName] = useState('');
  const [bookingNote, setBookingNote] = useState('');
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<ProfileRow | null>(null)
  const [pendingEmployeeUpdate, setPendingEmployeeUpdate] = useState<null | {
    userId: string
    userName: string
    name: string
    role: UserRole
    nextRole: UserRole
  }>(null)
  const [deleteEmployeeRequest, setDeleteEmployeeRequest] = useState<null | {
    userId: string
    userName: string
  }>(null)
  const [signOutActionLoading, setSignOutActionLoading] = useState(false)
  const [employeeSaveLoading, setEmployeeSaveLoading] = useState(false)
  const [deleteEmployeeLoading, setDeleteEmployeeLoading] = useState(false)
  const selectedPlotIdsOnMap = useMapStore((s) => s.selectedPlotIds);
  const plotSelectionOpensUnitModal = useMapStore((s) => s.plotSelectionOpensUnitModal);
  const hoveredPlotIdOnMap = useMapStore((s) => s.hoveredPlotId);
  const mapData = useMapStore((s) => s.map);
  const activeMapId = useMapStore((s) => s.activeMapId);
  const zoneLoading = useMapStore((s) => s.zoneLoading);
  const setActiveMapId = useMapStore((s) => s.setActiveMapId);
  const zones = useZonesStore((s) => s.zones);
  const activeZone = useMemo(() => getZoneConfig(activeMapId), [activeMapId, zones]);

  const handleZoneChange = React.useCallback((nextZoneId: MapZoneId) => {
    if (nextZoneId === activeMapId || zoneLoading) return
    setActiveMapId(nextZoneId)
  }, [activeMapId, zoneLoading, setActiveMapId])

  // Zone settings live on the server; sales only read the public part (category images).
  useEffect(() => {
    let cancelled = false
    setSettingsNeedDerive(false)
    void fetchZonePublicSettings(activeMapId).then((ps) => {
      if (cancelled) return
      setPublicSettings(ps)
      setDraftPublicSettings(ps)
    })
    if (!isAdmin) {
      setZoneSettings(null)
      return () => { cancelled = true }
    }
    setZoneSettings(null)
    setSettingsLoadFailed(false)
    void fetchZoneSettings(activeMapId).then(({ settings, error }) => {
      if (cancelled) return
      if (error) {
        setSettingsLoadFailed(true)
        toast.error(`تعذر تحميل إعدادات الزون: ${error}`)
        return
      }
      // First run after the move: adopt what this browser had, else read templates from unit values.
      const local = settings ? null : legacyLocalZoneSettings(activeMapId)
      const next = settings ?? local ?? defaultZoneSettings()
      setZoneSettings(next)
      setDraftSettings(cloneZoneSettings(next))
      setSettingsOnServer(!!settings)
      setSettingsNeedDerive(!settings && !local)
      setReservationDuration(next.reservationHours)
    })
    return () => { cancelled = true }
  }, [activeMapId, isAdmin])

  useEffect(() => {
    if (!settingsNeedDerive || zoneLoading || !mapData.plots.length) return
    const next = { ...defaultZoneSettings(), categories: deriveCategoriesFromMap(mapData) }
    setZoneSettings(next)
    setDraftSettings(cloneZoneSettings(next))
    setSettingsNeedDerive(false)
  }, [settingsNeedDerive, zoneLoading, mapData])

  useEffect(() => {
    // Role is known here (RequireAuth gates App on a loaded profile).
    setPlotStateViewerIsAdmin(isAdmin)
    void bootstrapPublicMap()
    void loadZones().then(({ error }) => error && console.warn('[zones]', error))
  }, [])

  const SALES_ALLOWED_VIEWS = ['map', 'profile'] as const
  useEffect(() => {
    if (!isAdmin && !SALES_ALLOWED_VIEWS.includes(view as typeof SALES_ALLOWED_VIEWS[number])) {
      setView('map')
    }
  }, [isAdmin, view])

  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase || !isAdmin) return

    void supabase
      .from('sales_log')
      .select('*')
      .eq('map_id', activeMapId)
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data }) => {
        setSalesLog((data ?? []) as SalesLogRow[])
      })

    const ch = supabase
      .channel(`sales_log_ins_${activeMapId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sales_log' },
        (payload) => {
          const row = payload.new as SalesLogRow
          if (row.map_id !== activeMapId) return
          setSalesLog((prev) => [row, ...prev].slice(0, 200))
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(ch)
    }
  }, [activeMapId, isAdmin])

  const reloadTeamProfiles = React.useCallback(async () => {
    const supabase = getSupabase()
    if (!supabase) return
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: true })
    setTeamProfiles((data ?? []) as ProfileRow[])
  }, [])

  useEffect(() => {
    if (!isAdmin) {
      setTeamProfiles([])
      return
    }
    void reloadTeamProfiles()
  }, [isAdmin, view, reloadTeamProfiles])

  const data = useMemo(
    () => legacyBlocksFromMapData(enrichMapDataFromCategoryConfigs(mapData, zoneSettings?.categories ?? {})),
    [mapData, zoneSettings],
  );

  const soldUnits = useMemo(() => {
    return data.flatMap(b => b.units.filter(u => u.status === UnitStatus.SOLD));
  }, [data]);

  const recentSoldUnits = useMemo(() => {
    return [...soldUnits].slice(0, 10);
  }, [soldUnits]);

  const stats = useMemo(() => {
    let total = 0, sold = 0, reserved = 0, employeeReserved = 0;
    data.forEach(block => {
      block.units.forEach(unit => {
        total++;
        if (unit.status === UnitStatus.SOLD) sold++;
        if (unit.status === UnitStatus.RESERVED) reserved++;
        if (unit.status === UnitStatus.EMPLOYEE_RESERVED) employeeReserved++;
      });
    });
    const occupied = sold + reserved + employeeReserved;
    return {
      total, sold, reserved, employeeReserved, available: total - occupied,
      percentage: Math.round((occupied / total) * 100)
    };
  }, [data]);

  const handleBooking = async (unitId: string, status: UnitStatus, name?: string, note?: string, durationHours?: number) => {
    const reservedUntil =
      status === UnitStatus.RESERVED && durationHours
        ? new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString()
        : undefined
    setBookingName('')
    setBookingNote('')
    const { error } = await persistPlotChanges(
      activeMapId,
      [unitId],
      (p) => applyStatusToPlot(p, status as PlotStatus, { customerName: name, note, reservedUntil }),
      UNIT_COLUMNS.status,
    )
    if (error) toast.error(`تعذر الحفظ على الخادم: ${error}`)
  }

  /** Initial / employee hold → final sale, keeping the customer and note. */
  const confirmAsSold = async (unitId: string) => {
    const { error } = await persistPlotChanges(
      activeMapId,
      [unitId],
      (p) => ({ ...withMeta(p, { reservedAt: undefined, reservedUntil: undefined }), status: 'sold' }),
      UNIT_COLUMNS.status,
    )
    if (error) toast.error(`تعذر الحفظ على الخادم: ${error}`)
    else toast.success('تم تثبيت الحجز النهائي.')
  }

  const unitById = useMemo(() => {
    const m = new Map<string, Unit>();
    for (const b of data) for (const u of b.units) m.set(u.id, u);
    return m;
  }, [data]);

  const openUnitModal = (unit: Unit, options?: { fromSettingsPreview?: boolean }) => {
    if (!isAdmin && !isUnitAvailableForSales(unit.status)) return
    const resolved = options?.fromSettingsPreview ? unit : (unitById.get(unit.id) ?? unit);
    setSelectedUnit(resolved);
  };

  useEffect(() => {
    if (!selectedUnit || view === 'settings') return;
    const fresh = unitById.get(selectedUnit.id);
    if (fresh) setSelectedUnit(fresh);
  }, [unitById, selectedUnit?.id, view]);

  const mapFocusedUnit = useMemo(() => {
    const id = hoveredPlotIdOnMap || selectedPlotIdsOnMap[0] || null;
    if (!id) return null;
    const u = unitById.get(id) || null;
    if (!u) return null;
    if (!isAdmin && !isUnitAvailableForSales(u.status)) return null;
    return u;
  }, [hoveredPlotIdOnMap, selectedPlotIdsOnMap, unitById, isAdmin]);

  useEffect(() => {
    if (selectedPlotIdsOnMap.length !== 1 || !plotSelectionOpensUnitModal) return;
    const u = unitById.get(selectedPlotIdsOnMap[0]);
    useMapStore.setState({ plotSelectionOpensUnitModal: false });
    if (u && (isAdmin || isUnitAvailableForSales(u.status))) openUnitModal(u);
  }, [selectedPlotIdsOnMap, plotSelectionOpensUnitModal, unitById, isAdmin]);

  const filteredData = useMemo(() => {
    return data.map(block => ({
      ...block,
      units: block.units.filter(u => {
        const q = searchTerm.toLowerCase();
        const matchesSearch =
          u.id.toLowerCase().includes(q) ||
          (u.propertyCode?.toLowerCase().includes(q) ?? false) ||
          u.number.toLowerCase().includes(q) ||
          u.block.toLowerCase().includes(q);
        const matchesFilter = filter === 'all' || u.status === filter;
        return matchesSearch && matchesFilter;
      })
    })).filter(b => b.units.length > 0);
  }, [data, searchTerm, filter]);

  const settingsDirty =
    !settingsOnServer ||
    JSON.stringify(draftSettings) !== JSON.stringify(zoneSettings) ||
    JSON.stringify(draftPublicSettings) !== JSON.stringify(publicSettings)
  const categoriesDirty =
    JSON.stringify(draftSettings.categories) !== JSON.stringify(zoneSettings?.categories ?? null)

  const scopeCounts = useMemo(() => {
    if (!applyScopeOpen || !zoneSettings) return null
    const count = (scope: TemplateApplyScope) =>
      applyCategoryTemplates(mapData, draftSettings.categories, zoneSettings.categories, scope).changedIds.length
    return { following: count('following'), available: count('available'), all: count('all') }
  }, [applyScopeOpen, zoneSettings, draftSettings, mapData])

  const commitSettings = async (scope: TemplateApplyScope) => {
    if (!zoneSettings) return
    setSettingsSaveLoading(true)
    try {
      if (scope !== 'none') {
        const { map: next, changedIds } = applyCategoryTemplates(
          mapData,
          draftSettings.categories,
          zoneSettings.categories,
          scope,
        )
        if (changedIds.length) {
          const byId = new Map(next.plots.map((p) => [p.id, p]))
          const { error } = await persistPlotChanges(activeMapId, changedIds, (p) => byId.get(p.id) ?? null, UNIT_COLUMNS.template)
          if (error) {
            toast.error(`لم تُحدَّث الوحدات: ${error}`)
            return
          }
        }
      }
      const publicChanged = JSON.stringify(draftPublicSettings) !== JSON.stringify(publicSettings)
      const [a, b] = await Promise.all([
        saveZoneSettings(activeMapId, draftSettings),
        publicChanged ? saveZonePublicSettings(activeMapId, draftPublicSettings) : Promise.resolve({ error: null }),
      ])
      if (a.error || b.error) {
        toast.error(`تعذر حفظ الإعدادات: ${[a.error, b.error].filter(Boolean).join(' · ')}`)
        return
      }
      setZoneSettings(cloneZoneSettings(draftSettings))
      setPublicSettings(draftPublicSettings)
      setSettingsOnServer(true)
      setApplyScopeOpen(false)
      setReservationDuration(draftSettings.reservationHours)
      toast.success('تم حفظ إعدادات الزون على الخادم.')
    } finally {
      setSettingsSaveLoading(false)
    }
  }

  const handleSaveProjectSettings = () => {
    if (categoriesDirty && zoneSettings) {
      setApplyScope('following')
      setApplyScopeOpen(true)
    } else void commitSettings('none')
  }

  const saveCollectionRate = async (value: number | null) => {
    if (!zoneSettings) return
    const next = { ...zoneSettings, collectionRate: value }
    const { error } = await saveZoneSettings(activeMapId, next)
    if (error) {
      toast.error(`تعذر حفظ نسبة التحصيل: ${error}`)
      return
    }
    setZoneSettings(next)
    setDraftSettings((d) => ({ ...d, collectionRate: value }))
    setSettingsOnServer(true)
  }

  const handleConfirmSignOut = async () => {
    setSignOutActionLoading(true)
    try {
      await signOut()
      setSignOutConfirmOpen(false)
    } finally {
      setSignOutActionLoading(false)
    }
  }

  const handleConfirmEmployeeUpdate = async () => {
    if (!pendingEmployeeUpdate) return
    const { userId, name, role } = pendingEmployeeUpdate
    setEmployeeSaveLoading(true)
    try {
      const res = await updateEmployee(userId, { name, role })
      if (res.ok === false) {
        toast.error(res.error)
        return
      }
      await reloadTeamProfiles()
      setPendingEmployeeUpdate(null)
      setEditingEmployee(null)
      toast.success('تم تحديث بيانات الموظف.')
    } finally {
      setEmployeeSaveLoading(false)
    }
  }

  const handleConfirmDeleteEmployee = async () => {
    if (!deleteEmployeeRequest) return
    setDeleteEmployeeLoading(true)
    try {
      const res = await deleteEmployee(deleteEmployeeRequest.userId)
      if (res.ok === false) {
        toast.error(res.error)
        return
      }
      await reloadTeamProfiles()
      setDeleteEmployeeRequest(null)
      toast.success('تم حذف الموظف.')
    } finally {
      setDeleteEmployeeLoading(false)
    }
  }

  return (
    <div className={`min-h-dvh flex bg-slate-100 font-sans text-slate-800 selection:bg-primary/20 selection:text-primary ${view === 'map' ? 'overflow-visible' : 'overflow-hidden'}`} dir="rtl">
      {/* Sidebar: inline on desktop, overlay drawer on phones */}
      <AnimatePresence>
        {isSidebarOpen && !isFullscreen && (
          <motion.div
            key="sidebar-backdrop"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[55] bg-slate-900/40 lg:hidden"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}
        {isSidebarOpen && !isFullscreen && (
          <motion.aside
            key="sidebar"
            initial={{ x: 300 }} animate={{ x: 0 }} exit={{ x: 300 }}
            className="fixed inset-y-0 right-0 z-[60] w-64 max-w-[80vw] lg:static lg:z-50 lg:max-w-none bg-white border-l border-slate-200 flex flex-col shadow-xl"
            onClick={(e) => { if (!isDesktop() && (e.target as HTMLElement).closest('button')) setIsSidebarOpen(false) }}
          >
            <div className="p-6 pb-2 border-b border-slate-50">
              <div className="flex items-center gap-3 text-primary">
                <div className="p-2 bg-primary rounded-lg text-white shadow-lg shadow-primary/20">
                  <Building2 size={24} />
                </div>
                <h1 className="font-extrabold text-lg tracking-tight">شط العرب</h1>
              </div>
            </div>
            <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
              {isAdmin && (
                <SidebarItem icon={<LayoutGrid size={20} />} label="لوحة التحكم" active={view === 'dashboard'} onClick={() => setView('dashboard')} />
              )}
              <SidebarItem icon={<MapIcon size={20} />} label="خريطة المدينة" active={view === 'map'} onClick={() => setView('map')} />
              {isAdmin && (
                <SidebarItem icon={<Table2 size={20} />} label="إدارة الوحدات" active={view === 'units'} onClick={() => setView('units')} />
              )}
              {isAdmin && (
                <>
                  <div className="pt-4 pb-2 px-3 text-[10px] font-bold text-slate-400 uppercase tracking-widest">الإحصائيات</div>
                  <SidebarItem icon={<TrendingUp size={20} />} label="تقارير البيع" active={view === 'sales_reports'} onClick={() => setView('sales_reports')} />
                  <SidebarItem icon={<Bell size={20} />} label="التنبيهات" badge={salesLog.length.toString()} active={view === 'notifications'} onClick={() => setView('notifications')} />
                  <div className="pt-4 pb-2 px-3 text-[10px] font-bold text-slate-400 uppercase tracking-widest">الإدارة</div>
                  <SidebarItem icon={<UsersIcon size={20} />} label="موظفي المبيعات" active={view === 'users'} onClick={() => setView('users')} />
                </>
              )}
            </nav>
            <div className="p-4 border-t border-slate-100 space-y-1">
              <SidebarItem icon={<UserIcon size={20} />} label="الملف الشخصي" active={view === 'profile'} onClick={() => setView('profile')} />
              {isAdmin && (
                <SidebarItem icon={<Settings size={20} />} label="الإعدادات" active={view === 'settings'} onClick={() => setView('settings')} />
              )}
              <SidebarItem
                icon={<LogOut size={20} />}
                label="خروج"
                className="text-red-500 hover:bg-red-50"
                onClick={() => setSignOutConfirmOpen(true)}
              />
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className={`flex-1 min-w-0 flex flex-col h-dvh relative ${view === 'map' ? 'overflow-visible min-h-0' : 'overflow-hidden'}`}>
        {!isFullscreen && (
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            aria-label={isSidebarOpen ? 'إخفاء القائمة' : 'إظهار القائمة'}
            className="absolute top-3 right-3 md:top-6 md:right-6 z-50 p-2 bg-white rounded-lg border border-slate-200 shadow-sm hover:bg-slate-50 transition-colors"
          >
            {/* Sidebar sits on the right (RTL) and closes toward the right */}
            {isSidebarOpen ? <ChevronRight size={20} /> : <div className="p-0.5"><LayoutGrid size={20} /></div>}
          </button>
        )}

        {!isFullscreen && (
          <header className="min-h-16 md:min-h-20 bg-white border-b border-slate-200 pl-4 md:pl-8 pr-16 md:pr-20 py-3 md:py-4 flex flex-wrap items-center justify-between shrink-0 z-40 gap-2 md:gap-4">
          <div className="flex items-center gap-3 md:gap-4 bg-slate-100 rounded-2xl px-4 py-2 order-last basis-full md:order-none md:basis-auto md:flex-1 min-w-0 md:max-w-lg border border-slate-200/50">
            <Search size={18} className="text-slate-400" />
            <input 
              type="text" placeholder="ابحث عن وحدة أو بلوك..."
              className="bg-transparent border-none outline-none text-sm w-full font-medium"
              value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <ZoneTabBar activeMapId={activeMapId} loading={zoneLoading} onChange={handleZoneChange} />
          <div className="flex bg-slate-100 rounded-xl p-1 border border-slate-200/50 hidden md:flex shrink-0">
            <FilterTab active={filter === 'all'} onClick={() => setFilter('all')}>الكل</FilterTab>
            <FilterTab active={filter === UnitStatus.AVAILABLE} onClick={() => setFilter(UnitStatus.AVAILABLE)}>المتبقية</FilterTab>
            <FilterTab active={filter === UnitStatus.SOLD} onClick={() => setFilter(UnitStatus.SOLD)}>المباعة</FilterTab>
          </div>
        </header>
        )}

        <div className={`flex-1 relative min-h-0 ${view === 'map' ? 'overflow-visible' : 'overflow-hidden'}`}>
          <AnimatePresence mode="wait">
            {view === 'dashboard' ? (
              <motion.div key="dashboard" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }} className="h-full overflow-y-auto p-4 md:p-8 space-y-6 md:space-y-8">
                <div>
                  <h2 className="text-2xl font-black text-slate-900 tracking-tight">لوحة التحكم — {activeZone.labelAr}</h2>
                  <p className="text-slate-400 font-bold mt-1 text-sm">إحصائيات ووحدات {activeZone.labelAr}</p>
                </div>
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 md:gap-6">
                  <StatCard label="إجمالي الوحدات" value={stats.total} icon={<Building2 className="text-blue-500" />} sub={activeZone.labelAr} />
                  <StatCard label="الوحدات المباعة" value={stats.sold} icon={<CheckCircle2 className="text-red-600" />} sub={`${stats.percentage}% مباع`} />
                  <StatCard label="الوحدات المتبقية" value={stats.available} icon={<Circle className="text-amber-500" />} sub={`${100 - stats.percentage}% متبقي`} />
                  <div className="bg-primary rounded-3xl p-4 md:p-6 text-white shadow-lg shadow-primary/20 relative overflow-hidden group">
                    <TrendingUp className="absolute -bottom-2 -right-2 opacity-20" size={80} />
                    <div className="flex justify-between items-start relative z-10">
                      <span className="text-sm font-bold opacity-80">نسبة التحصيل</span>
                      <button 
                        onClick={() => {
                          setTempCollection((manualCollectionRate !== null ? manualCollectionRate : stats.percentage).toString());
                          setIsEditingCollection(true);
                        }}
                        className="opacity-0 group-hover:opacity-100 transition-opacity p-1.5 bg-white/10 hover:bg-white/20 rounded-xl"
                      >
                        <Settings size={14} />
                      </button>
                    </div>
                    {isEditingCollection ? (
                      <div className="mt-2 flex items-center gap-2 relative z-10">
                        <input 
                          type="number"
                          className="w-20 bg-white/10 border border-white/20 rounded-xl px-2 py-1 text-2xl font-black outline-none focus:ring-2 focus:ring-white/40"
                          value={tempCollection}
                          onChange={(e) => setTempCollection(e.target.value)}
                          onBlur={() => {
                            const val = parseFloat(tempCollection);
                            if (!isNaN(val)) void saveCollectionRate(val);
                            setIsEditingCollection(false);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              const val = parseFloat(tempCollection);
                              if (!isNaN(val)) void saveCollectionRate(val);
                              setIsEditingCollection(false);
                            }
                          }}
                          autoFocus
                        />
                        <span className="text-2xl font-black">%</span>
                      </div>
                    ) : (
                      <div className="mt-2 relative z-10">
                        <h3 className="text-4xl font-black">{manualCollectionRate !== null ? manualCollectionRate : stats.percentage}%</h3>
                        <div className="mt-3 flex items-center gap-2">
                           <div className="flex-1 h-2 bg-white/20 rounded-full overflow-hidden">
                             <motion.div 
                               initial={{ width: 0 }}
                               animate={{ width: `${manualCollectionRate !== null ? manualCollectionRate : stats.percentage}%` }}
                               className="h-full bg-white shadow-[0_0_15px_rgba(255,255,255,0.8)]"
                             />
                           </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                <div className="space-y-12">
                  {filteredData.map(block => (
                    <div key={block.id} className="space-y-4">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                        <h2 className="text-xl font-black">{block.name}</h2>
                        <span className="text-xs font-bold text-slate-400">{block.units.length} وحدة</span>
                      </div>
                      <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-12 xl:grid-cols-16 gap-2">
                        {block.units.map(u => (
                          <UnitBox key={u.id} unit={u} onClick={() => openUnitModal(u)} />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </motion.div>
            ) : view === 'sales_reports' ? (
              <motion.div key="sales_reports" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }} className="h-full overflow-y-auto p-4 md:p-8 space-y-6 md:space-y-8">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">تقارير المبيعات — {activeZone.labelAr}</h2>
                    <p className="text-slate-400 font-bold mt-1 text-sm">مبيعات وعمليات {activeZone.labelAr} فقط</p>
                  </div>
                  <div className="flex gap-4">
                    <div className="px-6 py-3 bg-red-600 text-white rounded-2xl shadow-lg shadow-red-900/25 flex items-center gap-3">
                      <TrendingUp size={20} />
                      <div className="flex flex-col">
                        <span className="text-[10px] font-bold opacity-80">إجمالي المبيعات</span>
                        <span className="text-xl font-black tabular-nums">{soldUnits.reduce((acc, u) => acc + (u.price || 0), 0).toLocaleString()} <span className="text-xs">IQD</span></span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {data.map(block => {
                    const blockSold = block.units.filter(u => u.status === UnitStatus.SOLD);
                    if (blockSold.length === 0) return null;
                    return (
                      <div key={block.id} className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-sm transition-all hover:shadow-md">
                        <div className="flex justify-between items-center mb-4">
                          <h4 className="font-black text-lg text-slate-800 tracking-tight">{block.name}</h4>
                          <span className="px-3 py-1 bg-red-100 text-red-800 rounded-xl text-[10px] font-black">{blockSold.length} مبيع</span>
                        </div>
                        <div className="space-y-3">
                          <div className="flex justify-between text-xs font-bold text-slate-400">
                            <span>القيمة الإجمالية</span>
                            <span className="text-red-700">{blockSold.reduce((acc, u) => acc + (u.price || 0), 0).toLocaleString()} IQD</span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                            <div className="h-full bg-red-600" style={{ width: `${(blockSold.length / block.units.length) * 100}%` }} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="bg-white rounded-2xl md:rounded-[40px] border border-slate-200 shadow-xl overflow-hidden">
                  <div className="p-6 border-b border-slate-100 bg-slate-50/50">
                    <h3 className="font-black text-slate-800">سجل المبيعات (قاعدة البيانات)</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-right border-collapse whitespace-nowrap">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-100">
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">التاريخ</th>
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">الإجراء</th>
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">الوحدة</th>
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">العميل</th>
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">التفاصيل</th>
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">بواسطة</th>
                          <th className="p-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-left">القيمة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {salesLog.slice(0, 80).map((row) => {
                          const u = unitById.get(row.plot_id)
                          return (
                            <tr
                              key={row.id}
                              className="hover:bg-slate-50 transition-colors cursor-pointer"
                              onClick={() => u && openUnitModal(u)}
                            >
                              <td className="p-4 text-xs font-medium text-slate-500">
                                {new Date(row.created_at).toLocaleString('ar-IQ')}
                              </td>
                              <td className="p-4 font-bold text-slate-700">{SALES_ACTION_AR[row.action] ?? row.action}</td>
                              <td className="p-4 font-black">{u?.propertyCode ?? row.plot_id}</td>
                              <td className="p-4 font-bold text-slate-700">{row.customer_name || '—'}</td>
                              <td className="p-4 text-xs text-slate-500 whitespace-normal min-w-48">{describeLogDetails(row.details) || '—'}</td>
                              <td className="p-4 text-xs font-bold text-slate-500">{teamProfiles.find((t) => t.id === row.actor_id)?.name ?? (row.actor_id ? '—' : 'النظام')}</td>
                              <td
                                className={`p-4 text-left font-black ${
                                  row.action === 'sold' ? 'text-red-600' : 'text-primary'
                                }`}
                              >
                                {row.price != null ? `${Number(row.price).toLocaleString()} IQD` : '—'}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </motion.div>
            ) : view === 'notifications' ? (
              <motion.div key="notifications" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.05 }} className="h-full overflow-y-auto p-4 md:p-8 space-y-6 max-w-3xl mx-auto">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight">التنبيهات — {activeZone.labelAr}</h2>
                    <p className="text-slate-400 font-bold mt-1 tracking-tight">سجل العمليات الأخير لـ {activeZone.labelAr}</p>
                  </div>
                  <div className="p-4 bg-white border border-slate-200 rounded-[24px] shadow-sm flex items-center gap-4">
                    <Bell className="text-amber-500" />
                    <span className="font-black text-lg tabular-nums">{salesLog.length}</span>
                  </div>
                </div>

                <div className="space-y-4">
                  {salesLog.slice(0, 40).map((row, idx) => {
                    const u = unitById.get(row.plot_id)
                    const title = `${SALES_ACTION_AR[row.action] ?? row.action}: ${u?.propertyCode ?? row.plot_id}`
                    const detailText = describeLogDetails(row.details)
                    const iconAccent =
                      row.action === 'sold'
                        ? 'bg-red-100 text-red-600 group-hover:bg-red-600 group-hover:text-white'
                        : row.action === 'reserved'
                          ? 'bg-amber-100 text-amber-700 group-hover:bg-amber-600 group-hover:text-white'
                          : row.action === 'employee_reserved'
                            ? 'bg-violet-100 text-violet-700 group-hover:bg-violet-600 group-hover:text-white'
                          : 'bg-primary/10 text-primary group-hover:bg-primary group-hover:text-white'
                    const customerAccent =
                      row.action === 'sold'
                        ? 'text-red-700'
                        : row.action === 'reserved'
                          ? 'text-amber-800'
                          : row.action === 'employee_reserved'
                            ? 'text-violet-800'
                          : 'text-primary'
                    return (
                      <motion.div
                        key={row.id}
                        initial={{ opacity: 0, x: 20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: idx * 0.03 }}
                        className="bg-white p-6 rounded-[32px] border border-slate-200 shadow-sm flex items-center gap-6 hover:shadow-md transition-all cursor-pointer group"
                        onClick={() => u && openUnitModal(u)}
                      >
                        <div
                          className={`shrink-0 w-12 h-12 rounded-2xl flex items-center justify-center transition-colors ${iconAccent}`}
                        >
                          <CheckCircle2 size={24} />
                        </div>
                        <div className="flex-1">
                          <div className="flex justify-between items-start mb-1">
                            <h4 className="font-black text-slate-800">{title}</h4>
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                              {new Date(row.created_at).toLocaleString('ar-IQ')}
                            </span>
                          </div>
                          <p className="text-sm text-slate-500 font-medium leading-relaxed" dir="rtl">
                            {row.customer_name ? (
                              <>
                                العميل: <span className={`font-black ${customerAccent}`}>{row.customer_name}</span>
                                {row.price != null && (
                                  <>
                                    {' · '}
                                    القيمة:{' '}
                                    <span className="font-bold text-slate-800">{Number(row.price).toLocaleString()} IQD</span>
                                  </>
                                )}
                              </>
                            ) : !detailText ? (
                              <span className="text-slate-400">—</span>
                            ) : null}
                          </p>
                          {detailText && <p className="text-xs text-slate-500 font-medium mt-1">{detailText}</p>}
                        </div>
                      </motion.div>
                    )
                  })}
                  {salesLog.length === 0 && (
                    <div className="py-20 text-center text-slate-300">
                      <Bell size={48} className="mx-auto mb-4 opacity-20" />
                      <p className="font-black text-xl">لا توجد تنبيهات حالية</p>
                      <p className="text-sm font-bold opacity-60">سيتم عرض النشاطات هنا عند حجز الوحدات</p>
                    </div>
                  )}
                </div>
              </motion.div>
            ) : view === 'profile' ? (
              <motion.div key="profile" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }} className="h-full min-h-0 overflow-y-auto p-4 pb-8 md:p-12 md:pb-16 flex flex-col items-center">
                <div className="w-full max-w-2xl shrink-0 bg-white rounded-3xl md:rounded-[48px] border border-slate-200 shadow-2xl flex flex-col items-center p-6 pb-8 md:p-12 md:pb-14 relative">
                   <div className="absolute top-0 left-0 right-0 h-40 bg-primary/5 -z-10" />
                   <div className="w-24 h-24 md:w-32 md:h-32 rounded-3xl md:rounded-[40px] bg-white border-4 border-white shadow-2xl flex items-center justify-center text-primary mb-6 group overflow-hidden">
                     <UserIcon size={64} className="group-hover:scale-110 transition-transform" />
                   </div>
                   <h2 className="text-2xl md:text-4xl font-black text-slate-900 tracking-tight">
                     {profile?.name || (isAdmin ? 'مدير' : 'مندوب')}
                   </h2>
                   <p className="text-slate-400 font-bold mb-2 uppercase tracking-widest text-xs">
                     {isAdmin ? 'أدمن مبيعات' : 'مندوب مبيعات'}
                   </p>
                   
                   <div className="w-full grid grid-cols-2 gap-4 mb-8">
                     <div className="p-6 bg-slate-50 rounded-[32px] border border-slate-100 flex flex-col items-center gap-2">
                       <CheckCircle2 className="text-green-500" size={24} />
                       <span className="text-xs font-black text-slate-400 uppercase tracking-widest">إجمالي المبيعات</span>
                       <span className="text-2xl font-black text-slate-800">{soldUnits.length}</span>
                     </div>
                     <div className="p-6 bg-slate-50 rounded-[32px] border border-slate-100 flex flex-col items-center gap-2">
                       <TrendingUp className="text-primary" size={24} />
                       <span className="text-xs font-black text-slate-400 uppercase tracking-widest">نسبة الإنجاز</span>
                       <span className="text-2xl font-black text-slate-800">{stats.percentage}%</span>
                     </div>
                   </div>

                   <div className="w-full space-y-3">
                     <div className="flex items-center justify-between p-5 bg-white border border-slate-100 rounded-3xl hover:border-primary/20 transition-all cursor-pointer group">
                        <div className="flex items-center gap-4">
                          <Settings className="text-slate-400 group-hover:text-primary transition-colors" />
                          <span className="font-bold text-slate-700">تعديل ملف المستخدم</span>
                        </div>
                        <ChevronLeft size={20} className="text-slate-300" />
                     </div>
                     <div className="flex items-center justify-between p-5 bg-white border border-slate-100 rounded-3xl hover:border-primary/20 transition-all cursor-pointer group">
                        <div className="flex items-center gap-4">
                          <Bell className="text-slate-400 group-hover:text-primary transition-colors" />
                          <span className="font-bold text-slate-700">تفضيلات التنبيهات</span>
                        </div>
                        <ChevronLeft size={20} className="text-slate-300" />
                     </div>
                   </div>

                   <button
                     type="button"
                    onClick={() => setSignOutConfirmOpen(true)}
                     className="mt-12 w-full text-red-600 font-black text-sm bg-red-50 hover:bg-red-100 px-8 py-4 rounded-2xl transition-all"
                   >
                     تسجيل الخروج من النظام
                   </button>
                </div>
              </motion.div>
            ) : view === 'users' ? (
              <motion.div key="users" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.05 }} className="h-full overflow-y-auto p-4 md:p-12 flex flex-col gap-6 md:gap-8">
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                  <div>
                    <h2 className="text-2xl md:text-4xl font-black text-slate-900 tracking-tight">موظفي المبيعات</h2>
                    <p className="text-slate-400 font-bold mt-1 tracking-tight">
                      المستخدمون المسجّلون في نظام التوثيق السحابي. أضِف موظفًا جديدًا أو عدّل/احذف الحسابات الحالية من البطاقات أدناه.
                    </p>
                  </div>
                </div>

                <AddEmployeeForm onCreated={() => void reloadTeamProfiles()} />

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {teamProfiles.map((user) => (
                    <motion.div
                      key={user.id}
                      layout
                      className="bg-white p-5 md:p-8 rounded-3xl md:rounded-[40px] border border-slate-200 shadow-sm relative group overflow-hidden"
                    >
                      <div className="absolute top-0 left-0 right-0 h-24 bg-slate-50 -z-10" />
                      <div className="flex items-start justify-between">
                        <div className="w-16 h-16 rounded-2xl bg-white border-2 border-white shadow-xl flex items-center justify-center text-primary mb-4">
                          <UserIcon size={32} />
                        </div>
                        <span
                          className={`px-3 py-1 rounded-xl text-[10px] font-black uppercase ${user.role === 'admin' ? 'bg-amber-100 text-amber-700' : user.role === 'pending' ? 'bg-slate-100 text-slate-500' : 'bg-primary/10 text-primary'}`}
                        >
                          {user.role === 'admin' ? 'مدير' : user.role === 'pending' ? 'غير مفعّل' : 'مندوب'}
                        </span>
                      </div>
                      <div>
                        <h3 className="text-xl font-black text-slate-800">{user.name}</h3>
                        {user.id === profile?.id && (
                          <span className="text-[10px] font-bold text-slate-300 mt-1 inline-block">(أنت)</span>
                        )}
                      </div>
                      <div className="mt-6 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingEmployee(user)}
                          className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-black text-slate-600 hover:bg-slate-50 transition-colors"
                        >
                          <Pencil size={14} />
                          تعديل
                        </button>
                        <button
                          type="button"
                          disabled={user.id === profile?.id}
                          onClick={() =>
                            setDeleteEmployeeRequest({ userId: user.id, userName: user.name })
                          }
                          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-rose-200 text-xs font-black text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-40 disabled:pointer-events-none"
                          title={user.id === profile?.id ? 'لا يمكن حذف حسابك' : 'حذف الموظف'}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <div className="mt-6 pt-6 border-t border-slate-50">
                        <span className="text-[10px] font-bold text-slate-300">
                          تمت الإضافة {new Date(user.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </motion.div>
            ) : view === 'units' && isAdmin ? (
              <motion.div key="units" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="h-full min-h-0">
                <UnitsManager
                  units={data.flatMap((b) => b.units)}
                  mapId={activeMapId}
                  zoneLabel={activeZone.labelAr}
                  categories={Object.keys(zoneSettings?.categories ?? {})}
                  templates={zoneSettings?.categories ?? {}}
                  reservationOptions={zoneSettings?.reservationOptions ?? [24, 48, 72]}
                  preselectedIds={unitsPreselect}
                  onConsumePreselect={() => setUnitsPreselect([])}
                  onOpenUnit={(u) => openUnitModal(u)}
                />
              </motion.div>
            ) : view === 'settings' ? (
              <motion.div key="settings" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.02 }} className="h-full min-h-0">
                <ZoneSettingsPanel
                  zoneLabel={activeZone.labelAr}
                  loaded={zoneSettings !== null}
                  loadFailed={settingsLoadFailed}
                  onServer={settingsOnServer}
                  draft={draftSettings}
                  setDraft={setDraftSettings}
                  draftPublic={draftPublicSettings}
                  setDraftPublic={setDraftPublicSettings}
                  dirty={settingsDirty}
                  saving={settingsSaveLoading}
                  onSave={handleSaveProjectSettings}
                  onDiscard={() => {
                    if (zoneSettings) setDraftSettings(cloneZoneSettings(zoneSettings))
                    setDraftPublicSettings(publicSettings)
                  }}
                >
                  <ZonesManager activeMapId={activeMapId} onSwitchZone={handleZoneChange} />
                </ZoneSettingsPanel>
              </motion.div>
            ) : (
              <motion.div key="map" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className={`h-full flex flex-col xl:flex-row overflow-y-auto xl:overflow-visible min-h-0 min-w-0 ${isFullscreen ? 'p-0 gap-0' : 'p-2 gap-3 md:p-6 md:gap-6'}`}>
                {/* Below xl: map keeps most of the screen, details panel scrolls below it */}
                <div className={`flex-1 min-w-0 bg-white ${isFullscreen ? 'rounded-0' : 'rounded-2xl md:rounded-[40px] border border-slate-200 shadow-2xl'} overflow-visible relative flex flex-col min-h-[70dvh] xl:min-h-0`}>
                  <div className={`p-3 md:p-6 gap-3 border-b border-slate-100 flex justify-between items-center bg-white/80 backdrop-blur-md z-10 ${isFullscreen ? 'sticky top-0' : ''}`}>
                    <div className="min-w-0">
                      <h3 className="font-black text-slate-800 text-base md:text-lg truncate">{activeZone.titleAr}</h3>
                      <p className="text-[10px] font-bold text-slate-400 tracking-widest">مدينة شط العرب السكنية</p>
                    </div>
                    <div className="flex gap-4 items-center">
                      <button 
                        onClick={() => setIsFullscreen(!isFullscreen)}
                        className="shrink-0 flex items-center gap-2 px-3 md:px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-black shadow-lg hover:shadow-slate-200 transition-all"
                      >
                        {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                        <span>{isFullscreen ? 'تصغير' : 'ملء الشاشة'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 min-w-0 relative bg-slate-50">
                    <MapCanvas />
                    {zoneLoading && (
                      <div
                        className="absolute inset-0 z-50 flex items-center justify-center bg-slate-50/80 backdrop-blur-[2px]"
                        aria-busy="true"
                        aria-live="polite"
                      >
                        <LoadingIndicator
                          size="lg"
                          message={`جاري تحميل ${activeZone.labelAr}…`}
                          label={`جاري تحميل ${activeZone.labelAr}`}
                        />
                      </div>
                    )}
                  </div>
                </div>
                {!isFullscreen && (
                  <div className="w-full xl:w-80 shrink-0 flex flex-col md:flex-row xl:flex-col gap-3 md:gap-6">
                  <div className="md:flex-1 xl:flex-none bg-white rounded-2xl md:rounded-[32px] p-4 md:p-6 shadow-xl border border-slate-200">
                    <div className="flex items-center gap-3 border-b border-slate-100 pb-3 mb-4">
                      <Info className="text-primary" size={18} />
                      <span className="font-black text-sm">تفاصيل المنطقة</span>
                    </div>
                    {isAdmin && selectedPlotIdsOnMap.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setUnitsPreselect([...selectedPlotIdsOnMap])
                          setView('units')
                        }}
                        className="mb-4 w-full flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-black text-white hover:opacity-90"
                      >
                        <ListChecks size={16} /> إجراءات جماعية على {selectedPlotIdsOnMap.length} وحدة
                      </button>
                    )}
                    {mapFocusedUnit ? (
                      <div className="space-y-3 text-slate-700">
                        <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3">
                          <p className="text-[10px] font-black text-slate-400">الوحدة</p>
                          <p className="text-xl font-black">#{mapFocusedUnit.number}</p>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-xl border border-slate-100 p-2">
                            <p className="text-[10px] font-black text-slate-400">البلوك</p>
                            <p className="font-black">{mapFocusedUnit.block}</p>
                          </div>
                          <div className="rounded-xl border border-slate-100 p-2">
                            <p className="text-[10px] font-black text-slate-400">المساحة</p>
                            <p className="font-black">{mapFocusedUnit.area} م²</p>
                          </div>
                        </div>
                        <button
                          onClick={() => openUnitModal(mapFocusedUnit)}
                          className="w-full rounded-xl bg-primary px-4 py-2 text-xs font-black text-white hover:opacity-90"
                        >
                          {isAdmin ? 'فتح إجراءات الوحدة' : 'عرض السعر'}
                        </button>
                        {mapFocusedUnit.employeePrice != null && !isAdmin && (
                          <p className="text-center text-sm font-black text-primary tabular-nums">
                            {mapFocusedUnit.employeePrice.toLocaleString()}{' '}
                            <span className="text-[10px] opacity-50">IQD</span>
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="py-8 text-center text-slate-500 space-y-2 px-2">
                        <MapIcon size={28} className="mx-auto opacity-25" />
                        <p className="text-xs font-bold leading-relaxed">
                          {isAdmin
                            ? 'حرّك المؤشر فوق أي قطعة لعرض التفاصيل، أو انقر القطعة لفتح إجراءات الوحدة.'
                            : 'انقر على الوحدات المتاحة فقط لعرض سعر العرض.'}
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="bg-slate-900 rounded-2xl md:rounded-[32px] p-4 md:p-6 text-white shadow-2xl relative overflow-hidden grow flex flex-col">
                    <Building2 className="absolute -bottom-6 -left-6 opacity-10" size={120} />
                    <h4 className="text-lg font-black mb-4">ملخص {activeZone.labelAr}</h4>
                    <div className="space-y-4 relative z-10 flex-1">
                      <div className="flex justify-between text-xs font-bold opacity-60"><span>نسبة المبيع الكلية</span><span>{stats.percentage}%</span></div>
                      <div className="h-2 w-full bg-white/10 rounded-full overflow-hidden">
                        <motion.div initial={{ width: 0 }} animate={{ width: `${stats.percentage}%` }} className="h-full bg-primary shadow-[0_0_15px_rgba(29,49,94,0.5)]" />
                      </div>
                      <div className="pt-4 grid grid-cols-1 gap-4">
                        <div className="flex items-end gap-3">
                          <p className="text-4xl font-black text-red-400">{stats.sold}</p>
                          <p className="text-[10px] font-bold opacity-40 uppercase tracking-tight mb-2">وحدة مباعة</p>
                        </div>
                        <div className="flex items-end gap-3">
                          <p className="text-4xl font-black text-primary/70">{stats.available}</p>
                          <p className="text-[10px] font-bold opacity-40 uppercase tracking-tight mb-2">وحدة متاحة</p>
                        </div>
                      </div>
                    </div>
                    <div className="mt-auto pt-6 border-t border-white/5">
                      <p className="text-[10px] font-bold text-white/30 tracking-widest text-center">مشروع شط العرب السكني</p>
                    </div>
                  </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      <AnimatePresence>
        {selectedUnit && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-md">
            <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }} className="relative bg-white w-full max-w-lg rounded-3xl sm:rounded-[40px] p-5 sm:p-10 shadow-2xl flex flex-col gap-6 overflow-y-auto max-h-[90dvh]">
              <div className="flex justify-between items-start">
                <div><h3 className="text-2xl sm:text-3xl font-black text-slate-900">وحدة {selectedUnit.number}</h3><p className="text-slate-400 font-bold flex items-center gap-2 mt-1 px-1 tracking-tight">بلوك {selectedUnit.block}</p></div>
                <div className={`px-4 py-2 rounded-2xl text-[10px] font-black uppercase tracking-widest ${
                  selectedUnit.status === UnitStatus.SOLD ? 'bg-red-100 text-red-800' :
                  selectedUnit.status === UnitStatus.RESERVED ? 'bg-amber-100 text-amber-700' :
                  selectedUnit.status === UnitStatus.EMPLOYEE_RESERVED ? 'bg-violet-100 text-violet-800' :
                  'bg-green-100 text-green-700'}`}>
                  {unitStatusLabelAr(selectedUnit.status, isAdmin)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 py-4 border-y border-slate-100">
                <DetailRow label="كود العقار" value={selectedUnit.propertyCode ?? (selectedUnit.number || selectedUnit.id)} />
                <DetailRow
                  label="التصنيف"
                  value={
                    selectedUnit.category ? `تصنيف ${selectedUnit.category}` : 'تصنيف غير محدد'
                  }
                />
                <DetailRow label="النوع" value={selectedUnit.unitType || 'عادي'} />
                <DetailRow label="المساحة" value={selectedUnit.area != null ? `${selectedUnit.area} م²` : 'غير محددة'} />
                {isAdmin && (
                  <DetailRow label="الحالة" value={unitStatusDetailAr(selectedUnit.status, isAdmin)} />
                )}
                {!isAdmin && (
                  <div className="space-y-1 col-span-2">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">السعر</p>
                    <p className="text-2xl font-black text-primary leading-tight tracking-tight">
                      {selectedUnit.employeePrice != null && !Number.isNaN(selectedUnit.employeePrice) ? (
                        <>
                          {selectedUnit.employeePrice.toLocaleString()}{' '}
                          <span className="text-[10px] opacity-40">IQD</span>
                        </>
                      ) : (
                        <span className="text-slate-400 text-lg">غير محدد</span>
                      )}
                    </p>
                  </div>
                )}
              </div>

              {isAdmin && (
                <UnitAdminFields
                  unit={selectedUnit}
                  mapId={activeMapId}
                  categories={Object.keys(zoneSettings?.categories ?? {})}
                  publicSettings={publicSettings}
                />
              )}

              {(() => {
                const planImages = getUnitPlanImageUrls(selectedUnit, publicSettings);
                return planImages ? <UnitPlanGallery images={planImages} /> : null;
              })()}

              {isAdmin && selectedUnit.status === UnitStatus.AVAILABLE ? (
                <div className="space-y-4">
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">اسم العميل</label>
                    <input 
                      type="text" 
                      className="w-full bg-slate-50 border border-slate-100 rounded-2xl px-5 py-3 font-bold text-slate-700 outline-none focus:ring-2 focus:ring-primary/20"
                      placeholder="أدخل اسم العميل الكامل..."
                      value={bookingName}
                      onChange={(e) => setBookingName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">ملاحظات الحجز</label>
                    <textarea 
                      className="w-full bg-slate-50 border border-slate-100 rounded-2xl px-5 py-3 font-medium text-slate-700 outline-none focus:ring-2 focus:ring-primary/20 min-h-[100px]"
                      placeholder="أضف أي ملاحظات إضافية هنا..."
                      value={bookingNote}
                      onChange={(e) => setBookingNote(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-2">مدة الحجز المبدئي (ساعة)</label>
                    <div className="flex gap-2">
                       {(zoneSettings?.reservationOptions ?? [24, 48, 72]).map(hours => (
                         <button 
                           key={hours}
                           onClick={() => setReservationDuration(hours)}
                           className={`flex-1 py-3 rounded-2xl font-black text-xs border-2 transition-all ${reservationDuration === hours ? 'border-amber-500 bg-amber-50 text-amber-700' : 'border-slate-100 text-slate-400'}`}
                         >{hours} ساعة</button>
                       ))}
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-col gap-3 mt-2">
                {isAdmin && (
                  selectedUnit.status === UnitStatus.AVAILABLE ? (
                    <>
                    <div className="flex gap-3">
                      <button
                        onClick={() => {
                          void handleBooking(selectedUnit.id, UnitStatus.SOLD, bookingName, bookingNote);
                          setSelectedUnit(null);
                        }}
                        className="flex-1 py-5 rounded-3xl bg-red-600 text-white font-black text-lg shadow-xl shadow-red-900/25 hover:bg-red-700 transition-all"
                      >تأكيد الحجز النهائي</button>
                      <button
                        onClick={() => {
                          void handleBooking(selectedUnit.id, UnitStatus.RESERVED, bookingName, bookingNote, reservationDuration);
                          setSelectedUnit(null);
                        }}
                        className="flex-1 py-5 rounded-3xl bg-amber-500 text-white font-black text-lg shadow-xl shadow-amber-200 hover:bg-amber-600 transition-all"
                      >حجز مبدئي</button>
                    </div>
                    <button
                      onClick={() => {
                        void handleBooking(selectedUnit.id, UnitStatus.EMPLOYEE_RESERVED, bookingName, bookingNote);
                        setSelectedUnit(null);
                      }}
                      className="w-full py-4 rounded-3xl bg-violet-600 text-white font-black text-base shadow-xl shadow-violet-200 hover:bg-violet-700 transition-all"
                    >حجز للموظف</button>
                    </>
                  ) : (
                    <>
                    {selectedUnit.status !== UnitStatus.SOLD && (
                      <button
                        onClick={() => {
                          void confirmAsSold(selectedUnit.id);
                          setSelectedUnit(null);
                        }}
                        className="w-full py-4 rounded-3xl bg-red-600 text-white font-black text-base shadow-xl shadow-red-900/25 hover:bg-red-700 transition-all"
                      >تحويل إلى حجز نهائي</button>
                    )}
                    <button
                      onClick={() => {
                        void handleBooking(selectedUnit.id, UnitStatus.AVAILABLE);
                        setSelectedUnit(null);
                      }}
                      className="w-full py-5 rounded-3xl bg-slate-100 text-slate-700 font-black text-lg hover:bg-slate-200 transition-all"
                    >إلغاء الحجز</button>
                    </>
                  )
                )}
                <button
                  onClick={() => {
                    setSelectedUnit(null);
                    setBookingName('');
                    setBookingNote('');
                  }}
                  className="py-2 text-slate-400 text-[10px] font-black uppercase tracking-widest hover:text-slate-900 transition-colors"
                >
                  إغلاق
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      <ConfirmDialog
        open={signOutConfirmOpen}
        title="تأكيد تسجيل الخروج"
        message="سيتم إنهاء جلستك الحالية والعودة إلى صفحة تسجيل الدخول."
        confirmLabel="تسجيل الخروج"
        cancelLabel="إلغاء"
        confirmVariant="danger"
        confirmLoading={signOutActionLoading}
        onConfirm={() => void handleConfirmSignOut()}
        onCancel={() => setSignOutConfirmOpen(false)}
      />
      <EditEmployeeModal
        employee={editingEmployee}
        onClose={() => setEditingEmployee(null)}
        onRequestSave={(payload) => {
          if (payload.role !== payload.previousRole) {
            setPendingEmployeeUpdate({
              userId: payload.userId,
              userName: payload.userName,
              name: payload.name,
              role: payload.role,
              nextRole: payload.role,
            })
            return
          }
          setEmployeeSaveLoading(true)
          void (async () => {
            try {
              const res = await updateEmployee(payload.userId, {
                name: payload.name,
                role: payload.role,
              })
              if (res.ok === false) {
                toast.error(res.error)
                return
              }
              await reloadTeamProfiles()
              setEditingEmployee(null)
              toast.success('تم تحديث بيانات الموظف.')
            } finally {
              setEmployeeSaveLoading(false)
            }
          })()
        }}
        saveLoading={employeeSaveLoading}
      />
      <ConfirmDialog
        open={pendingEmployeeUpdate !== null}
        title="تأكيد تغيير الصلاحية"
        message={
          pendingEmployeeUpdate
            ? `سيتم تحديث ${pendingEmployeeUpdate.userName} وتغيير دوره إلى ${pendingEmployeeUpdate.nextRole === 'admin' ? 'مدير' : pendingEmployeeUpdate.nextRole === 'pending' ? 'غير مفعّل' : 'مندوب'}.`
            : ''
        }
        confirmLabel="تأكيد التحديث"
        cancelLabel="إلغاء"
        confirmVariant="amber"
        confirmLoading={employeeSaveLoading}
        onConfirm={() => void handleConfirmEmployeeUpdate()}
        onCancel={() => setPendingEmployeeUpdate(null)}
      />
      <ConfirmDialog
        open={deleteEmployeeRequest !== null}
        title="تأكيد حذف الموظف"
        message={
          deleteEmployeeRequest
            ? `سيتم حذف حساب ${deleteEmployeeRequest.userName} نهائيًا من نظام التوثيق. لا يمكن التراجع عن هذا الإجراء.`
            : ''
        }
        confirmLabel="حذف"
        cancelLabel="إلغاء"
        confirmVariant="danger"
        confirmLoading={deleteEmployeeLoading}
        onConfirm={() => void handleConfirmDeleteEmployee()}
        onCancel={() => setDeleteEmployeeRequest(null)}
      />

    </div>
  );
}

function SidebarItem({ icon, label, active = false, badge, className = '', onClick }: any) {
  return (
    <button onClick={onClick} className={`w-full flex items-center justify-between p-3.5 rounded-2xl transition-all group ${active ? 'bg-primary text-white shadow-lg shadow-primary/20' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'} ${className}`}>
      <div className="flex items-center gap-3"><span className={`${active ? 'text-white' : 'text-slate-400 group-hover:text-primary'} transition-colors`}>{icon}</span><span className="font-bold text-sm tracking-tight">{label}</span></div>
      {badge && <span className={`${active ? 'bg-white text-primary' : 'bg-primary text-white'} text-[9px] px-2 py-0.5 rounded-full font-black`}>{badge}</span>}
    </button>
  );
}

function ZoneTabBar({
  activeMapId,
  loading = false,
  onChange,
}: {
  activeMapId: MapZoneId
  loading?: boolean
  onChange: (id: MapZoneId) => void
}) {
  const zones = useZonesStore((s) => s.zones)
  return (
    <div
      className="flex items-center gap-2 bg-slate-100 rounded-xl p-1 border border-slate-200 shrink-0"
      aria-busy={loading}
    >
      {/* While loading: no dimming and no extra spinner (it shifted the header); the selected pill pulses and
          the map shows its own loading overlay. onChange already ignores clicks until loading finishes. */}
      {zones.map((zone) => (
        <button
          key={zone.id}
          type="button"
          aria-disabled={loading}
          aria-label={loading && activeMapId === zone.id ? `جاري تحميل ${zone.labelAr}` : undefined}
          onClick={() => onChange(zone.id)}
          className={`px-4 py-1.5 rounded-lg text-[10px] font-black transition-all aria-disabled:cursor-wait ${
            activeMapId === zone.id
              ? `bg-slate-900 text-white shadow-md ${loading ? 'animate-pulse' : ''}`
              : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          {zone.labelAr}
        </button>
      ))}
    </div>
  )
}

function FilterTab({ children, active, onClick }: any) {
  return (
    <button onClick={onClick} className={`px-6 py-2 rounded-xl text-xs font-black transition-all ${active ? 'bg-white shadow-xl shadow-slate-200 text-primary ring-1 ring-slate-200/5' : 'text-slate-500 hover:text-slate-900'}`}>{children}</button>
  );
}

function StatCard({ label, value, icon, sub }: any) {
  return (
    <div className="bg-white p-4 md:p-6 rounded-3xl md:rounded-[32px] border border-slate-200 shadow-sm flex flex-col gap-2 transition-all hover:shadow-md min-w-0">
      <div className="flex items-center justify-between"><span className="text-slate-400 text-[10px] font-black uppercase tracking-widest">{label}</span><div className="p-3 bg-slate-50 rounded-2xl group-hover:bg-white transition-colors">{icon}</div></div>
      <div className="flex flex-col"><span className="text-3xl font-black text-slate-900 leading-none">{value}</span><span className="text-[10px] text-slate-400 font-bold mt-1 tracking-tight">{sub}</span></div>
    </div>
  );
}

function UnitBox({ unit, onClick }: any) {
  return (
    <motion.button whileHover={{ scale: 1.1, y: -2 }} whileTap={{ scale: 0.9 }} onClick={onClick} className={`aspect-square rounded-2xl flex flex-col items-center justify-center gap-1 border-2 transition-all shadow-sm ${
      unit.status === UnitStatus.SOLD ? 'border-red-600 bg-red-600 text-white shadow-red-900/25' :
      unit.status === UnitStatus.EMPLOYEE_RESERVED ? 'border-violet-600 bg-violet-600 text-white shadow-violet-900/25' :
      unit.status === UnitStatus.RESERVED ? 'border-amber-500 bg-amber-500 text-white shadow-amber-200' :
      'border-slate-100 bg-white text-slate-600 hover:border-primary/20 hover:bg-primary/10'
    }`}>
      <span className="text-[8px] font-black opacity-40 uppercase tracking-tight">{unit.block}</span>
      <span className="text-sm font-black leading-none">{unit.number}</span>
    </motion.button>
  );
}

function DetailRow({ label, value }: any) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest leading-none">{label}</p>
      <p className="text-lg font-black text-slate-800 leading-tight tracking-tight">{value}</p>
    </div>
  );
}

function BlockStat({ label, value, color }: any) {
  return (
    <div className={`p-4 rounded-2xl border-2 ${color === 'primary' ? 'bg-primary/5 border-primary/10 text-primary' : 'bg-slate-50 border-slate-100 text-slate-900'}`}>
      <p className="text-[10px] font-black opacity-40 uppercase tracking-widest">{label}</p>
      <p className="text-2xl font-black leading-none mt-1">{value}</p>
    </div>
  );
}

function LegendItem({ color, label }: any) {
  return (
    <div className="flex items-center gap-2">
      <div className={`w-4 h-4 rounded-lg shadow-sm border border-slate-200/50 ${color}`} />
      <span className="text-[11px] font-bold text-slate-500 tracking-tight uppercase">{label}</span>
    </div>
  );
}

function EditEmployeeModal({
  employee,
  onClose,
  onRequestSave,
  saveLoading,
}: {
  employee: ProfileRow | null
  onClose: () => void
  onRequestSave: (payload: {
    userId: string
    userName: string
    name: string
    role: UserRole
    previousRole: UserRole
  }) => void
  saveLoading: boolean
}) {
  const [name, setName] = useState('')
  const [role, setRole] = useState<UserRole>('sales')

  useEffect(() => {
    if (!employee) return
    setName(employee.name)
    setRole(employee.role)
  }, [employee])

  if (!employee) return null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    onRequestSave({
      userId: employee.id,
      userName: employee.name,
      name: trimmed,
      role,
      previousRole: employee.role,
    })
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm"
      dir="rtl"
      onClick={() => {
        if (!saveLoading) onClose()
      }}
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-3xl sm:rounded-[32px] border border-slate-200 shadow-2xl p-5 sm:p-8 space-y-5"
      >
        <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
          <div className="p-2 bg-primary/10 rounded-2xl text-primary">
            <Pencil size={20} />
          </div>
          <div>
            <h3 className="text-lg font-black text-slate-800">تعديل الموظف</h3>
            <p className="text-[11px] font-bold text-slate-400">تحديث الاسم أو صلاحية الدور.</p>
          </div>
        </div>
        <div>
          <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">
            الاسم الكامل
          </label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-primary/30"
            autoComplete="off"
          />
        </div>
        <div>
          <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">
            الدور
          </label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-primary/30"
          >
            <option value="sales">مندوب</option>
            <option value="admin">مدير</option>
            <option value="pending">غير مفعّل</option>
          </select>
        </div>
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saveLoading}
            className="flex-1 py-3 rounded-xl border border-slate-200 text-sm font-black text-slate-500 hover:bg-slate-50 disabled:opacity-50"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saveLoading || !name.trim()}
            className="flex-1 py-3 rounded-xl bg-primary text-white text-sm font-black hover:opacity-95 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {saveLoading ? (
              <LoadingSpinner size="sm" className="border-white/30 border-t-white" />
            ) : null}
            حفظ
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}

function AddEmployeeForm({ onCreated }: { onCreated: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      const res = await createEmployee({ email, password, name });
      if (res.ok === false) {
        toast.error(res.error);
        return;
      }
      toast.success('تمت إضافة الموظف بنجاح.');
      setName('');
      setEmail('');
      setPassword('');
      onCreated();
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="bg-white rounded-3xl md:rounded-[32px] border border-slate-200 shadow-sm p-5 md:p-8 space-y-5"
    >
      <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
        <div className="p-2 bg-primary/10 rounded-2xl text-primary">
          <UserPlus size={20} />
        </div>
        <div>
          <h3 className="text-lg font-black text-slate-800">إضافة مندوب مبيعات</h3>
          <p className="text-[11px] font-bold text-slate-400">يُنشأ حساب مندوب فقط. حسابات المدير تُضاف من لوحة Supabase مباشرة.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">الاسم الكامل</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-primary/30"
            autoComplete="off"
          />
        </div>
        <div>
          <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">البريد الإلكتروني</label>
          <input
            type="email"
            dir="ltr"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-primary/30"
            autoComplete="off"
          />
        </div>
        <div>
          <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">كلمة المرور</label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              dir="ltr"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-200 pe-12 ps-4 py-3 text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-primary/30"
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
              aria-pressed={showPassword}
              className="absolute inset-y-0 start-0 flex items-center justify-center w-10 text-slate-400 hover:text-slate-700 focus:outline-none rounded-xl"
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={pending}
          className="inline-flex items-center justify-center gap-2 rounded-2xl bg-primary px-6 py-3 text-sm font-black text-white shadow-lg shadow-primary/20 hover:opacity-95 disabled:opacity-50"
        >
          {pending ? (
            <>
              <LoadingSpinner size="sm" className="border-white/25 border-t-white" label="جاري إضافة الموظف" />
              جاري الإضافة…
            </>
          ) : (
            <>
              <UserPlus size={16} />
              إضافة الموظف
            </>
          )}
        </button>
      </div>
    </form>
  );
}
