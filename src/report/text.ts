import { byPeriod, formatCo2, formatEnergy, groupBy, sum, type Period, type Totals } from "../core/aggregate.ts"
import type { CallRecord } from "../core/impact.ts"

const line = (label: string, t: Totals) =>
  `${label}: ${formatCo2(t.co2g)} CO2e, ${formatEnergy(t.energyWh)}, ${t.calls} calls, ${t.inputTokens + t.outputTokens} tokens` +
  (t.estimatedCalls ? ` (${t.estimatedCalls} estimated: ${formatCo2(t.estimatedCo2g)} CO2e)` : "") +
  (t.missingCalls ? ` (${t.missingCalls} unmetered, not counted in CO2e)` : "")

export function sessionReport(calls: CallRecord[], sessionID: string | string[]): string {
  const ids = new Set(Array.isArray(sessionID) ? sessionID : [sessionID])
  const mine = calls.filter((c) => c.sessionID && ids.has(c.sessionID))
  if (!mine.length) return "No model calls recorded for this session yet."
  const rows = [line("Session", sum(mine))]
  for (const [key, t] of groupBy(mine, (c) => `${c.providerID ?? "unknown"}/${c.model ?? "unknown"}`)) rows.push(line(`  ${key}`, t))
  return rows.join("\n")
}

export function periodReport(calls: CallRecord[], period: Period, project?: string): string {
  const scoped = project ? calls.filter((c) => c.project === project) : calls
  if (!scoped.length) return "No model calls recorded yet."
  const rows = [...byPeriod(scoped, period)].map(([k, t]) => line(k, t))
  rows.push(line("Total", sum(scoped)))
  return rows.join("\n")
}
