import { add, emptyTotals, formatCo2, isMissing, type Totals } from "./aggregate.ts"
import type { CallRecord } from "./impact.ts"

export interface BranchFootprint {
  branch: string
  /** Reported calls only. Calls with no impact data are counted in `missingCalls`. */
  co2g: number
  energyWh: number
  inputTokens: number
  outputTokens: number
  sessionCount: number
  callCount: number
  missingCalls: number
  providers: Record<string, Totals>
  models: Record<string, Totals & { provider: string; model: string }>
}

/**
 * Sum all calls for a given branch in a project. The project path only filters; it is never part of the result,
 * so it cannot leak into the PR comment.
 */
export function branchFootprint(calls: CallRecord[], branch: string, project: string): BranchFootprint {
  const branchCalls = calls.filter((c) => c.gitBranch === branch && c.project === project)

  const providers: BranchFootprint["providers"] = {}
  const models: BranchFootprint["models"] = {}
  const total = emptyTotals()
  for (const c of branchCalls) {
    const provider = c.providerID ?? "unknown"
    const model = c.model ?? "unknown"
    add(total, c)
    add((providers[provider] ??= emptyTotals()), c)
    add((models[`${provider}/${model}`] ??= { ...emptyTotals(), provider, model }), c)
  }

  return {
    branch,
    co2g: total.co2g,
    energyWh: total.energyWh,
    inputTokens: total.inputTokens,
    outputTokens: total.outputTokens,
    sessionCount: new Set(branchCalls.map((c) => c.sessionID)).size,
    callCount: total.calls,
    missingCalls: branchCalls.filter(isMissing).length,
    providers,
    models,
  }
}

function co2Cell(t: Totals): string {
  if (t.calls > 0 && t.missingCalls === t.calls) return "n/a"
  const value = formatCo2(t.co2g)
  return t.missingCalls ? `${value} (+${t.missingCalls} calls n/a)` : value
}

/**
 * Format footprint as markdown table for GitHub comment.
 */
export function formatFootprintMarkdown(fp: BranchFootprint, commitHash?: string): string {
  const tokensIn = fp.inputTokens.toLocaleString()
  const tokensOut = fp.outputTokens.toLocaleString()

  const lines = [
    `## Alder Carbon Report`,
    ``,
    `**Branch:** \`${fp.branch}\`${commitHash ? `  \n**Commit:** \`${commitHash}\`` : ""}`,
    ``,
    `| Metric | Value |`,
    `|--------|-------|`,
    `| CO₂e | ${formatCo2(fp.co2g)} |`,
    `| Energy | ${fp.energyWh.toFixed(4)} Wh |`,
    `| Sessions | ${fp.sessionCount} |`,
    `| API Calls | ${fp.callCount} |`,
  ]

  if (fp.missingCalls > 0) {
    lines.push(
      ``,
      `> ⚠️ ${fp.missingCalls} of ${fp.callCount} calls came from providers that report no carbon data. The CO₂e and energy figures cover the other ${fp.callCount - fp.missingCalls} calls only; the real footprint is higher.`,
    )
  }

  lines.push(``, `### Token Usage`, ``, `| Type | Count |`, `|------|-------|`, `| Input | ${tokensIn} |`, `| Output | ${tokensOut} |`)

  if (Object.keys(fp.providers).length > 0) {
    lines.push(``, `### By Provider`, ``, `| Provider | CO₂e | Tokens | Calls |`, `|----------|------|--------|-------|`)
    for (const [provider, t] of Object.entries(fp.providers)) {
      lines.push(`| ${provider} | ${co2Cell(t)} | ${(t.inputTokens + t.outputTokens).toLocaleString()} | ${t.calls} |`)
    }
  }

  if (Object.keys(fp.models).length > 0) {
    lines.push(``, `### By Model`, ``, `| Model | Provider | CO₂e | Tokens |`, `|-------|----------|------|--------|`)
    for (const t of Object.values(fp.models)) {
      lines.push(`| ${t.model} | ${t.provider} | ${co2Cell(t)} | ${(t.inputTokens + t.outputTokens).toLocaleString()} |`)
    }
  }

  lines.push(``, `---`, `*Measured by [ALDER](https://github.com/DigitalPebble/alder) using provider-reported data*`)

  return lines.join("\n")
}
