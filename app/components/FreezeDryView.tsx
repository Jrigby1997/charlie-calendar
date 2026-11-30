'use client'

import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import SectionCard from './ui/SectionCard'
import GlassButton from './ui/GlassButton'
import PillToggle from './ui/PillToggle'
import {
  FdUnit, toGrams, fromGrams, fmtWeight, fmtWater, computeTray, computeBags,
} from '@/lib/freezeDry'
import { computeMaintenanceStatus } from '@/lib/maintenance'

type BagSize = { id: number; name: string; tare_grams: number; sort_order: number }
type TrayType = { id: number; name: string; tare_grams: number; lid_grams: number | null; sort_order: number }
type Run = { id: number; run_date: string; label: string | null; notes: string | null; created_at: string }
type RunTray = {
  id: number; run_id: number; food_label: string | null; tray_name: string | null
  bare_tare_grams: number; lid_tare_grams: number | null
  pre_grams: number | null; pre_with_lid: boolean; post_grams: number | null; post_with_lid: boolean
  notes: string | null; sort_order: number
}
type Bag = { id: number; run_tray_id: number; bag_name: string | null; bag_tare_grams: number; gross_grams: number | null; label: string | null; notes: string | null; sort_order: number }
type OilItem = { id: number; interval_value: number; interval_unit: string | null; uses_since_service: number; last_service_date: string | null; created_at: string; rotation_days_interval: number | null }

type Props = { userId: string; sectionTitle?: string; onShowToast?: (m: string, t: 'success' | 'error') => void }

const UNIT_KEY = 'skylight-fd-unit'

export default function FreezeDryView({ userId, sectionTitle, onShowToast }: Props) {
  const [unit, setUnit] = useState<FdUnit>('g')
  const [subView, setSubView] = useState<'runs' | 'library'>('runs')
  const [loading, setLoading] = useState(true)

  const [bagSizes, setBagSizes] = useState<BagSize[]>([])
  const [trayTypes, setTrayTypes] = useState<TrayType[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [runTrays, setRunTrays] = useState<RunTray[]>([])
  const [bags, setBags] = useState<Bag[]>([])
  const [oilItem, setOilItem] = useState<OilItem | null>(null)

  // Modals
  const [runModal, setRunModal] = useState<{ editing: Run | null } | null>(null)
  const [trayModal, setTrayModal] = useState<{ runId: number; editing: RunTray | null } | null>(null)
  const [bagModal, setBagModal] = useState<{ runTrayId: number; editing: Bag | null } | null>(null)
  const [bagSizeModal, setBagSizeModal] = useState<{ editing: BagSize | null } | null>(null)
  const [trayTypeModal, setTrayTypeModal] = useState<{ editing: TrayType | null } | null>(null)

  const toast = (m: string, t: 'success' | 'error' = 'success') => onShowToast?.(m, t)

  useEffect(() => {
    try { const u = localStorage.getItem(UNIT_KEY); if (u === 'oz' || u === 'g') setUnit(u) } catch {}
  }, [])
  function changeUnit(u: FdUnit) { setUnit(u); try { localStorage.setItem(UNIT_KEY, u) } catch {} }

  async function loadData() {
    setLoading(true)
    const [bs, tt, r, rt, b, mi] = await Promise.all([
      supabase.from('freeze_dry_bag_sizes').select('*').eq('user_id', userId).order('sort_order').order('name'),
      supabase.from('freeze_dry_trays').select('*').eq('user_id', userId).order('sort_order').order('name'),
      supabase.from('freeze_dry_runs').select('*').eq('user_id', userId).order('run_date', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('freeze_dry_run_trays').select('*').eq('user_id', userId).order('sort_order').order('created_at'),
      supabase.from('freeze_dry_bags').select('*').eq('user_id', userId).order('sort_order').order('created_at'),
      supabase.from('maintenance_items').select('*').eq('user_id', userId),
    ])
    setBagSizes((bs.data ?? []) as BagSize[])
    setTrayTypes((tt.data ?? []) as TrayType[])
    setRuns((r.data ?? []) as Run[])
    setRunTrays((rt.data ?? []) as RunTray[])
    setBags((b.data ?? []) as Bag[])
    setOilItem(((mi.data ?? []) as any[]).find(x => x.is_freeze_dry_oil) ?? null)
    setLoading(false)
  }
  useEffect(() => { if (userId) loadData() }, [userId])

  // ── Oil tracking (reuses the Upkeep maintenance system) ──
  async function setupOilTracking() {
    // Reuse a "Freeze Dryer" asset if present, else create one
    let assetId: number | null = null
    const { data: assets } = await supabase.from('maintenance_assets').select('id, name').eq('user_id', userId)
    const existing = (assets ?? []).find((a: any) => /freeze/i.test(a.name))
    if (existing) assetId = existing.id
    if (!assetId) {
      const { data: a, error } = await supabase.from('maintenance_assets').insert({ user_id: userId, name: 'Freeze Dryer', emoji: '❄️' }).select().single()
      if (error || !a) return toast('Failed to set up oil tracking', 'error')
      assetId = a.id
    }
    const { error: e2 } = await supabase.from('maintenance_items').insert({
      user_id: userId, asset_id: assetId, name: 'Pump oil change', track_type: 'uses',
      interval_value: 30, uses_since_service: 0, last_service_date: new Date().toISOString().slice(0, 10), is_freeze_dry_oil: true,
    })
    if (e2) return toast('Failed to set up oil tracking', 'error')
    toast('Oil tracking set up in Upkeep ✓')
    loadData()
  }

  async function incrementOil() {
    if (!oilItem) return
    const next = (oilItem.uses_since_service ?? 0) + 1
    await supabase.from('maintenance_items').update({ uses_since_service: next }).eq('id', oilItem.id).eq('user_id', userId)
    setOilItem({ ...oilItem, uses_since_service: next })
  }

  async function logOilChange() {
    if (!oilItem) return
    if (!confirm('Log a pump oil change now? This resets the runs-since-oil-change counter to 0.')) return
    await supabase.from('maintenance_items').update({ uses_since_service: 0, last_service_date: new Date().toISOString().slice(0, 10) }).eq('id', oilItem.id).eq('user_id', userId)
    setOilItem({ ...oilItem, uses_since_service: 0 })
    toast('Oil change logged ✓')
  }

  async function deleteRow(table: string, id: number, after: () => void) {
    const { error } = await supabase.from(table).delete().eq('id', id).eq('user_id', userId)
    if (error) return toast('Failed to delete', 'error')
    after()
  }

  const base = (sectionTitle || 'Freeze Dry').replace(/\s*Freeze Dry\s*$/i, '').trim()
  const title = base ? `${base} Freeze Dry` : 'Freeze Dry'

  const oilStatus = oilItem ? computeMaintenanceStatus(oilItem as any, null) : null

  return (
    <SectionCard className="h-full flex flex-col">
      <div className="flex-shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 md:px-6 pt-4 md:pt-6 pb-3">
        <h2 className="text-lg md:text-2xl font-bold text-white drop-shadow-lg truncate">❄️ {title}</h2>
        <div className="flex items-center gap-2">
          <PillToggle size="sm" value={unit} onChange={(v) => changeUnit(v as FdUnit)} items={[{ value: 'g', label: 'g' }, { value: 'oz', label: 'oz' }]} />
          <PillToggle size="sm" value={subView} onChange={(v) => setSubView(v as any)} items={[{ value: 'runs', label: '❄️ Runs' }, { value: 'library', label: '⚖️ Tares' }]} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto view-scroll px-4 md:px-6 pb-6 space-y-4">
        {/* Oil-change card */}
        <div className="bg-white/5 border border-white/15 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-white/70 text-xs font-semibold uppercase tracking-wider mb-1">🛢️ Pump oil change</p>
            {oilItem ? (
              <p className={`text-sm font-semibold ${oilStatus?.state === 'overdue' ? 'text-red-300' : oilStatus?.state === 'soon' ? 'text-amber-300' : 'text-white'}`}>
                {oilItem.uses_since_service} / {oilItem.interval_value} runs since last change{oilStatus?.state === 'overdue' ? ' — overdue!' : oilStatus?.state === 'soon' ? ' — due soon' : ''}
              </p>
            ) : (
              <p className="text-white/50 text-sm">Not tracked yet.</p>
            )}
          </div>
          {oilItem ? (
            <GlassButton size="sm" variant="green" onClick={logOilChange}>Log oil change</GlassButton>
          ) : (
            <GlassButton size="sm" onClick={setupOilTracking}>Track oil changes in Upkeep</GlassButton>
          )}
        </div>

        {loading ? (
          <div className="text-white/50 text-center py-12">Loading…</div>
        ) : subView === 'library' ? (
          <LibrarySection
            unit={unit} trayTypes={trayTypes} bagSizes={bagSizes}
            onAddTray={() => setTrayTypeModal({ editing: null })} onEditTray={(t) => setTrayTypeModal({ editing: t })}
            onDeleteTray={(t) => deleteRow('freeze_dry_trays', t.id, loadData)}
            onAddBag={() => setBagSizeModal({ editing: null })} onEditBag={(b) => setBagSizeModal({ editing: b })}
            onDeleteBag={(b) => deleteRow('freeze_dry_bag_sizes', b.id, loadData)}
          />
        ) : (
          <>
            <div className="flex justify-end">
              <GlassButton size="sm" onClick={() => setRunModal({ editing: null })}>+ New run</GlassButton>
            </div>
            {runs.length === 0 ? (
              <div className="text-center py-12 text-white/50">
                <p className="text-4xl mb-3">❄️</p>
                <p className="font-medium text-white/70">No freeze-dry runs yet</p>
                <p className="text-sm mt-1">Start a run, add the trays you loaded, then weigh them in &amp; out — I&apos;ll do the water math for your Mylar bags.</p>
              </div>
            ) : runs.map(run => {
              const trays = runTrays.filter(t => t.run_id === run.id)
              return (
                <div key={run.id} className="bg-white/5 border border-white/15 rounded-2xl overflow-hidden">
                  <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10 bg-white/5">
                    <span className="text-xl">❄️</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-white font-semibold truncate">{run.label || `Run · ${run.run_date}`}</p>
                      <p className="text-white/40 text-xs">{run.run_date}{run.notes ? ` · ${run.notes}` : ''}</p>
                    </div>
                    <button onClick={() => setTrayModal({ runId: run.id, editing: null })} className="text-white/60 hover:text-white text-xs px-2 py-1 bg-white/8 hover:bg-white/15 rounded-lg border border-white/15 whitespace-nowrap">+ Tray</button>
                    <button onClick={() => setRunModal({ editing: run })} className="text-white/40 hover:text-white/70 text-sm px-1" title="Edit">✎</button>
                    <button onClick={() => deleteRow('freeze_dry_runs', run.id, loadData)} className="text-white/30 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
                  </div>

                  {trays.length === 0 ? (
                    <p className="text-white/40 text-sm px-4 py-3">No trays yet — add the trays you loaded into this run.</p>
                  ) : (
                    <div className="divide-y divide-white/5">
                      {trays.map(tray => {
                        const res = computeTray(tray)
                        const trayBags = bags.filter(b => b.run_tray_id === tray.id)
                        const bagResults = computeBags(trayBags, res.water)
                        return (
                          <div key={tray.id} className="px-4 py-3">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-white text-sm font-semibold truncate">{tray.food_label || 'Tray'}{tray.tray_name ? <span className="text-white/40 font-normal"> · {tray.tray_name}</span> : null}</p>
                                <p className="text-white/50 text-xs mt-0.5">
                                  wet {fmtWeight(res.wet, unit)} · dry {fmtWeight(res.dry, unit)} · <span className="text-sky-300 font-semibold">water removed {fmtWeight(res.water, unit)}</span>
                                </p>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button onClick={() => setBagModal({ runTrayId: tray.id, editing: null })} className="text-white/60 hover:text-white text-[11px] px-2 py-0.5 bg-white/8 hover:bg-white/15 rounded-lg border border-white/15">+ Bag</button>
                                <button onClick={() => setTrayModal({ runId: run.id, editing: tray })} className="text-white/40 hover:text-white/70 text-xs px-1" title="Edit">✎</button>
                                <button onClick={() => deleteRow('freeze_dry_run_trays', tray.id, loadData)} className="text-white/30 hover:text-red-300 text-xs px-1" title="Delete">🗑</button>
                              </div>
                            </div>

                            {trayBags.length > 0 && (
                              <div className="mt-2 space-y-1.5 pl-3 border-l-2 border-white/10">
                                {trayBags.map((bag, i) => {
                                  const br = bagResults[i]
                                  const labelText = `${tray.food_label || bag.label || 'Freeze-dried'} — ${run.run_date} — dry ${fmtWeight(br.dry, unit)}, add ${fmtWater(br.waterToAdd, unit)} water`
                                  return (
                                    <div key={bag.id} className="flex items-start justify-between gap-2 bg-white/5 rounded-lg px-3 py-2">
                                      <div className="min-w-0">
                                        <p className="text-white text-sm">{bag.label || bag.bag_name || 'Bag'}{bag.bag_name && bag.label ? <span className="text-white/40"> · {bag.bag_name}</span> : null}</p>
                                        <p className="text-white/50 text-xs">dry {fmtWeight(br.dry, unit)} · <span className="text-emerald-300 font-semibold">add {fmtWater(br.waterToAdd, unit)}</span></p>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button onClick={() => { try { navigator.clipboard?.writeText(labelText); toast('Label copied ✓') } catch {} }} className="text-white/50 hover:text-white text-[11px] px-2 py-0.5 bg-white/8 hover:bg-white/15 rounded-lg border border-white/15" title={labelText}>📋 Label</button>
                                        <button onClick={() => setBagModal({ runTrayId: tray.id, editing: bag })} className="text-white/40 hover:text-white/70 text-xs px-1" title="Edit">✎</button>
                                        <button onClick={() => deleteRow('freeze_dry_bags', bag.id, loadData)} className="text-white/30 hover:text-red-300 text-xs px-1" title="Delete">🗑</button>
                                      </div>
                                    </div>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}
      </div>

      {runModal && <RunModal userId={userId} editing={runModal.editing} onClose={() => setRunModal(null)} onSaved={(isNew) => { setRunModal(null); if (isNew) incrementOil(); loadData() }} onError={() => toast('Failed to save', 'error')} />}
      {trayModal && <RunTrayModal userId={userId} unit={unit} runId={trayModal.runId} trayTypes={trayTypes} editing={trayModal.editing} onClose={() => setTrayModal(null)} onSaved={() => { setTrayModal(null); loadData() }} onError={() => toast('Failed to save', 'error')} />}
      {bagModal && <BagModal userId={userId} unit={unit} runTrayId={bagModal.runTrayId} bagSizes={bagSizes} editing={bagModal.editing} onClose={() => setBagModal(null)} onSaved={() => { setBagModal(null); loadData() }} onError={() => toast('Failed to save', 'error')} />}
      {bagSizeModal && <BagSizeModal userId={userId} unit={unit} editing={bagSizeModal.editing} onClose={() => setBagSizeModal(null)} onSaved={() => { setBagSizeModal(null); loadData() }} onError={() => toast('Failed to save', 'error')} />}
      {trayTypeModal && <TrayTypeModal userId={userId} unit={unit} editing={trayTypeModal.editing} onClose={() => setTrayTypeModal(null)} onSaved={() => { setTrayTypeModal(null); loadData() }} onError={() => toast('Failed to save', 'error')} />}
    </SectionCard>
  )
}

// ── Tare library ──────────────────────────────────────────────────────────────
function LibrarySection({ unit, trayTypes, bagSizes, onAddTray, onEditTray, onDeleteTray, onAddBag, onEditBag, onDeleteBag }: {
  unit: FdUnit; trayTypes: TrayType[]; bagSizes: BagSize[]
  onAddTray: () => void; onEditTray: (t: TrayType) => void; onDeleteTray: (t: TrayType) => void
  onAddBag: () => void; onEditBag: (b: BagSize) => void; onDeleteBag: (b: BagSize) => void
}) {
  return (
    <div className="space-y-4">
      <p className="text-white/50 text-sm">Save the empty weights you weigh against. These are just presets — picking one pre-fills a run, and the weight is snapshotted so later edits never change past runs.</p>
      <div className="bg-white/5 border border-white/15 rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-white/5">
          <span className="text-white font-semibold">🍽️ Trays</span>
          <GlassButton size="sm" onClick={onAddTray}>+ Tray</GlassButton>
        </div>
        {trayTypes.length === 0 ? <p className="text-white/40 text-sm px-4 py-3">No trays yet.</p> : (
          <div className="divide-y divide-white/5">
            {trayTypes.map(t => (
              <div key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex-1 min-w-0"><p className="text-white text-sm font-medium truncate">{t.name}</p>
                  <p className="text-white/50 text-xs">bare {fmtWeight(t.tare_grams, unit)}{t.lid_grams != null ? ` · lid ${fmtWeight(t.lid_grams, unit)}` : ' · no lid'}</p></div>
                <button onClick={() => onEditTray(t)} className="text-white/40 hover:text-white/70 text-sm px-1" title="Edit">✎</button>
                <button onClick={() => onDeleteTray(t)} className="text-white/30 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="bg-white/5 border border-white/15 rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-white/5">
          <span className="text-white font-semibold">🧷 Mylar bag sizes</span>
          <GlassButton size="sm" onClick={onAddBag}>+ Bag size</GlassButton>
        </div>
        {bagSizes.length === 0 ? <p className="text-white/40 text-sm px-4 py-3">No bag sizes yet.</p> : (
          <div className="divide-y divide-white/5">
            {bagSizes.map(b => (
              <div key={b.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex-1 min-w-0"><p className="text-white text-sm font-medium truncate">{b.name}</p>
                  <p className="text-white/50 text-xs">empty {fmtWeight(b.tare_grams, unit)}</p></div>
                <button onClick={() => onEditBag(b)} className="text-white/40 hover:text-white/70 text-sm px-1" title="Edit">✎</button>
                <button onClick={() => onDeleteBag(b)} className="text-white/30 hover:text-red-300 text-sm px-1" title="Delete">🗑</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Shared modal shell + weight input ─────────────────────────────────────────
function Modal({ title, onClose, children, onSave, saving, canSave }: { title: string; onClose: () => void; children: React.ReactNode; onSave: () => void; saving: boolean; canSave: boolean }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md bg-white/10 backdrop-blur-2xl border border-white/20 rounded-3xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <h3 className="text-xl font-bold text-white mb-4">{title}</h3>
        {children}
        <div className="flex gap-3 justify-end mt-5">
          <GlassButton size="md" onClick={onClose}>Cancel</GlassButton>
          <GlassButton size="md" variant="green" onClick={onSave} disabled={saving || !canSave}>{saving ? 'Saving…' : 'Save'}</GlassButton>
        </div>
      </div>
    </div>
  )
}

function WeightField({ label, unit, value, onChange, placeholder }: { label: string; unit: FdUnit; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="mb-3">
      <label className="block text-sm text-white/70 mb-1">{label} <span className="text-white/40">({unit})</span></label>
      <input type="number" inputMode="decimal" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full bg-white/10 border border-white/25 rounded-xl px-3 py-2 text-white placeholder-white/50 focus:outline-none focus:border-white/45" />
    </div>
  )
}

function TextField({ label, value, onChange, placeholder, optional }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; optional?: boolean }) {
  return (
    <div className="mb-3">
      <label className="block text-sm text-white/70 mb-1">{label}{optional && <span className="text-white/40"> (optional)</span>}</label>
      <input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full bg-white/10 border border-white/25 rounded-xl px-3 py-2 text-white placeholder-white/50 focus:outline-none focus:border-white/45" />
    </div>
  )
}

// gram string helpers for modal fields (display selected unit, store grams)
const gToField = (g: number | null | undefined, unit: FdUnit) => (g == null ? '' : String(Number(fromGrams(g, unit).toFixed(unit === 'oz' ? 3 : 1))))
const fieldToG = (s: string, unit: FdUnit): number | null => (s.trim() === '' || isNaN(Number(s)) ? null : toGrams(Number(s), unit))

// ── Run modal ─────────────────────────────────────────────────────────────────
function RunModal({ userId, editing, onClose, onSaved, onError }: { userId: string; editing: Run | null; onClose: () => void; onSaved: (isNew: boolean) => void; onError: () => void }) {
  const [runDate, setRunDate] = useState(editing?.run_date ?? new Date().toISOString().slice(0, 10))
  const [label, setLabel] = useState(editing?.label ?? '')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    const payload = { user_id: userId, run_date: runDate, label: label.trim() || null, notes: notes.trim() || null }
    const { error } = editing ? await supabase.from('freeze_dry_runs').update(payload).eq('id', editing.id).eq('user_id', userId) : await supabase.from('freeze_dry_runs').insert(payload)
    setSaving(false); if (error) return onError(); onSaved(!editing)
  }
  return (
    <Modal title={editing ? 'Edit run' : 'New freeze-dry run'} onClose={onClose} onSave={save} saving={saving} canSave={!!runDate}>
      <div className="mb-3"><label className="block text-sm text-white/70 mb-1">Date</label>
        <input type="date" value={runDate} onChange={e => setRunDate(e.target.value)} className="w-full bg-white/10 border border-white/25 rounded-xl px-3 py-2 text-white [color-scheme:dark] focus:outline-none focus:border-white/45" /></div>
      <TextField label="Label" value={label} onChange={setLabel} placeholder="e.g. Chili &amp; apples" optional />
      <TextField label="Notes" value={notes} onChange={setNotes} optional />
      {!editing && <p className="text-white/40 text-xs">Saving a new run adds 1 to the pump-oil-change counter.</p>}
    </Modal>
  )
}

// ── Run-tray modal ──────────────────────────────────────────────────────────────
function RunTrayModal({ userId, unit, runId, trayTypes, editing, onClose, onSaved, onError }: { userId: string; unit: FdUnit; runId: number; trayTypes: TrayType[]; editing: RunTray | null; onClose: () => void; onSaved: () => void; onError: () => void }) {
  const [food, setFood] = useState(editing?.food_label ?? '')
  const [trayName, setTrayName] = useState(editing?.tray_name ?? '')
  const [bare, setBare] = useState(gToField(editing?.bare_tare_grams ?? null, unit))
  const [lid, setLid] = useState(gToField(editing?.lid_tare_grams ?? null, unit))
  const [pre, setPre] = useState(gToField(editing?.pre_grams ?? null, unit))
  const [preLid, setPreLid] = useState(editing?.pre_with_lid ?? false)
  const [post, setPost] = useState(gToField(editing?.post_grams ?? null, unit))
  const [postLid, setPostLid] = useState(editing?.post_with_lid ?? false)
  const [saving, setSaving] = useState(false)

  function pickTray(t: TrayType) { setTrayName(t.name); setBare(gToField(t.tare_grams, unit)); setLid(gToField(t.lid_grams, unit)) }

  async function save() {
    setSaving(true)
    const payload: any = {
      user_id: userId, run_id: runId, food_label: food.trim() || null, tray_name: trayName.trim() || null,
      bare_tare_grams: fieldToG(bare, unit) ?? 0, lid_tare_grams: fieldToG(lid, unit),
      pre_grams: fieldToG(pre, unit), pre_with_lid: preLid, post_grams: fieldToG(post, unit), post_with_lid: postLid,
    }
    const { error } = editing ? await supabase.from('freeze_dry_run_trays').update(payload).eq('id', editing.id).eq('user_id', userId) : await supabase.from('freeze_dry_run_trays').insert(payload)
    setSaving(false); if (error) return onError(); onSaved()
  }
  return (
    <Modal title={editing ? 'Edit tray' : 'Add tray'} onClose={onClose} onSave={save} saving={saving} canSave={true}>
      <TextField label="Food" value={food} onChange={setFood} placeholder="e.g. Beef chili" optional />
      {trayTypes.length > 0 && (
        <div className="mb-3"><label className="block text-sm text-white/70 mb-1">Tray preset</label>
          <div className="flex flex-wrap gap-1.5">
            {trayTypes.map(t => <button key={t.id} type="button" onClick={() => pickTray(t)} className={`text-xs px-2.5 py-1 rounded-lg border transition-all ${trayName === t.name ? 'bg-indigo-500/40 border-indigo-400/60 text-white' : 'bg-white/8 border-white/20 text-white/70 hover:bg-white/15'}`}>{t.name}</button>)}
          </div></div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <WeightField label="Tray tare (bare)" unit={unit} value={bare} onChange={setBare} placeholder="0" />
        <WeightField label="Lid weight" unit={unit} value={lid} onChange={setLid} placeholder="— none" />
      </div>
      <div className="border-t border-white/10 pt-3 mt-1">
        <WeightField label="Weight going IN (wet, gross)" unit={unit} value={pre} onChange={setPre} />
        <label className="flex items-center gap-2 text-sm text-white/70 mb-3 -mt-1"><input type="checkbox" checked={preLid} onChange={e => setPreLid(e.target.checked)} /> weighed with lid on</label>
        <WeightField label="Weight coming OUT (dry, gross)" unit={unit} value={post} onChange={setPost} placeholder="— leave blank until done" />
        <label className="flex items-center gap-2 text-sm text-white/70 -mt-1"><input type="checkbox" checked={postLid} onChange={e => setPostLid(e.target.checked)} /> weighed with lid on</label>
      </div>
    </Modal>
  )
}

// ── Bag modal ──────────────────────────────────────────────────────────────────
function BagModal({ userId, unit, runTrayId, bagSizes, editing, onClose, onSaved, onError }: { userId: string; unit: FdUnit; runTrayId: number; bagSizes: BagSize[]; editing: Bag | null; onClose: () => void; onSaved: () => void; onError: () => void }) {
  const [bagName, setBagName] = useState(editing?.bag_name ?? '')
  const [tare, setTare] = useState(gToField(editing?.bag_tare_grams ?? null, unit))
  const [gross, setGross] = useState(gToField(editing?.gross_grams ?? null, unit))
  const [label, setLabel] = useState(editing?.label ?? '')
  const [saving, setSaving] = useState(false)
  function pickBag(b: BagSize) { setBagName(b.name); setTare(gToField(b.tare_grams, unit)) }
  async function save() {
    setSaving(true)
    const payload: any = { user_id: userId, run_tray_id: runTrayId, bag_name: bagName.trim() || null, bag_tare_grams: fieldToG(tare, unit) ?? 0, gross_grams: fieldToG(gross, unit), label: label.trim() || null }
    const { error } = editing ? await supabase.from('freeze_dry_bags').update(payload).eq('id', editing.id).eq('user_id', userId) : await supabase.from('freeze_dry_bags').insert(payload)
    setSaving(false); if (error) return onError(); onSaved()
  }
  return (
    <Modal title={editing ? 'Edit bag' : 'Add Mylar bag'} onClose={onClose} onSave={save} saving={saving} canSave={true}>
      {bagSizes.length > 0 && (
        <div className="mb-3"><label className="block text-sm text-white/70 mb-1">Bag preset</label>
          <div className="flex flex-wrap gap-1.5">
            {bagSizes.map(b => <button key={b.id} type="button" onClick={() => pickBag(b)} className={`text-xs px-2.5 py-1 rounded-lg border transition-all ${bagName === b.name ? 'bg-indigo-500/40 border-indigo-400/60 text-white' : 'bg-white/8 border-white/20 text-white/70 hover:bg-white/15'}`}>{b.name}</button>)}
          </div></div>
      )}
      <WeightField label="Empty bag tare" unit={unit} value={tare} onChange={setTare} placeholder="0" />
      <WeightField label="Filled bag weight (gross)" unit={unit} value={gross} onChange={setGross} />
      <TextField label="Label" value={label} onChange={setLabel} placeholder="e.g. Chili — meal 1" optional />
    </Modal>
  )
}

// ── Library modals ──────────────────────────────────────────────────────────────
function TrayTypeModal({ userId, unit, editing, onClose, onSaved, onError }: { userId: string; unit: FdUnit; editing: TrayType | null; onClose: () => void; onSaved: () => void; onError: () => void }) {
  const [name, setName] = useState(editing?.name ?? '')
  const [tare, setTare] = useState(gToField(editing?.tare_grams ?? null, unit))
  const [lid, setLid] = useState(gToField(editing?.lid_grams ?? null, unit))
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    const payload = { user_id: userId, name: name.trim(), tare_grams: fieldToG(tare, unit) ?? 0, lid_grams: fieldToG(lid, unit) }
    const { error } = editing ? await supabase.from('freeze_dry_trays').update(payload).eq('id', editing.id).eq('user_id', userId) : await supabase.from('freeze_dry_trays').insert(payload)
    setSaving(false); if (error) return onError(); onSaved()
  }
  return (
    <Modal title={editing ? 'Edit tray' : 'Add tray'} onClose={onClose} onSave={save} saving={saving} canSave={!!name.trim() && tare.trim() !== ''}>
      <TextField label="Name" value={name} onChange={setName} placeholder="e.g. Large tray" />
      <WeightField label="Bare tray weight" unit={unit} value={tare} onChange={setTare} />
      <WeightField label="Lid weight" unit={unit} value={lid} onChange={setLid} placeholder="— leave blank if no lid" />
    </Modal>
  )
}

function BagSizeModal({ userId, unit, editing, onClose, onSaved, onError }: { userId: string; unit: FdUnit; editing: BagSize | null; onClose: () => void; onSaved: () => void; onError: () => void }) {
  const [name, setName] = useState(editing?.name ?? '')
  const [tare, setTare] = useState(gToField(editing?.tare_grams ?? null, unit))
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    const payload = { user_id: userId, name: name.trim(), tare_grams: fieldToG(tare, unit) ?? 0 }
    const { error } = editing ? await supabase.from('freeze_dry_bag_sizes').update(payload).eq('id', editing.id).eq('user_id', userId) : await supabase.from('freeze_dry_bag_sizes').insert(payload)
    setSaving(false); if (error) return onError(); onSaved()
  }
  return (
    <Modal title={editing ? 'Edit bag size' : 'Add Mylar bag size'} onClose={onClose} onSave={save} saving={saving} canSave={!!name.trim() && tare.trim() !== ''}>
      <TextField label="Name" value={name} onChange={setName} placeholder="e.g. Quart Mylar" />
      <WeightField label="Empty weight" unit={unit} value={tare} onChange={setTare} />
    </Modal>
  )
}
