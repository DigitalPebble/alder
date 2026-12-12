import { Plugin } from "@opencode/plugin"
import { extractRecord } from "./core/impact.ts"
import type { Period } from "./core/aggregate.ts"
import { periodReport, sessionReport } from "./report/text.ts"
import { appendCall, readCalls } from "./store/calls.ts"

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
              const record = extractRecord(body)
              if (!record || !record.requestId) return
              appendCall({
                ...record,
                ts: Date.now(),
                sessionID: event.sessionID,
                project: ctx.location.project.canonical ?? ctx.location.directory,
                providerID: event.model?.providerID,
                model: record.model ?? event.model?.id,
                kind: event.kind,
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
      }),
    ])
    return () => {
      for (const r of registrations) void r.dispose()
    }
  },
})
