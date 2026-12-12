import type { CallRecord } from "./impact.ts"

export interface BranchFootprint {
  branch: string
  project: string
  co2g: number
  energyWh: number
  inputTokens: number
  outputTokens: number
  sessionCount: number
  callCount: number
  models: Record<string, { co2g: number; tokens: number }>
}

/**
 * Sum all calls for a given branch in a project.
 */
export function branchFootprint(calls: CallRecord[], branch: string, project: string): BranchFootprint {
  const branchCalls = calls.filter((c) => c.gitBranch === branch && c.project === project)

  const models = branchCalls.reduce((acc, c) => {
    const m = acc[c.model ?? "unknown"] ?? { co2g: 0, tokens: 0 }
    m.co2g += c.co2g
    m.tokens += c.inputTokens + c.outputTokens
    acc[c.model ?? "unknown"] = m
    return acc
  }, {} as Record<string, { co2g: number; tokens: number }>)

  return {
    branch,
    project,
    co2g: branchCalls.reduce((sum, c) => sum + c.co2g, 0),
    energyWh: branchCalls.reduce((sum, c) => sum + c.energyWh, 0),
    inputTokens: branchCalls.reduce((sum, c) => sum + c.inputTokens, 0),
    outputTokens: branchCalls.reduce((sum, c) => sum + c.outputTokens, 0),
    sessionCount: new Set(branchCalls.map((c) => c.sessionID)).size,
    callCount: branchCalls.length,
    models,
  }
}

/**
 * Format footprint as markdown table for GitHub comment.
 */
export function formatFootprintMarkdown(fp: BranchFootprint, commitHash?: string): string {
  const co2Formatted =
    fp.co2g < 1000
      ? `${fp.co2g.toFixed(2)} g`
      : fp.co2g < 1000000
        ? `${(fp.co2g / 1000).toFixed(2)} kg`
        : `${(fp.co2g / 1000000).toFixed(2)} t`

  const tokensIn = fp.inputTokens.toLocaleString()
  const tokensOut = fp.outputTokens.toLocaleString()

  const lines = [
    `## GreenPT Carbon Report`,
    ``,
    `**Branch:** \`${fp.branch}\`${commitHash ? `  \n**Commit:** \`${commitHash}\`` : ""}`,
    `**Project:** \`${fp.project}\``,
    ``,
    `| Metric | Value |`,
    `|--------|-------|`,
    `| CO₂e | ${co2Formatted} |`,
    `| Energy | ${fp.energyWh.toFixed(4)} Wh |`,
    `| Sessions | ${fp.sessionCount} |`,
    `| API Calls | ${fp.callCount} |`,
    ``,
    `### Token Usage`,
    ``,
    `| Type | Count |`,
    `|------|-------|`,
    `| Input | ${tokensIn} |`,
    `| Output | ${tokensOut} |`,
  ]

  if (Object.keys(fp.models).length > 0) {
    lines.push(``, `### By Model`, ``, `| Model | CO₂e | Tokens |`, `|-------|------|--------|`)
    for (const [model, data] of Object.entries(fp.models)) {
      lines.push(`| ${model} | ${data.co2g.toFixed(2)} g | ${data.tokens.toLocaleString()} |`)
    }
  }

  lines.push(``, `---`, `*Measured by [ALDER](https://github.com/DigitalPebble/alder) using GreenPT provider data*`)

  return lines.join("\n")
}
