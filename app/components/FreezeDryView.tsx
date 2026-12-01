'use client'

import { useState, useEffect, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import SectionCard from './ui/SectionCard'
import GlassButton from './ui/GlassButton'
import PillToggle from './ui/PillToggle'
import {
  type FdUnit, type TrayEntryResult,
  fmtWeight, fmtWater, computeTrayEntry, computeContainer,
  inputToGrams, gramsToInput,
} from '@/lib/freezeDry'
import { computeMaintenanceStatus, type MaintenanceItemLike } from '@/lib/maintenance'

type TrayType = { id: number; name: string; tare_grams: number; lid_grams: number | null }
type ContainerType = { id: number; name: string; tare_grams: number }
type Run = { id: number; run_date: string; label: string | null }
type TrayEntry = {
  id: number; name: string; tray_type_id: number
  in_grams: number | null; in_with_lid: boolean
  out_grams: number | null; out_with_lid: boolean
  run_id: number | null; created_at: string
}
type Container = { id: number; name: string | null; container_type_id: number; gross_grams: number | null; created_at: string }
type Source = { container_id: number; tray_entry_id: number }
type OilItem = MaintenanceItemLike & { id: number; uses_since_service: number; is_freeze_dry_oil?: boolean }

type Props = { userId: string; sectionTitle?: string; onShowToast?: (m: string, t: 'success' | 'error') => void }

const UNIT_KEY = 'skylight-fd-unit'

function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function fmtDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(iso + 'T00:00:00') : new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
const hasLid = (t: TrayType | null | undefined) => t?.lid_grams != null && t.lid_grams > 0

export default function FreezeDryView({ userId, sectionTitle, onShowToast }: Props) {
  const [unit, setUnit] = useState<FdUnit>('g')
  const [view, setView] = useState<'trays' | 'setup'>('trays')
  const [loading, setLoading] = useState(true)
  const [needsMigration, setNeedsMigration] = useState(false)
  const [showRuns, setShowRuns] = useState(false)

  const [trayTypes, setTrayTypes] = useState<TrayType[]>([])
  const [containerTypes, setContainerTypes] = useState<ContainerType[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [trays, setTrays] = useState<TrayEntry[]>([])
  const [containers, setContainers] = useState<Container[]>([])
  const [sources, setSources] = useState<Source[]>([])
  const [oilItem, setOilItem] = useState<OilItem | null>(null)

  const [trayModal, setTrayModal] = useState<{ editing: TrayEntry | null } | null>(null)
  const [containerModal, setContainerModal] = useState<{ editing: Container | null; trayId: number | null } | null>(null)
  const [runModal, setRunModal] = useState<{ editing: Run | null } | null>(null)
  const [trayTypeModal, setTrayTypeModal] = useState<{ editing: TrayType | null } | null>(null)
  const [containerTypeModal, setContainerTypeModal] = useState<{ editing: ContainerType | null } | null>(null)

  const toast = (m: string, t: 'success' | 'error' = 'success') => onShowToast?.(m, t)

  useEffect(() => {
    try { const u = localStorage.getItem(UNIT_KEY); if (u === 'g' || u === 'oz') setUnit(u) } catch {}
  }, [])
  function changeUnit(u: FdUnit) { setUnit(u); try { localStorage.setItem(UNIT_KEY, u) } catch {} }

  async function loadData() {
    const [tt, ct, r, te, c, s, mi] = await Promise.all([
      supabase.from('freeze_dry_trays').select('*').eq('user_id', userId).order('name'),
      supabase.from('freeze_dry_bag_sizes').select('*').eq('user_id', userId).order('name'),
      supabase.from('freeze_dry_runs').select('*').eq('user_id', userId).order('run_date', { ascending: false }),
      supabase.from('freeze_dry_tray_entries').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
      supabase.from('freeze_dry_containers').select('*').eq('user_id', userId).order('created_at'),
      supabase.from('freeze_dry_container_sources').select('*').eq('user_id', userId),
      supabase.from('maintenance_items').select('*').eq('user_id', userId),
    ])
    setTrayTypes((tt.data ?? []) as TrayType[])
    setContainerTypes((ct.data ?? []) as ContainerType[])
    setRuns((r.data ?? []) as Run[])
    setTrays((te.data ?? []) as TrayEntry[])
    setContainers((c.data ?? []) as Container[])
    setSources((s.data ?? []) as Source[])
    setOilItem(((mi.data ?? []) as OilItem[]).find(x => x.is_freeze_dry_oil) ?? null)
    // Missing table → the tray-based (v2) migration hasn't been run yet
    setNeedsMigration([te.error, c.error, s.error].some(e => e && (e.code === 'PGRST205' || e.code === '42P01')))
    setLoading(false)
  }
  useEffect(() => { if (userId) loadData() }, [userId])

  // ── Derived data ──
  const typeById = new Map(trayTypes.map(t => [t.id, t]))
  const ctypeById = new Map(containerTypes.map(c => [c.id, c]))
  const runById = new Map(runs.map(r => [r.id, r]))
  const trayById = new Map(trays.map(t => [t.id, t]))
  const results = new Map<number, TrayEntryResult>(trays.map(t => [t.id, computeTrayEntry(typeById.get(t.tray_type_id), t)]))
  const sourcesOf = (containerId: number) => sources.filter(s => s.container_id === containerId).map(s => s.tray_entry_id)
  const containersOfTray = (trayId: number) => containers.filter(c => sources.some(s => s.container_id === c.id && s.tray_entry_id === trayId))
  const containerResult = (c: Container) =>
    computeContainer(c.gross_grams, ctypeById.get(c.container_type_id)?.tare_grams ?? 0,
      sourcesOf(c.id).map(id => results.get(id)).filter((x): x is TrayEntryResult => !!x))

  const sortedTrays = [...trays].sort((a, b) =>
    (a.out_grams == null ? 0 : 1) - (b.out_grams == null ? 0 : 1) || b.created_at.localeCompare(a.created_at))

  function labelText(c: Container): string {
    const res = containerResult(c)
    const foods = sourcesOf(c.id).map(id => trayById.get(id)?.name).filter(Boolean).join(' + ')
    return `${foods || 'Freeze-dried'} — packed ${fmtDate(c.created_at)} — ${fmtWeight(res.food, unit)} dry — add ${fmtWater(res.waterToAdd, unit)} water`
  }
  function copyLabel(c: Container) {
    const text = labelText(c)
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => toast('Label copied ✓')).catch(() => window.prompt('Copy this label:', text))
    } else {
      window.prompt('Copy this label:', text)
    }
  }

  // ── Oil tracking (an Upkeep "uses" item) ──
  async function setupOilTracking() {
    let assetId: number | null = null
    const { data: assets } = await supabase.from('maintenance_assets').select('id, name').eq('user_id', userId)
    const existing = ((assets ?? []) as { id: number; name: string }[]).find(a => /freeze/i.test(a.name))
    if (existing) assetId = existing.id
    if (!assetId) {
      const { data: a, error } = await supabase.from('maintenance_assets').insert({ user_id: userId, name: 'Freeze Dryer', emoji: '❄️' }).select().single()
      if (error || !a) return toast('Failed to set up oil tracking', 'error')
      assetId = a.id
    }
    const { error } = await supabase.from('maintenance_items').insert({
      user_id: userId, asset_id: assetId, name: 'Pump oil change', track_type: 'uses',
      interval_value: 30, uses_since_service: 0, last_service_date: todayISO(), is_freeze_dry_oil: true,
    })
    if (error) return toast('Failed to set up oil tracking', 'error')
    toast('Oil tracking added to Upkeep ✓')
    loadData()
  }
  async function incrementOil() {
    if (!oilItem) return
    const next = (oilItem.uses_since_service ?? 0) + 1
    await supabase.from('maintenance_items').update({ uses_since_service: next }).eq('id', oilItem.id).eq('user_id', userId)
  }
  async function logOilChange() {
    if (!oilItem || !confirm('Log a pump oil change now? This resets the run counter to 0.')) return
    await supabase.from('maintenance_items').update({ uses_since_service: 0, last_service_date: todayISO() }).eq('id', oilItem.id).eq('user_id', userId)
    toast('Oil change logged ✓')
    loadData()
  }

  // ── Deletes ──
  async function deleteTray(t: TrayEntry) {
    const orphanIds = containersOfTray(t.id).filter(c => sourcesOf(c.id).every(id => id === t.id)).map(c => c.id)
    const msg = orphanIds.length
      ? `Delete "${t.name}" and its ${orphanIds.length} container${orphanIds.length === 1 ? '' : 's'}?`
      : `Delete "${t.name}"?`
    if (!confirm(msg)) return
    if (orphanIds.length) await supabase.from('freeze_dry_containers').delete().in('id', orphanIds).eq('user_id', userId)
    const { error } = await supabase.from('freeze_dry_tray_entries').delete().eq('id', t.id).eq('user_id', userId)
    if (error) return toast('Failed to delete', 'error')
    loadData()
  }
  async function deleteContainer(c: Container) {
    if (!confirm('Delete this container?')) return
    const { error } = await supabase.from('freeze_dry_containers').delete().eq('id', c.id).eq('user_id', userId)
    if (error) return toast('Failed to delete', 'error')
    loadData()
  }
  async function deleteRun(r: Run) {
    if (!confirm(`Delete the ${fmtDate(r.run_date)} run? (Its trays are kept.)`)) return
    await supabase.from('freeze_dry_runs').delete().eq('id', r.id).eq('user_id', userId)
    loadData()
  }
  async function deleteTrayType(tt: TrayType) {
    const n = trays.filter(t => t.tray_type_id === tt.id).length
    if (n) return toast(`"${tt.name}" is used by ${n} tray${n === 1 ? '' : 's'} — can't delete`, 'error')
    if (!confirm(`Delete tray type "${tt.name}"?`)) return
    await supabase.from('freeze_dry_trays').delete().eq('id', tt.id).eq('user_id', userId)
    loadData()
  }
  async function deleteContainerType(ct: ContainerType) {
    const n = containers.filter(c => c.container_type_id === ct.id).length
    if (n) return toast(`"${ct.name}" is used by ${n} container${n === 1 ? '' : 's'} — can't delete`, 'error')
    if (!confirm(`Delete container type "${ct.name}"?`)) return
    await supabase.from('freeze_dry_bag_sizes').delete().eq('id', ct.id).eq('user_id', userId)
    loadData()
  }

  const base = (sectionTitle || 'Freeze Dry').replace(/\s*Freeze Dry\s*$/i, '').trim()
  const title = base ? `${base} Freeze Dry` : 'Freeze Dry'
  const oilStatus = oilItem ? computeMaintenanceStatus(oilItem, null) : null

  return (
    <SectionCard className="h-full flex flex-col">
      <div className="flex-shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 md:px-6 pt-4 md:pt-6 pb-3">
        <h2 className="text-lg md:text-2xl font-bold text-white drop-shadow-lg truncate">❄️ {title}</h2>
        <div className="flex items-center gap-2">
          <PillToggle size="sm" value={unit} onChange={v => changeUnit(v as FdUnit)} items={[{ value: 'g', label: 'g' }, { value: 'oz', label: 'oz' }]} />
          <PillToggle size="sm" value={view} onChange={v => setView(v as 'trays' | 'setup')} items={[{ value: 'trays', label: 'Trays' }, { value: 'setup', label: '⚙️ Setup' }]} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto view-scroll px-4 md:px-6 pb-24 md:pb-6 space-y-4">
        {!loading && needsMigration && (
          <div className="bg-amber-500/20 border border-amber-400/50 rounded-2xl px-4 py-3 text-sm text-white">
            <b>One-time setup needed:</b> run <code className="text-amber-200">supabase_migration_freeze_dry_v2.sql</code> in the Supabase SQL editor, then refresh. Trays and bags can&apos;t be saved until then.
          </div>
        )}
        {loading ? (
          <div className="text-white/50 text-center py-12">Loading…</div>
        ) : view === 'setup' ? (
          <SetupSection
            unit={unit} trayTypes={trayTypes} containerTypes={containerTypes}
            onAddTrayType={() => setTrayTypeModal({ editing: null })} onEditTrayType={t => setTrayTypeModal({ editing: t })} onDeleteTrayType={deleteTrayType}
            onAddContainerType={() => setContainerTypeModal({ editing: null })} onEditContainerType={c => setContainerTypeModal({ editing: c })} onDeleteContainerType={deleteContainerType}
          />
        ) : (
          <>
            {/* Runs + pump oil */}
            <div className="bg-white/5 border border-white/15 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-white/70 text-xs font-semibold uppercase tracking-wider">🛢️ Pump oil</p>
                  {oilItem ? (
                    <p className={`text-sm font-semibold ${oilStatus?.state === 'overdue' ? 'text-red-300' : oilStatus?.state === 'soon' ? 'text-amber-300' : 'text-white'}`}>
                      {oilItem.uses_since_service} of {oilItem.interval_value} runs since last change
                      {oilStatus?.state === 'overdue' ? ' — change now' : oilStatus?.state === 'soon' ? ' — due soon' : ''}
                    </p>
                  ) : (
                    <p className="text-white/60 text-sm">Not tracked yet</p>
                  )}
                </div>
                <div className="flex gap-2">
                  <GlassButton size="sm" onClick={() => setRunModal({ editing: null })}>+ Log a run</GlassButton>
                  {oilItem
                    ? <GlassButton size="sm" variant="green" onClick={logOilChange}>Oil changed</GlassButton>
                    : <GlassButton size="sm" onClick={setupOilTracking}>Track oil</GlassButton>}
                </div>
              </div>
              {runs.length > 0 && (
                <div>
                  <button onClick={() => setShowRuns(s => !s)} className="text-white/60 hover:text-white text-xs">
                    {showRuns ? '▾' : '▸'} {runs.length} run{runs.length === 1 ? '' : 's'} logged
                  </button>
                  {showRuns && (
                    <div className="mt-2 space-y-1.5">
                      {runs.map(r => {
                        const names = trays.filter(t => t.run_id === r.id).map(t => t.name)
                        return (
                          <div key={r.id} className="flex items-center gap-2 bg-white/5 rounded-lg px-3 py-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-white text-sm">{fmtDate(r.run_date)}{r.label ? ` · ${r.label}` : ''}</p>
                              <p className="text-white/50 text-xs truncate">{names.length ? names.join(', ') : 'No trays selected'}</p>
                            </div>
                            <button onClick={() => setRunModal({ editing: r })} className="text-white/50 hover:text-white text-sm px-1" title="Edit">✎</button>
                            <button onClick={() => deleteRun(r)} className="text-white/40 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between">
              <p className="text-white/70 text-xs font-semibold uppercase tracking-wider">Trays</p>
              <GlassButton size="sm" variant="blue" onClick={() => setTrayModal({ editing: null })}>+ Add tray</GlassButton>
            </div>

            {trays.length === 0 ? (
              <div className="text-center py-10 text-white/60 bg-white/5 border border-white/15 rounded-2xl px-4">
                <p className="text-4xl mb-2">🍽️</p>
                <p className="font-medium text-white/80">No trays yet</p>
                <p className="text-sm mt-1">Add a tray when you weigh food onto it. Weigh it again when it comes out, then add the bags or jars you fill.</p>
                {trayTypes.length === 0 && (
                  <p className="text-sm mt-3">Tip: set up your tray and container weights first in <button className="underline" onClick={() => setView('setup')}>⚙️ Setup</button>.</p>
                )}
              </div>
            ) : sortedTrays.map(t => {
              const type = typeById.get(t.tray_type_id)
              const res = results.get(t.id)!
              const run = t.run_id ? runById.get(t.run_id) : null
              const tcontainers = containersOfTray(t.id)
              return (
                <div key={t.id} className="bg-white/5 border border-white/15 rounded-2xl p-4">
                  {/* Header */}
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-white font-semibold text-base truncate">{t.name}</p>
                      <p className="text-white/60 text-xs">
                        {type?.name ?? 'Unknown tray'}{run ? ` · ❄️ run ${fmtDate(run.run_date)}` : ''}
                        {t.out_grams == null && <span className="ml-1.5 text-amber-300 font-semibold">· waiting to come out</span>}
                      </p>
                    </div>
                    <button onClick={() => setTrayModal({ editing: t })} className="text-white/50 hover:text-white text-sm px-1.5 py-1" title="Edit">✎</button>
                    <button onClick={() => deleteTray(t)} className="text-white/40 hover:text-red-300 text-sm px-1.5 py-1" title="Delete">🗑</button>
                  </div>

                  {/* Weights */}
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="bg-white/5 rounded-xl p-2.5">
                      <p className="text-white/50 text-[11px] uppercase tracking-wide">In</p>
                      <p className="text-white text-sm font-semibold">{fmtWeight(res.foodIn, unit)} food</p>
                      <p className="text-white/50 text-[11px]">{fmtWeight(t.in_grams, unit)} on tray{t.in_with_lid ? ', lid on' : ''}</p>
                    </div>
                    <div className="bg-white/5 rounded-xl p-2.5">
                      <p className="text-white/50 text-[11px] uppercase tracking-wide">Out</p>
                      {t.out_grams == null ? (
                        <button onClick={() => setTrayModal({ editing: t })} className="mt-0.5 text-sm font-semibold text-sky-300 hover:underline">Weigh out →</button>
                      ) : (
                        <>
                          <p className="text-white text-sm font-semibold">{fmtWeight(res.foodOut, unit)} food</p>
                          <p className="text-white/50 text-[11px]">{fmtWeight(t.out_grams, unit)} on tray{t.out_with_lid ? ', lid on' : ''}</p>
                        </>
                      )}
                    </div>
                  </div>
                  {res.water != null && (
                    <p className="mt-2 text-sm text-sky-300 font-semibold">
                      💧 Water removed: {fmtWeight(res.water, unit)}{res.waterPct != null ? ` (${Math.round(res.waterPct * 100)}%)` : ''}
                    </p>
                  )}

                  {/* Containers */}
                  <div className="mt-3 space-y-1.5">
                    {tcontainers.map(c => {
                      const cr = containerResult(c)
                      const ctype = ctypeById.get(c.container_type_id)
                      const others = sourcesOf(c.id).filter(id => id !== t.id).map(id => trayById.get(id)?.name).filter(Boolean)
                      return (
                        <div key={c.id} className="bg-white/10 border border-white/10 rounded-xl px-3 py-2">
                          <div className="flex items-start gap-2">
                            <div className="flex-1 min-w-0">
                              <p className="text-white text-sm font-medium truncate">{ctype?.name ?? 'Container'}{c.name ? ` · ${c.name}` : ''}</p>
                              <p className="text-white/70 text-xs">{fmtWeight(cr.food, unit)} food</p>
                              {cr.waterToAdd != null ? (
                                <>
                                  <p className="text-emerald-300 text-sm font-semibold">Add {fmtWater(cr.waterToAdd, unit)} water</p>
                                  {cr.pendingSources > 0 && <p className="text-amber-300 text-[11px]">Partial — {cr.pendingSources} tray{cr.pendingSources > 1 ? 's' : ''} not weighed out yet</p>}
                                </>
                              ) : (
                                <p className="text-amber-300 text-xs font-medium">Weigh the tray{cr.pendingSources > 1 ? 's' : ''} out to get the water amount</p>
                              )}
                              {others.length > 0 && <p className="text-white/50 text-[11px]">🔗 also from {others.join(', ')}</p>}
                            </div>
                            <button onClick={() => copyLabel(c)} className="text-white/70 hover:text-white text-xs px-2 py-1 bg-white/10 rounded-lg border border-white/15" title="Copy label text">📋 Label</button>
                            <button onClick={() => setContainerModal({ editing: c, trayId: t.id })} className="text-white/50 hover:text-white text-sm px-1" title="Edit">✎</button>
                            <button onClick={() => deleteContainer(c)} className="text-white/40 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
                          </div>
                        </div>
                      )
                    })}
                    <button onClick={() => setContainerModal({ editing: null, trayId: t.id })} className="w-full text-sm text-white/70 hover:text-white py-2 rounded-xl border border-dashed border-white/25 hover:border-white/45 transition-colors">
                      + Bag / jar from this tray
                    </button>
                  </div>
                </div>
              )
            })}
          </>
        )}
      </div>

      {trayModal && (
        <TrayModal userId={userId} unit={unit} onUnitChange={changeUnit} trayTypes={trayTypes} editing={trayModal.editing}
          onClose={() => setTrayModal(null)} onSaved={() => { setTrayModal(null); loadData() }}
          onError={() => toast('Failed to save', 'error')} onTypesChanged={loadData} />
      )}
      {containerModal && (
        <ContainerModal userId={userId} unit={unit} onUnitChange={changeUnit} containerTypes={containerTypes}
          trays={trays} results={results} editing={containerModal.editing}
          editingSourceIds={containerModal.editing ? sourcesOf(containerModal.editing.id) : []}
          defaultTrayId={containerModal.trayId}
          onClose={() => setContainerModal(null)} onSaved={() => { setContainerModal(null); loadData() }}
          onError={() => toast('Failed to save', 'error')} onTypesChanged={loadData} />
      )}
      {runModal && (
        <RunModal userId={userId} trays={trays} editing={runModal.editing}
          onClose={() => setRunModal(null)}
          onSaved={async isNew => { setRunModal(null); if (isNew) { await incrementOil(); toast(oilItem ? 'Run logged · oil counter +1' : 'Run logged ✓') } loadData() }}
          onError={() => toast('Failed to save', 'error')} />
      )}
      {trayTypeModal && (
        <TrayTypeModal userId={userId} unit={unit} onUnitChange={changeUnit} editing={trayTypeModal.editing}
          onClose={() => setTrayTypeModal(null)} onSaved={() => { setTrayTypeModal(null); loadData() }} onError={() => toast('Failed to save', 'error')} />
      )}
      {containerTypeModal && (
        <ContainerTypeModal userId={userId} unit={unit} onUnitChange={changeUnit} editing={containerTypeModal.editing}
          onClose={() => setContainerTypeModal(null)} onSaved={() => { setContainerTypeModal(null); loadData() }} onError={() => toast('Failed to save', 'error')} />
      )}
    </SectionCard>
  )
}

// ── Setup (tray + container types) ────────────────────────────────────────────
function SetupSection({ unit, trayTypes, containerTypes, onAddTrayType, onEditTrayType, onDeleteTrayType, onAddContainerType, onEditContainerType, onDeleteContainerType }: {
  unit: FdUnit; trayTypes: TrayType[]; containerTypes: ContainerType[]
  onAddTrayType: () => void; onEditTrayType: (t: TrayType) => void; onDeleteTrayType: (t: TrayType) => void
  onAddContainerType: () => void; onEditContainerType: (c: ContainerType) => void; onDeleteContainerType: (c: ContainerType) => void
}) {
  return (
    <div className="space-y-4">
      <p className="text-white/60 text-sm">Save the empty weights once. Every tray and container you log picks one of these, so you never type an empty weight again.</p>
      <div className="bg-white/5 border border-white/15 rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <span className="text-white font-semibold">🍽️ Tray types</span>
          <GlassButton size="sm" onClick={onAddTrayType}>+ Tray type</GlassButton>
        </div>
        {trayTypes.length === 0 ? <p className="text-white/60 text-sm px-4 py-3">None yet — add each size of tray you use.</p> : (
          <div className="divide-y divide-white/10">
            {trayTypes.map(t => (
              <div key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex-1 min-w-0">
                  <p className="text-white text-sm font-medium truncate">{t.name}</p>
                  <p className="text-white/60 text-xs">empty {fmtWeight(t.tare_grams, unit)} · {hasLid(t) ? `lid ${fmtWeight(t.lid_grams, unit)}` : 'no lid weight'}</p>
                </div>
                <button onClick={() => onEditTrayType(t)} className="text-white/50 hover:text-white text-sm px-1" title="Edit">✎</button>
                <button onClick={() => onDeleteTrayType(t)} className="text-white/40 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="bg-white/5 border border-white/15 rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <span className="text-white font-semibold">🫙 Container types</span>
          <GlassButton size="sm" onClick={onAddContainerType}>+ Container type</GlassButton>
        </div>
        {containerTypes.length === 0 ? <p className="text-white/60 text-sm px-4 py-3">None yet — add your Mylar bag sizes, jars, etc.</p> : (
          <div className="divide-y divide-white/10">
            {containerTypes.map(c => (
              <div key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex-1 min-w-0">
                  <p className="text-white text-sm font-medium truncate">{c.name}</p>
                  <p className="text-white/60 text-xs">empty {fmtWeight(c.tare_grams, unit)}</p>
                </div>
                <button onClick={() => onEditContainerType(c)} className="text-white/50 hover:text-white text-sm px-1" title="Edit">✎</button>
                <button onClick={() => onDeleteContainerType(c)} className="text-white/40 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Shared form pieces ────────────────────────────────────────────────────────
function Modal({ title, unit, onUnitChange, onClose, onSave, saving, canSave, children, z = 'z-[60]' }: {
  title: string; unit?: FdUnit; onUnitChange?: (u: FdUnit) => void; onClose: () => void
  onSave: () => void; saving: boolean; canSave: boolean; children: ReactNode; z?: string
}) {
  return (
    <div className={`fixed inset-0 ${z} flex items-end sm:items-center justify-center sm:p-4`}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full sm:max-w-md max-h-[92vh] flex flex-col overflow-hidden bg-white/10 backdrop-blur-2xl border border-white/20 rounded-t-3xl sm:rounded-3xl shadow-2xl">
        <div className="shrink-0 flex items-center justify-between gap-2 px-5 pt-5 pb-3">
          <h3 className="text-lg font-bold text-white">{title}</h3>
          {unit && onUnitChange && (
            <PillToggle size="sm" value={unit} onChange={v => onUnitChange(v as FdUnit)} items={[{ value: 'g', label: 'g' }, { value: 'oz', label: 'oz' }]} />
          )}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-2 space-y-4">{children}</div>
        <div className="shrink-0 flex gap-3 px-5 py-4 border-t border-white/10">
          <GlassButton size="md" className="flex-1 justify-center" onClick={onClose}>Cancel</GlassButton>
          <GlassButton size="md" variant="green" className="flex-1 justify-center" onClick={onSave} disabled={saving || !canSave}>{saving ? 'Saving…' : 'Save'}</GlassButton>
        </div>
      </div>
    </div>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <label className="block text-sm font-medium text-white/80 mb-1.5">{children}</label>
}

function TextInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus}
      className="w-full bg-white/10 border border-white/25 rounded-xl px-3 py-2.5 text-white placeholder-white/50 focus:outline-none focus:border-white/50" />
  )
}

/** A weight box that remembers the exact grams typed, so flipping g ⇄ oz only
 *  changes what's shown — 2500 g → 88.18 oz → 2500 g, never 2499.9. */
type WeightField = { text: string; grams: number | null; onChange: (t: string) => void; reunit: (u: FdUnit) => void }
function useWeightField(initialGrams: number | null | undefined, unit: FdUnit): WeightField {
  const [text, setText] = useState(gramsToInput(initialGrams, unit))
  const [grams, setGrams] = useState<number | null>(initialGrams ?? null)
  return {
    text, grams,
    onChange: t => { setText(t); setGrams(inputToGrams(t, unit)) },
    reunit: u => setText(gramsToInput(grams, u)),
  }
}

function WeightInput({ field, unit, placeholder }: { field: WeightField; unit: FdUnit; placeholder?: string }) {
  return (
    <div className="flex">
      <input type="number" inputMode="decimal" min={0} step="any" value={field.text} onChange={e => field.onChange(e.target.value)} placeholder={placeholder ?? '0'}
        className="flex-1 min-w-0 bg-white/10 border border-white/25 rounded-l-xl px-3 py-2.5 text-white text-lg placeholder-white/40 focus:outline-none focus:border-white/50" />
      <span className="flex items-center px-3 bg-white/15 border border-l-0 border-white/25 rounded-r-xl text-white/80 text-sm font-medium">{unit}</span>
    </div>
  )
}

function LidSwitch({ value, onChange, available, hint }: { value: boolean; onChange: (v: boolean) => void; available: boolean; hint?: boolean }) {
  const base = 'flex-1 py-2 rounded-lg text-sm font-medium border transition-all'
  const on = 'bg-indigo-500/40 border-indigo-400/60 text-white'
  const off = 'bg-white/5 border-white/20 text-white/70 hover:bg-white/10'
  return (
    <div>
      <div className="flex gap-2">
        <button type="button" onClick={() => onChange(false)} className={`${base} ${!value ? on : off}`}>No lid</button>
        <button type="button" disabled={!available} onClick={() => available && onChange(true)}
          className={`${base} ${value ? on : off} disabled:opacity-40 disabled:cursor-not-allowed`}>With lid</button>
      </div>
      {hint && !available && <p className="text-white/50 text-xs mt-1">“With lid” needs a lid weight on this tray type (edit it in ⚙️ Setup).</p>}
    </div>
  )
}

function Result({ children }: { children: ReactNode }) {
  return <div className="bg-white/10 border border-white/15 rounded-xl px-3 py-2 text-sm text-white">{children}</div>
}

// ── Tray modal ────────────────────────────────────────────────────────────────
function TrayModal({ userId, unit, onUnitChange, trayTypes, editing, onClose, onSaved, onError, onTypesChanged }: {
  userId: string; unit: FdUnit; onUnitChange: (u: FdUnit) => void; trayTypes: TrayType[]; editing: TrayEntry | null
  onClose: () => void; onSaved: () => void; onError: () => void; onTypesChanged: () => void
}) {
  const [formUnit, setFormUnit] = useState<FdUnit>(unit)
  const [extraTypes, setExtraTypes] = useState<TrayType[]>([])
  const types = [...trayTypes, ...extraTypes.filter(x => !trayTypes.some(t => t.id === x.id))]
  const [name, setName] = useState(editing?.name ?? '')
  const [typeId, setTypeId] = useState<number | null>(editing?.tray_type_id ?? (trayTypes.length === 1 ? trayTypes[0].id : null))
  const inW = useWeightField(editing?.in_grams, formUnit)
  const [inLidPick, setInLid] = useState(editing?.in_with_lid ?? false)
  const outW = useWeightField(editing?.out_grams, formUnit)
  const [outLidPick, setOutLid] = useState(editing?.out_with_lid ?? false)
  const [newTypeOpen, setNewTypeOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const type = types.find(t => t.id === typeId) ?? null
  const lidAvailable = hasLid(type)
  // "With lid" only counts when the chosen tray type actually has a lid weight
  const inLid = lidAvailable && inLidPick
  const outLid = lidAvailable && outLidPick

  function switchUnit(u: FdUnit) {
    inW.reunit(u)
    outW.reunit(u)
    setFormUnit(u)
    onUnitChange(u)
  }

  const inG = inW.grams
  const outG = outW.grams
  const res = computeTrayEntry(type, { in_grams: inG, in_with_lid: inLid, out_grams: outG, out_with_lid: outLid })
  const canSave = !!name.trim() && !!type && inG != null

  async function save() {
    setSaving(true)
    const payload = { user_id: userId, name: name.trim(), tray_type_id: typeId, in_grams: inG, in_with_lid: inLid, out_grams: outG, out_with_lid: outLid }
    const { error } = editing
      ? await supabase.from('freeze_dry_tray_entries').update(payload).eq('id', editing.id).eq('user_id', userId)
      : await supabase.from('freeze_dry_tray_entries').insert(payload)
    setSaving(false)
    if (error) return onError()
    onSaved()
  }

  return (
    <>
      <Modal title={editing ? 'Edit tray' : 'Add tray'} unit={formUnit} onUnitChange={switchUnit} onClose={onClose} onSave={save} saving={saving} canSave={canSave}>
        <div>
          <Label>Tray name</Label>
          <TextInput value={name} onChange={setName} placeholder="e.g. Beef chili" autoFocus={!editing} />
        </div>

        <div>
          <Label>Tray type</Label>
          <div className="flex flex-wrap gap-2">
            {types.map(t => (
              <button key={t.id} type="button" onClick={() => setTypeId(t.id)}
                className={`px-3 py-2 rounded-xl text-sm border transition-all ${typeId === t.id ? 'bg-indigo-500/40 border-indigo-400/60 text-white' : 'bg-white/5 border-white/20 text-white/80 hover:bg-white/10'}`}>
                {t.name}
              </button>
            ))}
            <button type="button" onClick={() => setNewTypeOpen(true)} className="px-3 py-2 rounded-xl text-sm border border-dashed border-white/30 text-white/70 hover:text-white">+ New type</button>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Weight going in</Label>
          <WeightInput field={inW} unit={formUnit} />
          <LidSwitch value={inLid} onChange={setInLid} available={lidAvailable} hint={!!type} />
          {res.foodIn != null && <Result>Food in: <b>{fmtWeight(res.foodIn, formUnit)}</b></Result>}
        </div>

        <div className="space-y-2">
          <Label>Weight coming out <span className="text-white/50 font-normal">(after freeze drying — fill in later)</span></Label>
          <WeightInput field={outW} unit={formUnit} placeholder="—" />
          <LidSwitch value={outLid} onChange={setOutLid} available={lidAvailable} />
          {res.foodOut != null && (
            <Result>
              Food out: <b>{fmtWeight(res.foodOut, formUnit)}</b>
              {res.water != null && <> · 💧 water removed <b>{fmtWeight(res.water, formUnit)}</b>{res.waterPct != null ? ` (${Math.round(res.waterPct * 100)}%)` : ''}</>}
            </Result>
          )}
        </div>
      </Modal>

      {newTypeOpen && (
        <TrayTypeModal userId={userId} unit={formUnit} onUnitChange={switchUnit} editing={null} z="z-[70]"
          onClose={() => setNewTypeOpen(false)}
          onSaved={row => { setNewTypeOpen(false); if (row) { setExtraTypes(x => [...x, row]); setTypeId(row.id) } onTypesChanged() }}
          onError={onError} />
      )}
    </>
  )
}

// ── Container modal ───────────────────────────────────────────────────────────
function ContainerModal({ userId, unit, onUnitChange, containerTypes, trays, results, editing, editingSourceIds, defaultTrayId, onClose, onSaved, onError, onTypesChanged }: {
  userId: string; unit: FdUnit; onUnitChange: (u: FdUnit) => void; containerTypes: ContainerType[]
  trays: TrayEntry[]; results: Map<number, TrayEntryResult>; editing: Container | null; editingSourceIds: number[]; defaultTrayId: number | null
  onClose: () => void; onSaved: () => void; onError: () => void; onTypesChanged: () => void
}) {
  const [formUnit, setFormUnit] = useState<FdUnit>(unit)
  const [extraTypes, setExtraTypes] = useState<ContainerType[]>([])
  const types = [...containerTypes, ...extraTypes.filter(x => !containerTypes.some(c => c.id === x.id))]
  const [typeId, setTypeId] = useState<number | null>(editing?.container_type_id ?? (containerTypes.length === 1 ? containerTypes[0].id : null))
  const [name, setName] = useState(editing?.name ?? '')
  const [selected, setSelected] = useState<Set<number>>(new Set(editing ? editingSourceIds : defaultTrayId != null ? [defaultTrayId] : []))
  const grossW = useWeightField(editing?.gross_grams, formUnit)
  const [newTypeOpen, setNewTypeOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const type = types.find(c => c.id === typeId) ?? null
  function switchUnit(u: FdUnit) { grossW.reunit(u); setFormUnit(u); onUnitChange(u) }
  function toggleTray(id: number) {
    setSelected(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }

  const grossG = grossW.grams
  const srcResults = [...selected].map(id => results.get(id)).filter((x): x is TrayEntryResult => !!x)
  const res = type ? computeContainer(grossG, type.tare_grams, srcResults) : null
  const canSave = !!type && grossG != null && selected.size > 0

  // Selected trays first, then the rest (newest first)
  const trayList = [...trays].sort((a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id)) || b.created_at.localeCompare(a.created_at))

  async function save() {
    setSaving(true)
    const payload = { user_id: userId, name: name.trim() || null, container_type_id: typeId, gross_grams: grossG }
    let containerId = editing?.id ?? null
    if (editing) {
      const { error } = await supabase.from('freeze_dry_containers').update(payload).eq('id', editing.id).eq('user_id', userId)
      if (error) { setSaving(false); return onError() }
      await supabase.from('freeze_dry_container_sources').delete().eq('container_id', editing.id).eq('user_id', userId)
    } else {
      const { data, error } = await supabase.from('freeze_dry_containers').insert(payload).select().single()
      if (error || !data) { setSaving(false); return onError() }
      containerId = data.id
    }
    const { error: sErr } = await supabase.from('freeze_dry_container_sources').insert(
      [...selected].map(trayId => ({ container_id: containerId, tray_entry_id: trayId, user_id: userId })))
    setSaving(false)
    if (sErr) return onError()
    onSaved()
  }

  return (
    <>
      <Modal title={editing ? 'Edit bag / jar' : 'Add bag / jar'} unit={formUnit} onUnitChange={switchUnit} onClose={onClose} onSave={save} saving={saving} canSave={canSave}>
        <div>
          <Label>Container type</Label>
          <div className="flex flex-wrap gap-2">
            {types.map(c => (
              <button key={c.id} type="button" onClick={() => setTypeId(c.id)}
                className={`px-3 py-2 rounded-xl text-sm border transition-all ${typeId === c.id ? 'bg-indigo-500/40 border-indigo-400/60 text-white' : 'bg-white/5 border-white/20 text-white/80 hover:bg-white/10'}`}>
                {c.name}
              </button>
            ))}
            <button type="button" onClick={() => setNewTypeOpen(true)} className="px-3 py-2 rounded-xl text-sm border border-dashed border-white/30 text-white/70 hover:text-white">+ New type</button>
          </div>
        </div>

        <div>
          <Label>Food from <span className="text-white/50 font-normal">(tap every tray that went in)</span></Label>
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
            {trayList.map(t => (
              <button key={t.id} type="button" onClick={() => toggleTray(t.id)}
                className={`px-3 py-2 rounded-xl text-sm border transition-all ${selected.has(t.id) ? 'bg-emerald-500/30 border-emerald-400/60 text-white' : 'bg-white/5 border-white/20 text-white/80 hover:bg-white/10'}`}>
                {selected.has(t.id) ? '✓ ' : ''}{t.name}{t.out_grams == null ? ' ⏳' : ''}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label>Filled weight</Label>
          <WeightInput field={grossW} unit={formUnit} />
          {res && res.food != null && (
            <Result>
              Food: <b>{fmtWeight(res.food, formUnit)}</b>
              {res.waterToAdd != null
                ? <> · <span className="text-emerald-300 font-semibold">add {fmtWater(res.waterToAdd, formUnit)} water</span></>
                : <span className="text-amber-300"> · weigh the tray out to get the water amount</span>}
              {res.waterToAdd != null && res.pendingSources > 0 &&
                <span className="block text-amber-300 text-xs mt-0.5">Partial — {res.pendingSources} selected tray{res.pendingSources > 1 ? 's' : ''} not weighed out yet</span>}
            </Result>
          )}
        </div>

        <div>
          <Label>Name <span className="text-white/50 font-normal">(optional)</span></Label>
          <TextInput value={name} onChange={setName} placeholder="e.g. Meal 1" />
        </div>
      </Modal>

      {newTypeOpen && (
        <ContainerTypeModal userId={userId} unit={formUnit} onUnitChange={switchUnit} editing={null} z="z-[70]"
          onClose={() => setNewTypeOpen(false)}
          onSaved={row => { setNewTypeOpen(false); if (row) { setExtraTypes(x => [...x, row]); setTypeId(row.id) } onTypesChanged() }}
          onError={onError} />
      )}
    </>
  )
}

// ── Run modal ────────────────────────────────────────────────────────────────
function RunModal({ userId, trays, editing, onClose, onSaved, onError }: {
  userId: string; trays: TrayEntry[]; editing: Run | null
  onClose: () => void; onSaved: (isNew: boolean) => void; onError: () => void
}) {
  const eligible = trays.filter(t => t.run_id == null || (editing && t.run_id === editing.id))
  const [date, setDate] = useState(editing?.run_date ?? todayISO())
  const [label, setLabel] = useState(editing?.label ?? '')
  const [selected, setSelected] = useState<Set<number>>(new Set(
    editing ? trays.filter(t => t.run_id === editing.id).map(t => t.id)
            : trays.filter(t => t.run_id == null && t.out_grams == null).map(t => t.id)))
  const [saving, setSaving] = useState(false)

  function toggle(id: number) {
    setSelected(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n })
  }

  async function save() {
    setSaving(true)
    let runId = editing?.id ?? null
    if (editing) {
      const { error } = await supabase.from('freeze_dry_runs').update({ run_date: date, label: label.trim() || null }).eq('id', editing.id).eq('user_id', userId)
      if (error) { setSaving(false); return onError() }
    } else {
      const { data, error } = await supabase.from('freeze_dry_runs').insert({ user_id: userId, run_date: date, label: label.trim() || null }).select().single()
      if (error || !data) { setSaving(false); return onError() }
      runId = data.id
    }
    const ids = [...selected]
    if (ids.length) await supabase.from('freeze_dry_tray_entries').update({ run_id: runId }).in('id', ids).eq('user_id', userId)
    let clear = supabase.from('freeze_dry_tray_entries').update({ run_id: null }).eq('run_id', runId as number).eq('user_id', userId)
    if (ids.length) clear = clear.not('id', 'in', `(${ids.join(',')})`)
    await clear
    setSaving(false)
    onSaved(!editing)
  }

  return (
    <Modal title={editing ? 'Edit run' : 'Log a freeze-dry run'} onClose={onClose} onSave={save} saving={saving} canSave={!!date}>
      <div>
        <Label>Date</Label>
        <input type="date" value={date} onChange={e => setDate(e.target.value)}
          className="w-full bg-white/10 border border-white/25 rounded-xl px-3 py-2.5 text-white [color-scheme:dark] focus:outline-none focus:border-white/50" />
      </div>
      <div>
        <Label>Trays in this run <span className="text-white/50 font-normal">(optional)</span></Label>
        {eligible.length === 0 ? <p className="text-white/60 text-sm">No unassigned trays.</p> : (
          <div className="flex flex-wrap gap-2">
            {eligible.map(t => (
              <button key={t.id} type="button" onClick={() => toggle(t.id)}
                className={`px-3 py-2 rounded-xl text-sm border transition-all ${selected.has(t.id) ? 'bg-emerald-500/30 border-emerald-400/60 text-white' : 'bg-white/5 border-white/20 text-white/80 hover:bg-white/10'}`}>
                {selected.has(t.id) ? '✓ ' : ''}{t.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div>
        <Label>Note <span className="text-white/50 font-normal">(optional)</span></Label>
        <TextInput value={label} onChange={setLabel} placeholder="e.g. Chili & apples" />
      </div>
      {!editing && <p className="text-white/50 text-xs">Logging a run adds 1 to the pump-oil counter.</p>}
    </Modal>
  )
}

// ── Type modals ──────────────────────────────────────────────────────────────
function TrayTypeModal({ userId, unit, onUnitChange, editing, onClose, onSaved, onError, z }: {
  userId: string; unit: FdUnit; onUnitChange: (u: FdUnit) => void; editing: TrayType | null
  onClose: () => void; onSaved: (row: TrayType | null) => void; onError: () => void; z?: string
}) {
  const [formUnit, setFormUnit] = useState<FdUnit>(unit)
  const [name, setName] = useState(editing?.name ?? '')
  const tareW = useWeightField(editing?.tare_grams, formUnit)
  const lidW = useWeightField(editing?.lid_grams, formUnit)
  const [saving, setSaving] = useState(false)
  function switchUnit(u: FdUnit) { tareW.reunit(u); lidW.reunit(u); setFormUnit(u); onUnitChange(u) }
  const tareG = tareW.grams

  async function save() {
    setSaving(true)
    const payload = { user_id: userId, name: name.trim(), tare_grams: tareG, lid_grams: lidW.grams }
    const { data, error } = editing
      ? await supabase.from('freeze_dry_trays').update(payload).eq('id', editing.id).eq('user_id', userId).select().single()
      : await supabase.from('freeze_dry_trays').insert(payload).select().single()
    setSaving(false)
    if (error) return onError()
    onSaved((data as TrayType) ?? null)
  }

  return (
    <Modal title={editing ? 'Edit tray type' : 'New tray type'} unit={formUnit} onUnitChange={switchUnit} onClose={onClose} onSave={save} saving={saving} canSave={!!name.trim() && tareG != null} z={z}>
      <div><Label>Name</Label><TextInput value={name} onChange={setName} placeholder="e.g. Large tray" autoFocus /></div>
      <div><Label>Empty tray weight</Label><WeightInput field={tareW} unit={formUnit} /></div>
      <div><Label>Lid weight <span className="text-white/50 font-normal">(optional — needed to weigh with the lid on)</span></Label><WeightInput field={lidW} unit={formUnit} placeholder="—" /></div>
    </Modal>
  )
}

function ContainerTypeModal({ userId, unit, onUnitChange, editing, onClose, onSaved, onError, z }: {
  userId: string; unit: FdUnit; onUnitChange: (u: FdUnit) => void; editing: ContainerType | null
  onClose: () => void; onSaved: (row: ContainerType | null) => void; onError: () => void; z?: string
}) {
  const [formUnit, setFormUnit] = useState<FdUnit>(unit)
  const [name, setName] = useState(editing?.name ?? '')
  const tareW = useWeightField(editing?.tare_grams, formUnit)
  const [saving, setSaving] = useState(false)
  function switchUnit(u: FdUnit) { tareW.reunit(u); setFormUnit(u); onUnitChange(u) }
  const tareG = tareW.grams

  async function save() {
    setSaving(true)
    const payload = { user_id: userId, name: name.trim(), tare_grams: tareG }
    const { data, error } = editing
      ? await supabase.from('freeze_dry_bag_sizes').update(payload).eq('id', editing.id).eq('user_id', userId).select().single()
      : await supabase.from('freeze_dry_bag_sizes').insert(payload).select().single()
    setSaving(false)
    if (error) return onError()
    onSaved((data as ContainerType) ?? null)
  }

  return (
    <Modal title={editing ? 'Edit container type' : 'New container type'} unit={formUnit} onUnitChange={switchUnit} onClose={onClose} onSave={save} saving={saving} canSave={!!name.trim() && tareG != null} z={z}>
      <div><Label>Name</Label><TextInput value={name} onChange={setName} placeholder="e.g. Quart Mylar, Pint jar" autoFocus /></div>
      <div><Label>Empty weight <span className="text-white/50 font-normal">(as you weigh it — include the lid for jars)</span></Label><WeightInput field={tareW} unit={formUnit} /></div>
    </Modal>
  )
}
