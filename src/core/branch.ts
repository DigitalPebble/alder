import { add, emptyTotals, formatCo2, isMissing, type Totals } from "./aggregate.ts"
import type { CallRecord } from "./impact.ts"
import { SOMA_METHODOLOGY_ID, SOMA_METHODOLOGY_URL } from "./soma.ts"

export interface BranchFootprint {
  branch: string
  /** Includes reported and estimated calls; calls with no usable data are counted in `missingCalls`. */
  co2g: number
  energyWh: number
  inputTokens: number
  outputTokens: number
  sessionCount: number
  callCount: number
  missingCalls: number
  estimatedCalls: number
  estimatedEnergyWh: number
  estimatedCo2g: number
  embodiedCo2g: number
  /** Estimation methods used by the estimated calls, e.g. "claude-carbon 1". */
  methodologies: string[]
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
    estimatedCalls: total.estimatedCalls,
    estimatedEnergyWh: total.estimatedEnergyWh,
    estimatedCo2g: total.estimatedCo2g,
    embodiedCo2g: total.embodiedCo2g,
    methodologies: methodologiesOf(branchCalls),
    providers,
    models,
  }
}

const METHOD_NAMES: Record<string, string> = { "claude-carbon": "Claude Carbon", [SOMA_METHODOLOGY_ID]: "SOMA" }

/** Distinct "method version" labels of the estimated calls, sorted. */
export function methodologiesOf(calls: CallRecord[]): string[] {
  const labels = new Set<string>()
  for (const c of calls) {
    if (c.source !== "estimated" || !c.methodologyId) continue
    const name = METHOD_NAMES[c.methodologyId] ?? c.methodologyId
    labels.add(c.methodologyVersion ? `${name} ${c.methodologyVersion}` : name)
  }
  return [...labels].sort()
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

  if (fp.estimatedCalls > 0) {
    const methods = fp.methodologies.length ? fp.methodologies.join(", ") : "documented methodologies"
    lines.push(``, `> ${fp.estimatedCalls} ${fp.estimatedCalls === 1 ? "call uses" : "calls use"} estimates from ${methods} (${formatCo2(fp.estimatedCo2g)} CO₂e, ${fp.estimatedEnergyWh.toFixed(4)} Wh); estimated values are not provider-reported.`)
    if (fp.embodiedCo2g > 0) {
      lines.push(`> Embodied hardware emissions of ${formatCo2(fp.embodiedCo2g)} CO₂e are not included in the total.`)
    }
    if (fp.methodologies.some((m) => m.startsWith("SOMA"))) {
      lines.push(`> Carbon data powered by [SOMA](${SOMA_METHODOLOGY_URL}).`)
    }
  }

  if (fp.missingCalls > 0) {
    lines.push(
      ``,
      `> ⚠️ ${fp.missingCalls} ${fp.missingCalls === 1 ? "call is" : "calls are"} unmetered because no provider impact or supported estimate was available. They are excluded from the CO₂e and energy totals.`,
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

  lines.push(``, `---`, `*Recorded by [ALDER](https://github.com/DigitalPebble/alder) using provider-reported data and documented estimates*`)

  return lines.join("\n")
}
