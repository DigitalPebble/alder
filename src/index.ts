import { Plugin } from "@opencode/plugin"
import { execSync } from "node:child_process"
import { extractMissing, extractRecord } from "./core/impact.ts"
import { formatCo2 } from "./core/aggregate.ts"
import type { Period } from "./core/aggregate.ts"
import { periodReport, sessionReport } from "./report/text.ts"
import { appendCall, readCalls } from "./store/calls.ts"

function getCurrentBranch(dir?: string): string | undefined {
  try {
    const opts = dir ? { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], cwd: dir } as const : { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] } as const
    return execSync("git rev-parse --abbrev-ref HEAD", opts).trim()
  } catch {
    return undefined
  }
}

const PERIODS = ["day", "week", "month", "year"]

export default Plugin.define({
  id: "alder",
  async setup(ctx) {
    const registrations = await Promise.all([
      ctx.session.hook("http.response", (event: any) => {
        try {
          const response: Response | undefined = event.response
          if (!response || !response.ok || !response.body) return
          const copy = response.clone()
          void copy
            .text()
            .then((body) => {
              const reported = extractRecord(body)
              const record = reported ?? extractMissing(body)
              if (!record || !record.requestId) return
              const project = ctx.location.project.canonical ?? ctx.location.directory
              appendCall({
                ...record,
                ts: Date.now(),
                sessionID: event.sessionID,
                project,
                providerID: event.model?.providerID,
                model: record.model ?? event.model?.id,
                kind: event.kind,
                gitBranch: getCurrentBranch(project),
                source: reported ? "reported" : "missing",
              })
            })
            .catch(() => {})
        } catch {}
      }),
      ctx.tool.transform((editor) => {
        editor.add({
          name: "co2_report",
          description: "Report the GreenPT-measured carbon footprint of this session or over a period",
          input: {
            type: "object",
            properties: { period: { type: "string", enum: PERIODS } },
            additionalProperties: false,
          },
          execute: async (input: any, context: any) => {
            const calls = readCalls()
            const content = input?.period
              ? periodReport(calls, input.period)
              : sessionReport(calls, context.sessionID)
            return { content }
          },
        })
        editor.add({
          name: "carbon_pr",
          description: "Post the GreenPT-measured carbon footprint of the current branch as a GitHub PR comment",
          input: {
            type: "object",
            properties: {
              dryRun: { type: "boolean", description: "Preview without posting" },
            },
            additionalProperties: false,
          },
          execute: async (input: any) => {
            const calls = readCalls()
            const project = ctx.location.project.canonical ?? ctx.location.directory
            const branch = getCurrentBranch(project)
            if (!branch) {
              return { error: "Not in a git repository or no branch detected" }
            }
            const { branchFootprint, formatFootprintMarkdown } = await import("./core/branch.ts")
            const fp = branchFootprint(calls, branch, project)
            if (fp.callCount === 0) {
              return { output: `No model calls recorded for branch "${branch}"` }
            }
            const { getCurrentPR, upsertCarbonComment, getCurrentCommit } = await import("./pr/gh.ts")
            const commitHash = getCurrentCommit(project) ?? undefined
            const markdown = formatFootprintMarkdown(fp, commitHash)
            if (input?.dryRun) {
              return { output: `Preview for branch "${branch}":\n\n${markdown}` }
            }
            const pr = getCurrentPR(project)
            if (!pr) {
              return { error: "No open PR found for current branch. Create one first with 'gh pr create'." }
            }
            if (pr.headBranch !== branch) {
              return { error: `PR branch mismatch: PR is "${pr.headBranch}", current branch is "${branch}"` }
            }
            try {
              const { action } = upsertCarbonComment(pr.repository, pr.number, markdown)
              return { output: `${action === "updated" ? "Updated" : "Posted"} carbon footprint on PR #${pr.number}: ${formatCo2(fp.co2g)} CO₂e` }
            } catch (e: any) {
              return { error: `Could not post to PR #${pr.number}: ${String(e?.stderr || e?.message || e).trim()}` }
            }
          },
        })
      }),
    ])
    return () => {
      for (const r of registrations) void r.dispose()
    }
  },
})
