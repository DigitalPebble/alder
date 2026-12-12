import { Rpc } from "@opencode/plugin/rpc"

const empty = { type: "object", additionalProperties: false } as const
const text = { type: "string" } as const

export const Alder = Rpc.define({
  id: "alder",
  methods: {
    summary: {
      input: {
        type: "object",
        properties: { sessionIDs: { type: "array", items: text } },
        required: ["sessionIDs"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          session: text,
          today: text,
          month: text,
          allTime: text,
          calls: { type: "number" },
        },
        required: ["session", "today", "month", "allTime", "calls"],
        additionalProperties: false,
      },
    },
    report: {
      input: {
        type: "object",
        properties: {
          period: { type: "string", enum: ["day", "week", "month", "year"] },
          sessionIDs: { type: "array", items: text },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { text },
        required: ["text"],
        additionalProperties: false,
      },
    },
    carbonPr: {
      input: {
        type: "object",
        properties: { directory: text, dryRun: { type: "boolean" } },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { text },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  events: {
    updated: { schema: empty },
  },
})
