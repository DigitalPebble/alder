import { branchFootprint, formatFootprintMarkdown } from "../core/branch.ts"
import { formatCo2 } from "../core/aggregate.ts"
import type { CallRecord } from "../core/impact.ts"
import { getCurrentBranch, getCurrentCommit, getCurrentPR, upsertCarbonComment, type Run } from "./gh.ts"

export type PrReportResult = { output: string } | { error: string }

/**
 * Build the branch report and, unless dryRun, post it as the sticky comment on the branch's PR.
 * `directory` is where git and gh run; `project` is the key the calls were recorded under.
 * Shared by the carbon_pr tool and the TUI /carbon-pr command, so both behave the same.
 */
export function postBranchReport(input: { calls: CallRecord[]; directory: string; project: string; dryRun?: boolean; run?: Run }): PrReportResult {
  const { calls, directory, project, dryRun, run } = input
  const branch = getCurrentBranch(directory, run)
  if (!branch || branch === "HEAD") return { error: "Not on a git branch (not a repository, or a detached HEAD)." }

  const fp = branchFootprint(calls, branch, project)
  if (fp.callCount === 0) return { output: `No model calls recorded for branch "${branch}".` }

  const markdown = formatFootprintMarkdown(fp, getCurrentCommit(directory, run) ?? undefined)
  if (dryRun) return { output: `Preview for branch "${branch}" (nothing posted):\n\n${markdown}` }

  const pr = getCurrentPR(directory, run)
  if (!pr) return { error: `No open PR found for branch "${branch}". Push it and create one with 'gh pr create'.` }
  if (pr.headBranch !== branch) return { error: `PR branch mismatch: PR is "${pr.headBranch}", current branch is "${branch}".` }

  try {
    const { action } = upsertCarbonComment(pr.repository, pr.number, markdown, run)
    return { output: `${action === "updated" ? "Updated" : "Posted"} carbon footprint on PR #${pr.number}: ${formatCo2(fp.co2g)} CO₂e` }
  } catch (e: any) {
    return { error: `Could not post to PR #${pr.number}: ${String(e?.stderr || e?.message || e).trim()}` }
  }
}
