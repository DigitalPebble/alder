import { byPeriod, formatCo2, formatEnergy, groupBy, sum, type Period, type Totals } from "../core/aggregate.ts"
import type { CallRecord } from "../core/impact.ts"

const line = (label: string, t: Totals) =>
  `${label}: ${formatCo2(t.co2g)} CO2e, ${formatEnergy(t.energyWh)}, ${t.calls} calls, ${t.inputTokens + t.outputTokens} tokens`

export function sessionReport(calls: CallRecord[], sessionID: string | string[]): string {
  const ids = new Set(Array.isArray(sessionID) ? sessionID : [sessionID])
  const mine = calls.filter((c) => c.sessionID && ids.has(c.sessionID))
  if (!mine.length) return "No GreenPT impact recorded for this session yet."
  const rows = [line("Session", sum(mine))]
  for (const [model, t] of groupBy(mine, (c) => c.model)) rows.push(line(`  ${model}`, t))
  return rows.join("\n")
}

export function periodReport(calls: CallRecord[], period: Period, project?: string): string {
  const scoped = project ? calls.filter((c) => c.project === project) : calls
  if (!scoped.length) return "No GreenPT impact recorded yet."
  const rows = [...byPeriod(scoped, period)].map(([k, t]) => line(k, t))
  rows.push(line("Total", sum(scoped)))
  return rows.join("\n")
}
