import { bucket, formatCo2, formatEnergy, sum } from "../core/aggregate.ts"
import type { CallRecord } from "../core/impact.ts"

export type SidebarSummary = {
  session: string
  today: string
  month: string
  allTime: string
  calls: number
}

const fmt = (calls: CallRecord[]) => {
  const t = sum(calls)
  return `${formatCo2(t.co2g)} · ${formatEnergy(t.energyWh)}` +
    (t.estimatedCalls ? ` (+${t.estimatedCalls} estimated)` : "") +
    (t.missingCalls ? ` (+${t.missingCalls} unmetered)` : "")
}

/** sessionIDs is the session plus its sub-agent sessions. */
export function sidebarSummary(calls: CallRecord[], sessionIDs: string[], now = Date.now()): SidebarSummary {
  const ids = new Set(sessionIDs)
  const mine = calls.filter((c) => c.sessionID && ids.has(c.sessionID))
  const day = bucket(now, "day")
  const month = bucket(now, "month")
  return {
    session: fmt(mine),
    today: fmt(calls.filter((c) => bucket(c.ts, "day") === day)),
    month: fmt(calls.filter((c) => bucket(c.ts, "month") === month)),
    allTime: fmt(calls),
    calls: mine.length,
  }
}
