import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { carbonIntensityFromOptions, estimateImpact } from "../src/core/estimate.ts"
import { extractMissing, extractRecord, hasProviderImpact, normalizeImpact, parseSse } from "../src/core/impact.ts"
import { bucket, byPeriod, sum } from "../src/core/aggregate.ts"

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")

test("normalizeImpact converts Wms and ugCO2e", () => {
  const n = normalizeImpact({ version: "v", inferenceTime: { total: 197, unit: "ms" }, energy: { total: 3_600_000, unit: "Wms" }, emissions: { total: 1_000_000, unit: "ugCO2e" } })
  assert.equal(n?.energyWh, 1)
  assert.equal(n?.co2g, 1)
  assert.equal(n?.inferenceMs, 197)
})

test("normalizeImpact rejects unknown units and shapes", () => {
  assert.equal(normalizeImpact({ energy: { total: 1, unit: "furlongs" }, emissions: { total: 1, unit: "ugCO2e" } }), undefined)
  assert.equal(normalizeImpact({ energy: 5 }), undefined)
  assert.equal(normalizeImpact(null), undefined)
})

test("non-streaming fixture", () => {
  const r = extractRecord(fx("chat-nonstream.json"))
  assert.equal(r?.requestId, "chatcmpl-33cd81cf-c2eb-4a04-b4ba-89f1a0e53494")
  assert.equal(r?.model, "gemma4")
  assert.equal(r?.inputTokens, 18)
  assert.equal(r?.outputTokens, 20)
  assert.equal(r?.reasoningTokens, 19)
  assert.ok(Math.abs(r!.energyWh - 76823 / 3_600_000) < 1e-12)
  assert.ok(Math.abs(r!.co2g - 594e-6) < 1e-12)
})

for (const name of ["chat-stream-usage.txt", "chat-stream-plain.txt"]) {
  test(`streaming fixture ${name}`, () => {
    assert.ok(parseSse(fx(name)).length > 1)
    const r = extractRecord(fx(name))
    assert.ok(r && r.energyWh > 0 && r.co2g > 0)
    assert.equal(r.inputTokens, 18)
  })
}

test("body without impact yields nothing", () => {
  assert.equal(extractRecord('{"id":"x","usage":{}}'), undefined)
  assert.equal(extractRecord("data: [DONE]\n\n"), undefined)
  assert.equal(hasProviderImpact('{"id":"x","usage":{}}'), false)
  assert.equal(hasProviderImpact('{"id":"x","impact":{"energy":{"total":1,"unit":"unsupported"}}}'), true)
})

test("extractMissing keeps tokens and zero impact for a response without impact", () => {
  const json = '{"id":"x","model":"m","usage":{"prompt_tokens":10,"completion_tokens":3}}'
  assert.deepEqual(extractMissing(json), {
    requestId: "x", model: "m", inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 3, reasoningTokens: 0, energyWh: 0, co2g: 0, inferenceMs: 0, impactVersion: "",
  })
  const sse = 'data: {"id":"y","usage":{"input_tokens":5,"output_tokens":2}}\n\ndata: [DONE]\n\n'
  assert.equal(extractMissing(sse)?.inputTokens, 5)
  assert.equal(extractMissing('{"error":"nope"}'), undefined)
  assert.equal(extractMissing("data: [DONE]\n\n"), undefined)
})

test("extractMissing understands Anthropic Messages streams, counting cached input", () => {
  const sse = [
    'event: message_start',
    'data: {"message":{"id":"msg_01","model":"claude-sonnet-5-5","role":"assistant","type":"message","usage":{"cache_creation_input_tokens":100,"cache_read_input_tokens":18387,"input_tokens":4,"output_tokens":5}},"type":"message_start"}',
    '',
    'event: content_block_delta',
    'data: {"delta":{"text":"Hi","type":"text_delta"},"index":0,"type":"content_block_delta"}',
    '',
    'event: message_delta',
    'data: {"delta":{"stop_reason":"end_turn"},"type":"message_delta","usage":{"output_tokens":7}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
    'data: [DONE]',
    '',
  ].join("\n")
  const r = extractMissing(sse)!
  assert.equal(r.requestId, "msg_01")
  assert.equal(r.model, "claude-sonnet-5-5")
  assert.equal(r.inputTokens, 4 + 18387 + 100)
  assert.equal(r.cacheReadTokens, 18387)
  assert.equal(r.cacheWriteTokens, 100)
  assert.equal(r.outputTokens, 7)
  assert.equal(r.co2g, 0)
})

test("extractMissing understands OpenAI Responses streams and shortens long ids", () => {
  const longId = "A".repeat(400)
  const sse = [
    'event: response.created',
    `data: {"response":{"id":"${longId}","model":"gpt-x","usage":null,"status":"in_progress"},"type":"response.created"}`,
    '',
    'event: response.completed',
    `data: {"response":{"id":"${longId}","model":"gpt-x","status":"completed","usage":{"input_tokens":441,"output_tokens":12,"output_tokens_details":{"reasoning_tokens":3}}},"type":"response.completed"}`,
    '',
  ].join("\n")
  const r = extractMissing(sse)!
  assert.match(r.requestId, /^h_[0-9a-f]{40}$/)
  assert.equal(extractMissing(sse)!.requestId, r.requestId)
  assert.equal(r.inputTokens, 441)
  assert.equal(r.outputTokens, 12)
  assert.equal(r.reasoningTokens, 3)
})

test("extractMissing separates cached OpenAI prompt tokens", () => {
  const body = JSON.stringify({
    id: "chatcmpl-cached",
    model: "claude-sonnet-5-5",
    usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 75 } },
  })
  const r = extractMissing(body)!
  assert.equal(r.inputTokens, 100)
  assert.equal(r.cacheReadTokens, 75)
})

test("extractMissing understands a non-streamed Anthropic message", () => {
  const json = '{"type":"message","id":"msg_02","model":"m","usage":{"input_tokens":10,"cache_read_input_tokens":5,"output_tokens":2}}'
  const r = extractMissing(json)!
  assert.equal(r.inputTokens, 15)
  assert.equal(r.outputTokens, 2)
})

test("estimates supported Claude families and applies configured carbon intensity", () => {
  const intensity = carbonIntensityFromOptions({ carbonIntensity: { gco2ePerKwh: 400, location: "test grid" } })
  const estimate = estimateImpact(
    { inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 1_000_000 },
    { providerID: "compatible", model: "claude-sonnet-5-5", carbonIntensity: intensity },
  )!
  assert.equal(estimate.methodologyId, "claude-carbon")
  assert.equal(estimate.modelFamily, "sonnet")
  assert.equal(estimate.carbonIntensityGPerKwh, 400)
  assert.equal(estimate.carbonIntensityLocation, "test grid")
  assert.ok(Math.abs(estimate.energyWh - (865 * 1000) / 287) < 1e-10)
  assert.ok(Math.abs(estimate.co2g - estimate.energyWh * 400 / 1000) < 1e-10)
})

test("estimator discounts cached input and leaves unsupported models unestimated", () => {
  const intensity = carbonIntensityFromOptions(undefined)
  const cached = estimateImpact(
    { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 0 },
    { providerID: "anthropic", model: "sonnet", carbonIntensity: intensity },
  )!
  assert.ok(Math.abs(cached.co2g - 39 * 0.08) < 1e-10)
  assert.equal(
    estimateImpact(
      { inputTokens: 10, outputTokens: 2 },
      { providerID: "openai", model: "gpt-x", carbonIntensity: intensity },
    ),
    undefined,
  )
  assert.equal(carbonIntensityFromOptions({ carbonIntensity: { gco2ePerKwh: -1 } }).gco2ePerKwh, 287)
})

test("estimates are included in totals and identified separately from reported calls", () => {
  const base = { requestId: "", ts: 0, inputTokens: 1, outputTokens: 1, reasoningTokens: 0, inferenceMs: 0, impactVersion: "" }
  assert.deepEqual(sum([
    { ...base, requestId: "a", energyWh: 1, co2g: 2 },
    { ...base, requestId: "b", energyWh: 3, co2g: 4, source: "estimated" as const },
  ]), { calls: 2, inputTokens: 2, outputTokens: 2, energyWh: 4, co2g: 6, missingCalls: 0, estimatedCalls: 1, estimatedEnergyWh: 3, estimatedCo2g: 4, embodiedCo2g: 0 })
})

test("missing calls are counted but add no CO2e or energy", () => {
  const base = { requestId: "", ts: 0, inputTokens: 1, outputTokens: 1, reasoningTokens: 0, inferenceMs: 0, impactVersion: "" }
  const t = sum([
    { ...base, requestId: "a", energyWh: 1, co2g: 2 },
    { ...base, requestId: "b", energyWh: 0, co2g: 0, source: "missing" as const },
  ])
  assert.deepEqual(t, { calls: 2, inputTokens: 2, outputTokens: 2, energyWh: 1, co2g: 2, missingCalls: 1, estimatedCalls: 0, estimatedEnergyWh: 0, estimatedCo2g: 0, embodiedCo2g: 0 })
})

test("aggregation and buckets", () => {
  const base = { requestId: "", inputTokens: 1, outputTokens: 2, reasoningTokens: 0, inferenceMs: 0, impactVersion: "" }
  const t1 = Date.UTC(2026, 11, 11)
  const t2 = Date.UTC(2026, 11, 12)
  const calls = [
    { ...base, requestId: "a", ts: t1, energyWh: 1, co2g: 2 },
    { ...base, requestId: "b", ts: t2, energyWh: 3, co2g: 4 },
  ]
  assert.deepEqual(sum(calls), { calls: 2, inputTokens: 2, outputTokens: 4, energyWh: 4, co2g: 6, missingCalls: 0, estimatedCalls: 0, estimatedEnergyWh: 0, estimatedCo2g: 0, embodiedCo2g: 0 })
  assert.equal(bucket(t1, "week"), "2026-W50")
  assert.equal(bucket(Date.UTC(2027, 0, 1), "week"), "2026-W53")
  assert.deepEqual([...byPeriod(calls, "day").keys()], ["2026-12-11", "2026-12-12"])
  assert.equal(byPeriod(calls, "month").get("2026-12")?.co2g, 6)
})

import { sidebarSummary } from "../src/report/summary.ts"

test("sidebar summary scopes session, today, month, all-time", () => {
  const base = { requestId: "", inputTokens: 0, outputTokens: 0, reasoningTokens: 0, inferenceMs: 0, impactVersion: "" }
  const now = Date.UTC(2026, 11, 11, 12)
  const calls = [
    { ...base, requestId: "a", ts: now, sessionID: "s1", energyWh: 1, co2g: 1 },
    { ...base, requestId: "b", ts: now, sessionID: "child", energyWh: 1, co2g: 1 },
    { ...base, requestId: "c", ts: now - 86_400_000, sessionID: "other", energyWh: 1, co2g: 1 },
    { ...base, requestId: "d", ts: Date.UTC(2026, 10, 1), sessionID: "old", energyWh: 1, co2g: 1 },
  ]
  const s = sidebarSummary(calls, ["s1", "child"], now)
  assert.equal(s.calls, 2)
  assert.equal(s.session, "2.00 g · 2.00 Wh")
  assert.equal(s.today, "2.00 g · 2.00 Wh")
  assert.equal(s.month, "3.00 g · 3.00 Wh")
  assert.equal(s.allTime, "4.00 g · 4.00 Wh")
})
