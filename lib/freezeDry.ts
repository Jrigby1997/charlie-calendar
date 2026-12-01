/**
 * Freeze-drying math + unit helpers (tray-based model). All weights are stored
 * in GRAMS; the UI picks the entry/display unit (g or oz).
 *
 * Tray:      food in  = weight in  − tray tare (+ lid, if weighed with the lid)
 *            food out = weight out − tray tare (+ lid, if weighed with the lid)
 *            water removed = food in − food out
 * Container: food = filled weight − container tare
 *            water to add = food × (Σ water removed ÷ Σ food out) over the tray(s)
 *            it was filled from. Exact when whole trays are combined; a close
 *            estimate when trays are split and mixed.
 */

export type FdUnit = 'g' | 'oz'

const GRAMS_PER_OZ = 28.349523125
const GRAMS_PER_CUP_WATER = 236.588 // 1 US cup of water

export function toGrams(value: number, unit: FdUnit): number {
  return unit === 'oz' ? value * GRAMS_PER_OZ : value
}
export function fromGrams(grams: number, unit: FdUnit): number {
  return unit === 'oz' ? grams / GRAMS_PER_OZ : grams
}

/** Input text (in `unit`) → grams, or null if blank/invalid. */
export function inputToGrams(text: string, unit: FdUnit): number | null {
  const t = text.trim()
  if (t === '') return null
  const n = Number(t)
  if (!Number.isFinite(n) || n < 0) return null
  return toGrams(n, unit)
}

/** Grams → input text in `unit`. (Forms keep the exact grams separately, so
 *  flipping g ⇄ oz only changes what's displayed — it never drifts.) */
export function gramsToInput(grams: number | null | undefined, unit: FdUnit): string {
  if (grams == null || !Number.isFinite(grams)) return ''
  return String(Number(fromGrams(grams, unit).toFixed(unit === 'oz' ? 2 : 1)))
}

/** e.g. "142 g" or "5.01 oz" */
export function fmtWeight(grams: number | null | undefined, unit: FdUnit): string {
  if (grams == null || Number.isNaN(grams)) return '—'
  const v = fromGrams(grams, unit)
  return `${v.toLocaleString('en-US', { maximumFractionDigits: unit === 'oz' ? 2 : 0 })} ${unit}`
}

function roundCups(cups: number): string {
  const eighths = Math.round(cups * 8)
  if (eighths <= 0) return ''
  const whole = Math.floor(eighths / 8)
  const rem = eighths % 8
  const frac: Record<number, string> = { 0: '', 1: '⅛', 2: '¼', 3: '⅜', 4: '½', 5: '⅝', 6: '¾', 7: '⅞' }
  const txt = whole > 0 ? `${whole}${frac[rem] ? ' ' + frac[rem] : ''}` : frac[rem]
  return `${txt} cup${eighths > 8 ? 's' : ''}`
}

/** Water amount plus a cups approximation, e.g. "236 g (≈ 1 cup)". */
export function fmtWater(grams: number | null | undefined, unit: FdUnit): string {
  if (grams == null || Number.isNaN(grams)) return '—'
  if (grams <= 0) return fmtWeight(0, unit)
  const cups = grams / GRAMS_PER_CUP_WATER
  return `${fmtWeight(grams, unit)}${cups >= 0.1 ? ` (≈ ${roundCups(cups)})` : ''}`
}

// ── Trays ──────────────────────────────────────────────────────────────────
export interface TrayTypeWeights { tare_grams: number; lid_grams: number | null }

export function trayTare(type: TrayTypeWeights, withLid: boolean): number {
  return type.tare_grams + (withLid ? (type.lid_grams ?? 0) : 0)
}

export interface TrayEntryWeights {
  in_grams: number | null
  in_with_lid: boolean
  out_grams: number | null
  out_with_lid: boolean
}

export interface TrayEntryResult {
  foodIn: number | null   // food going in (wet), grams
  foodOut: number | null  // food coming out (dry), grams
  water: number | null    // water removed, grams
  waterPct: number | null // water removed ÷ food in (0..1)
}

export function computeTrayEntry(type: TrayTypeWeights | null | undefined, e: TrayEntryWeights): TrayEntryResult {
  if (!type) return { foodIn: null, foodOut: null, water: null, waterPct: null }
  const foodIn = e.in_grams != null ? Math.max(0, e.in_grams - trayTare(type, e.in_with_lid)) : null
  const foodOut = e.out_grams != null ? Math.max(0, e.out_grams - trayTare(type, e.out_with_lid)) : null
  const water = foodIn != null && foodOut != null ? Math.max(0, foodIn - foodOut) : null
  const waterPct = water != null && foodIn != null && foodIn > 0 ? water / foodIn : null
  return { foodIn, foodOut, water, waterPct }
}

// ── Containers ─────────────────────────────────────────────────────────────
export interface ContainerResult {
  food: number | null        // dry food in the container, grams
  waterToAdd: number | null  // rehydration water, grams
  pendingSources: number     // source trays not weighed out yet
}

export function computeContainer(grossGrams: number | null, tareGrams: number, sources: TrayEntryResult[]): ContainerResult {
  const food = grossGrams != null ? Math.max(0, grossGrams - tareGrams) : null
  let water = 0
  let dry = 0
  let pending = 0
  for (const s of sources) {
    if (s.water != null && s.foodOut != null && s.foodOut > 0) {
      water += s.water
      dry += s.foodOut
    } else {
      pending++
    }
  }
  const ratio = dry > 0 ? water / dry : null
  const waterToAdd = food != null && ratio != null ? food * ratio : null
  return { food, waterToAdd, pendingSources: pending }
}
