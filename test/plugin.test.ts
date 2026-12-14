import { test, mock } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("http.response hook records impact without consuming the body", async () => {
  process.env.ALDER_DIR = mkdtempSync(join(tmpdir(), "co2-"))
  const hooks: Record<string, (e: any) => void> = {}
  const ctx = {
    location: { directory: "/p", project: { canonical: "/p" } },
    session: { hook: async (n: string, cb: any) => ((hooks[n] = cb), { dispose: async () => {} }), synthetic: async () => {} },
    tool: { transform: async () => ({ dispose: async () => {} }) },
    rpc: { register: async () => ({ dispose: async () => {}, events: { emit: async () => {} } }) },
  }
  const mod = (await import("../src/index.ts").catch((e) => e)) as any
  if (mod instanceof Error) return console.log("skip: @opencode/plugin not installed locally")
  await mod.default.setup(ctx)
  const body = readFileSync(new URL("./fixtures/chat-stream-usage.txt", import.meta.url), "utf8")
  const event = { sessionID: "ses_1", kind: "primary", model: { providerID: "greenpt", id: "gemma4" }, response: new Response(body, { status: 200 }) }
  hooks["http.response"](event)
  assert.equal(await event.response.text(), body)
  await new Promise((r) => setTimeout(r, 50))
  const rows = readFileSync(join(process.env.ALDER_DIR!, "calls.jsonl"), "utf8").trim().split("\n")
  assert.equal(rows.length, 1)
  assert.equal(JSON.parse(rows[0]).sessionID, "ses_1")
  assert.equal(JSON.parse(rows[0]).source, "reported")
})

test("http.response hook records a response without impact as missing", async () => {
  process.env.ALDER_DIR = mkdtempSync(join(tmpdir(), "co2-"))
  const hooks: Record<string, (e: any) => void> = {}
  const ctx = {
    location: { directory: "/p", project: { canonical: "/p" } },
    session: { hook: async (n: string, cb: any) => ((hooks[n] = cb), { dispose: async () => {} }), synthetic: async () => {} },
    tool: { transform: async () => ({ dispose: async () => {} }) },
    rpc: { register: async () => ({ dispose: async () => {}, events: { emit: async () => {} } }) },
  }
  const mod = (await import("../src/index.ts").catch((e) => e)) as any
  if (mod instanceof Error) return console.log("skip: @opencode/plugin not installed locally")
  await mod.default.setup(ctx)
  const body = JSON.stringify({ id: "chatcmpl-1", model: "other", usage: { prompt_tokens: 7, completion_tokens: 2 } })
  hooks["http.response"]({ sessionID: "ses_2", kind: "primary", model: { providerID: "llmao", id: "other" }, response: new Response(body, { status: 200 }) })
  await new Promise((r) => setTimeout(r, 50))
  const row = JSON.parse(readFileSync(join(process.env.ALDER_DIR!, "calls.jsonl"), "utf8").trim())
  assert.equal(row.source, "missing")
  assert.equal(row.providerID, "llmao")
  assert.equal(row.inputTokens, 7)
  assert.equal(row.co2g, 0)
})

test("http.response hook estimates supported models with configured intensity", async () => {
  process.env.ALDER_DIR = mkdtempSync(join(tmpdir(), "co2-"))
  const hooks: Record<string, (e: any) => void> = {}
  const ctx = {
    options: { carbonIntensity: { gco2ePerKwh: 400, location: "test grid" } },
    location: { directory: "/p", project: { canonical: "/p" } },
    session: { hook: async (n: string, cb: any) => ((hooks[n] = cb), { dispose: async () => {} }), synthetic: async () => {} },
    tool: { transform: async () => ({ dispose: async () => {} }) },
    rpc: { register: async () => ({ dispose: async () => {}, events: { emit: async () => {} } }) },
  }
  const mod = (await import("../src/index.ts").catch((e) => e)) as any
  if (mod instanceof Error) return console.log("skip: @opencode/plugin not installed locally")
  await mod.default.setup(ctx)
  const body = JSON.stringify({
    type: "message",
    id: "msg-estimate-1",
    model: "claude-sonnet-5-5",
    usage: { input_tokens: 1000, cache_read_input_tokens: 500, output_tokens: 100 },
  })
  hooks["http.response"]({ sessionID: "ses_3", kind: "primary", model: { providerID: "anthropic", id: "sonnet" }, response: new Response(body) })
  await new Promise((r) => setTimeout(r, 50))
  const row = JSON.parse(readFileSync(join(process.env.ALDER_DIR!, "calls.jsonl"), "utf8").trim())
  assert.equal(row.source, "estimated")
  assert.equal(row.model, "claude-sonnet-5-5")
  assert.equal(row.cacheReadTokens, 500)
  assert.equal(row.methodologyId, "claude-carbon")
  assert.equal(row.carbonIntensityGPerKwh, 400)
  assert.equal(row.carbonIntensityLocation, "test grid")
  assert.ok(row.energyWh > 0)
  assert.ok(row.co2g > 0)
})
