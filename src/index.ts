import { Plugin } from "@opencode/plugin"
import { estimateCall } from "./capture/estimate.ts"
import { carbonIntensityFromOptions } from "./core/estimate.ts"
import { extractMissing, extractRecord, hasProviderImpact } from "./core/impact.ts"
import { getCurrentBranch } from "./pr/gh.ts"
import { postBranchReport } from "./pr/report.ts"
import { Alder } from "./rpc.ts"
import { sidebarSummary } from "./report/summary.ts"
import { periodReport, sessionReport } from "./report/text.ts"
import { SomaClient, somaOptionsFrom } from "./soma/client.ts"
import { appendCall, readCalls } from "./store/calls.ts"

const PERIODS = ["day", "week", "month", "year"]

export default Plugin.define({
  id: "alder",
  async setup(ctx) {
    const carbonIntensity = carbonIntensityFromOptions(ctx.options)
    const somaOptions = somaOptionsFrom(ctx.options)
    const soma = somaOptions ? new SomaClient(somaOptions) : undefined
    const rpc = await ctx.rpc.register(Alder, {
      summary: async (input: any) => sidebarSummary(readCalls(), input.sessionIDs ?? []),
      carbonPr: async (input: any) => {
        const directory = input?.directory ?? ctx.location.directory
        const result = postBranchReport({
          calls: readCalls(),
          directory,
          project: ctx.location.project.canonical ?? ctx.location.directory,
          dryRun: Boolean(input?.dryRun),
        })
        return { text: "error" in result ? result.error : result.output }
      },
      report: async (input: any) => ({
        text: input?.period
          ? periodReport(readCalls(), input.period)
          : sessionReport(readCalls(), input?.sessionIDs ?? []),
      }),
    })
    const registrations = await Promise.all([
      ctx.session.hook("http.response", (event: any) => {
        try {
          const response: Response | undefined = event.response
          if (!response || !response.ok || !response.body) return
          const copy = response.clone()
          void copy
            .text()
            .then(async (body) => {
              const reported = extractRecord(body)
              const record = reported ?? extractMissing(body)
              if (!record || !record.requestId) return
              const project = ctx.location.project.canonical ?? ctx.location.directory
              const providerID = event.model?.providerID
              const model = record.model ?? event.model?.id
              const estimate = reported || hasProviderImpact(body)
                ? undefined
                : await estimateCall(record, { providerID, model, carbonIntensity, soma })
              appendCall({
                ...record,
                ...estimate,
                ts: Date.now(),
                sessionID: event.sessionID,
                project,
                providerID,
                model,
                kind: event.kind,
                gitBranch: getCurrentBranch(ctx.location.directory) ?? undefined,
                source: reported ? "reported" : estimate ? "estimated" : "missing",
              })
              rpc.events.emit("updated", {}).catch(() => {})
            })
            .catch(() => {})
        } catch {}
      }),
      ctx.tool.transform((editor) => {
        editor.add({
          name: "carbon_report",
          description: "Report the provider-reported and estimated carbon footprint of this session or over a period",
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
          description: "Post the carbon footprint of the current git branch as a sticky comment on its GitHub PR (updated in place on re-run). Use dryRun to preview.",
          input: {
            type: "object",
            properties: {
              dryRun: { type: "boolean", description: "Preview without posting" },
            },
            additionalProperties: false,
          },
          execute: async (input: any) => {
            const directory = ctx.location.directory
            const result = postBranchReport({
              calls: readCalls(),
              directory,
              project: ctx.location.project.canonical ?? directory,
              dryRun: Boolean(input?.dryRun),
            })
            if ("error" in result) throw new Error(result.error)
            return { content: result.output }
          },
        })
      }),
    ])
    return () => {
      for (const r of registrations) void r.dispose()
      void rpc.dispose()
    }
  },
})
