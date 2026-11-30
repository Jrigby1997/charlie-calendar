/**
 * Freeze-drying math + unit conversions. All weights are stored and computed in
 * GRAMS; the UI picks a display unit and these helpers convert. "Water removed"
 * from a tray (wet − dry) is split across its bags in proportion to each bag's
 * dried-food weight, giving the water to add back per bag when rehydrating.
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

/** Format a stored gram weight in the chosen unit, e.g. "142 g" or "5.01 oz". */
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
  const fracMap: Record<number, string> = { 0: '', 1: '⅛', 2: '¼', 3: '⅜', 4: '½', 5: '⅝', 6: '¾', 7: '⅞' }
  const frac = fracMap[rem]
  const txt = whole > 0 ? `${whole}${frac ? ' ' + frac : ''}` : frac
  return `${txt} cup${eighths > 8 ? 's' : ''}`
}

/** Water amount in the chosen unit plus a cups approximation, e.g. "236 g (≈ 1 cup)". */
export function fmtWater(grams: number | null | undefined, unit: FdUnit): string {
  if (grams == null || Number.isNaN(grams) || grams <= 0) return fmtWeight(Math.max(0, grams || 0), unit)
  const main = fmtWeight(grams, unit)
  const cups = grams / GRAMS_PER_CUP_WATER
  const cupStr = cups >= 0.1 ? ` (≈ ${roundCups(cups)})` : ''
  return `${main}${cupStr}`
}

/** Tare to subtract for a tray weighing, accounting for whether the lid was on. */
export function trayTareGrams(bareTare: number, lidTare: number | null | undefined, withLid: boolean): number {
  return bareTare + (withLid ? (lidTare ?? 0) : 0)
}

export interface TrayWeights {
  bare_tare_grams: number
  lid_tare_grams?: number | null
  pre_grams?: number | null
  pre_with_lid?: boolean
  post_grams?: number | null
  post_with_lid?: boolean
}

export interface TrayResult {
  wet: number | null   // wet food (grams)
  dry: number | null   // dry food (grams)
  water: number | null // water removed (grams)
}

export function computeTray(t: TrayWeights): TrayResult {
  const wet = t.pre_grams != null ? t.pre_grams - trayTareGrams(t.bare_tare_grams, t.lid_tare_grams, !!t.pre_with_lid) : null
  const dry = t.post_grams != null ? t.post_grams - trayTareGrams(t.bare_tare_grams, t.lid_tare_grams, !!t.post_with_lid) : null
  const water = wet != null && dry != null ? Math.max(0, wet - dry) : null
  return { wet, dry, water }
}

export interface BagWeights {
  bag_tare_grams: number
  gross_grams?: number | null
}

/** Dry food in a bag (grams) = filled gross − bag tare. */
export function bagDryGrams(b: BagWeights): number | null {
  return b.gross_grams != null ? Math.max(0, b.gross_grams - b.bag_tare_grams) : null
}

export interface BagResult {
  dry: number | null       // dry food in this bag (grams)
  waterToAdd: number | null // rehydration water for this bag (grams)
}

/**
 * Compute per-bag dry weight + rehydration water. `trayWater` is the tray's total
 * removed water; it's split across bags proportional to each bag's dry weight.
 */
export function computeBags(bags: BagWeights[], trayWater: number | null): BagResult[] {
  const drys = bags.map(bagDryGrams)
  const totalDry = drys.reduce<number>((s, d) => s + (d ?? 0), 0)
  return bags.map((_b, i) => {
    const dry = drys[i]
    let waterToAdd: number | null = null
    if (dry != null && trayWater != null && totalDry > 0) {
      waterToAdd = trayWater * (dry / totalDry)
    }
    return { dry, waterToAdd }
  })
}
