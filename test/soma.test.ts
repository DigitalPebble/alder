import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { estimateCall } from "../src/capture/estimate.ts"
import { branchFootprint, formatFootprintMarkdown } from "../src/core/branch.ts"
import type { CallRecord } from "../src/core/impact.ts"
import { parseSomaFactors, somaEstimate, SOMA_ATTRIBUTION } from "../src/core/soma.ts"
import { sessionReport } from "../src/report/text.ts"
import { retrySeconds, SomaClient, somaOptionsFrom } from "../src/soma/client.ts"

const intensity = { gco2ePerKwh: 400, location: "test grid" }

/** Facility energy of 100, 10 and 1000 Wh, embodied of 0.02, 0.01 and 0.03 kg per million tokens. */
const data = (classAssumed = false) => ({
  class_assumed: classAssumed,
  model_class: "B",
  factor_version: "soma-ai-ef-test",
  energy: {
    by_token_type: {
      input: { gpu_wh: 1, server_wh: 80, facility_wh: 100, kg_co2e: { electricity: 1, embodied: 0.02, training: 5 } },
      cached_input: { gpu_wh: 1, server_wh: 8, facility_wh: 10, kg_co2e: { electricity: 1, embodied: 0.01, training: 5 } },
      output: { gpu_wh: 1, server_wh: 800, facility_wh: 1000, kg_co2e: { electricity: 1, embodied: 0.03, training: 5 } },
    },
  },
})

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

function client(responses: Response[], extra: Partial<ConstructorParameters<typeof SomaClient>[0]> = {}) {
  const requests: { url: string; auth: string | null }[] = []
  const soma = new SomaClient({
    token: "test-token",
    url: "http://soma.test",
    cachePath: join(mkdtempSync(join(tmpdir(), "soma-")), "soma-factors.json"),
    sleep: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      requests.push({ url, auth: new Headers(init.headers).get("Authorization") })
      const next = responses.shift()
      if (!next) throw new Error("no more responses")
      return next
    }) as typeof fetch,
    ...extra,
  })
  return { soma, requests }
}

test("parses SOMA factors and rejects assumed classes and non-text models", () => {
  const factors = parseSomaFactors(data())!
  assert.deepEqual(factors.output, { facilityWh: 1000, embodiedKg: 0.03 })
  assert.equal(factors.version, "soma-ai-ef-test")
  assert.equal(parseSomaFactors(data(true)), null)
  assert.equal(parseSomaFactors({ model_type: "embedding_text", units: [] }), null)
  assert.throws(() => parseSomaFactors({ class_assumed: false }))
})

test("SOMA estimate uses facility energy per token type and keeps embodied apart", () => {
  // 2M input of which 1M cached, 1M output
  const estimate = somaEstimate({ inputTokens: 2_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 }, parseSomaFactors(data())!, intensity)
  assert.equal(estimate.energyWh, 100 + 10 + 1000)
  assert.ok(Math.abs(estimate.co2g - 1110 * 0.4) < 1e-9)
  assert.ok(Math.abs(estimate.embodiedCo2g! - 60) < 1e-9)
  assert.equal(estimate.methodologyId, "soma")
  assert.equal(estimate.methodologyVersion, "soma-ai-ef-test")
  assert.equal(estimate.modelFamily, "class B")
  assert.equal(estimate.carbonIntensityLocation, "test grid")
})

test("client sends the key, fetches a model once and caches it on disk", async () => {
  const { soma, requests } = client([json({ data: data() })])
  const [a, b] = await Promise.all([soma.factors("claude-sonnet-4-5"), soma.factors("claude-sonnet-4-5")])
  assert.equal(a?.version, "soma-ai-ef-test")
  assert.equal(b, a)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, "http://soma.test/api/v1/ai-factors?model=claude-sonnet-4-5")
  assert.equal(requests[0].auth, "Bearer test-token")
})

test("client reloads its disk cache and expires it after a day", async () => {
  const cachePath = join(mkdtempSync(join(tmpdir(), "soma-")), "soma-factors.json")
  let now = 1_000
  const first = client([json({ data: data() })], { cachePath, now: () => now })
  await first.soma.factors("m")
  assert.ok(existsSync(cachePath))

  const second = client([], { cachePath, now: () => now })
  assert.equal((await second.soma.factors("m"))?.version, "soma-ai-ef-test")
  assert.equal(second.requests.length, 0)

  now += 24 * 60 * 60 * 1000
  const third = client([json({ data: data(true) })], { cachePath, now: () => now })
  assert.equal(await third.soma.factors("m"), null)
  assert.equal(third.requests.length, 1)
})

test("client caches unsupported models and retries on 429 and 5xx", async () => {
  const { soma, requests } = client([
    json({ error: "unsupported_modality" }, 422),
    json({}, 429, { "Retry-After": "0" }),
    json({}, 503),
    json({ data: data() }),
  ])
  assert.equal(await soma.factors("music"), null)
  assert.equal(await soma.factors("music"), null)
  assert.equal((await soma.factors("busy"))?.version, "soma-ai-ef-test")
  assert.equal(requests.length, 4)
})

test("client fails open, then waits before calling again", async () => {
  let now = 0
  const { soma, requests } = client([json({}, 401), json({ data: data() })], { now: () => now })
  assert.equal(await soma.factors("m"), undefined)
  assert.equal(await soma.factors("m"), undefined)
  assert.equal(requests.length, 1)
  now += 10 * 60 * 1000
  assert.equal((await soma.factors("m"))?.version, "soma-ai-ef-test")
})

test("reads Retry-After and the key, with the environment first", () => {
  assert.equal(retrySeconds("7"), 7)
  assert.equal(retrySeconds("3600"), 60)
  assert.equal(retrySeconds(null), 10)
  assert.equal(retrySeconds("Tue, 08 Dec 2026 10:00:00 GMT"), 10)
  assert.equal(somaOptionsFrom({}, {}), undefined)
  assert.equal(somaOptionsFrom({ soma: { token: "opt" } }, {})?.token, "opt")
  assert.equal(somaOptionsFrom({ soma: { token: "opt" } }, { SOMA_TOKEN: "env" })?.token, "env")
})

test("estimateCall uses SOMA first and falls back to Claude Carbon", async () => {
  const call = { inputTokens: 1000, cacheReadTokens: 0, outputTokens: 100 }
  const input = { providerID: "anthropic", model: "claude-sonnet-4-5", carbonIntensity: intensity }

  const somaFirst = await estimateCall(call, { ...input, soma: { factors: async () => parseSomaFactors(data()) } })
  assert.equal(somaFirst?.methodologyId, "soma")

  const unknown = await estimateCall(call, { ...input, soma: { factors: async () => null } })
  assert.equal(unknown?.methodologyId, "claude-carbon")

  const down = await estimateCall(call, { ...input, soma: { factors: async () => undefined } })
  assert.equal(down?.methodologyId, "claude-carbon")

  assert.equal((await estimateCall(call, input))?.methodologyId, "claude-carbon")
  assert.equal(await estimateCall(call, { ...input, providerID: "greenpt", model: "gemma4", soma: { factors: async () => null } }), undefined)
})

test("reports name SOMA, its version and embodied emissions", () => {
  const estimate = somaEstimate({ inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, parseSomaFactors(data())!, intensity)
  const call: CallRecord = {
    requestId: "r1", ts: 0, sessionID: "s1", project: "/p", gitBranch: "b", providerID: "openai", model: "gpt-5",
    source: "estimated", inputTokens: 1_000_000, outputTokens: 0, reasoningTokens: 0, inferenceMs: 0, impactVersion: "",
    ...estimate,
  }
  const text = sessionReport([call], "s1")
  assert.ok(text.includes("embodied 20"))
  assert.ok(text.endsWith(SOMA_ATTRIBUTION))
  const markdown = formatFootprintMarkdown(branchFootprint([call], "b", "/p"))
  assert.ok(markdown.includes("estimates from SOMA soma-ai-ef-test"))
  assert.ok(markdown.includes("Embodied hardware emissions"))
  assert.ok(markdown.includes("Carbon data powered by [SOMA]"))
})
