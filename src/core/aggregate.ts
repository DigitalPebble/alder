import type { CallRecord } from "./impact.ts"

export type Totals = {
  calls: number
  inputTokens: number
  outputTokens: number
  energyWh: number
  co2g: number
  /** Calls whose provider returned no impact and for which no estimate was available. */
  missingCalls: number
  estimatedCalls: number
  estimatedEnergyWh: number
  estimatedCo2g: number
  /** Embodied hardware emissions given by some estimates (SOMA). Not included in co2g. */
  embodiedCo2g: number
}

export const emptyTotals = (): Totals => ({ calls: 0, inputTokens: 0, outputTokens: 0, energyWh: 0, co2g: 0, missingCalls: 0, estimatedCalls: 0, estimatedEnergyWh: 0, estimatedCo2g: 0, embodiedCo2g: 0 })

export const isMissing = (call: CallRecord): boolean => call.source === "missing"
export const isEstimated = (call: CallRecord): boolean => call.source === "estimated"

export function add(totals: Totals, call: CallRecord): Totals {
  totals.calls += 1
  totals.inputTokens += call.inputTokens
  totals.outputTokens += call.outputTokens
  if (isMissing(call)) {
    totals.missingCalls += 1
    return totals
  }
  if (isEstimated(call)) {
    totals.estimatedCalls += 1
    totals.estimatedEnergyWh += call.energyWh
    totals.estimatedCo2g += call.co2g
    totals.embodiedCo2g += call.embodiedCo2g ?? 0
  }
  totals.energyWh += call.energyWh
  totals.co2g += call.co2g
  return totals
}

export function sum(calls: Iterable<CallRecord>): Totals {
  const totals = emptyTotals()
  for (const call of calls) add(totals, call)
  return totals
}

export function groupBy(calls: Iterable<CallRecord>, key: (call: CallRecord) => string | undefined): Map<string, Totals> {
  const groups = new Map<string, Totals>()
  for (const call of calls) {
    const k = key(call) ?? "unknown"
    add(groups.get(k) ?? groups.set(k, emptyTotals()).get(k)!, call)
  }
  return groups
}

export type Period = "day" | "week" | "month" | "year"

/** UTC bucket label: 2026-12-11, 2026-W50 (ISO week, Monday start), 2026-12, 2026. */
export function bucket(ts: number, period: Period): string {
  const d = new Date(ts)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, "0")
  if (period === "year") return String(y)
  if (period === "month") return `${y}-${m}`
  if (period === "day") return `${y}-${m}-${String(d.getUTCDate()).padStart(2, "0")}`
  const t = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1)
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`
}

export function byPeriod(calls: Iterable<CallRecord>, period: Period): Map<string, Totals> {
  return new Map([...groupBy(calls, (c) => bucket(c.ts, period))].sort(([a], [b]) => (a < b ? -1 : 1)))
}

export function formatCo2(g: number): string {
  if (g >= 1000) return `${(g / 1000).toFixed(2)} kg`
  if (g >= 1) return `${g.toFixed(2)} g`
  if (g >= 0.001) return `${(g * 1000).toFixed(1)} mg`
  return `${(g * 1e6).toFixed(0)} µg`
}

export function formatEnergy(wh: number): string {
  if (wh >= 1000) return `${(wh / 1000).toFixed(2)} kWh`
  if (wh >= 1) return `${wh.toFixed(2)} Wh`
  return `${(wh * 1000).toFixed(1)} mWh`
}
