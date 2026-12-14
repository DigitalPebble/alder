import { describe, it } from "node:test"
import assert from "node:assert"
import type { CallRecord } from "../src/core/impact.ts"
import { branchFootprint, formatFootprintMarkdown } from "../src/core/branch.ts"

const mockCalls: CallRecord[] = [
  {
    requestId: "req-1",
    ts: Date.now(),
    sessionID: "sess-1",
    project: "alder",
    providerID: "greenpt",
    model: "gemma4",
    kind: "primary",
    gitBranch: "feature/test",
    inputTokens: 1000,
    outputTokens: 100,
    reasoningTokens: 0,
    energyWh: 0.01,
    co2g: 0.5,
    inferenceMs: 100,
    impactVersion: "20250922",
  },
  {
    requestId: "req-2",
    ts: Date.now(),
    sessionID: "sess-1",
    project: "alder",
    providerID: "greenpt",
    model: "gemma4",
    kind: "primary",
    gitBranch: "feature/test",
    inputTokens: 2000,
    outputTokens: 200,
    reasoningTokens: 50,
    energyWh: 0.02,
    co2g: 1.5,
    inferenceMs: 200,
    impactVersion: "20250922",
  },
  {
    requestId: "req-3",
    ts: Date.now(),
    sessionID: "sess-2",
    project: "alder",
    providerID: "greenpt",
    model: "gemma4",
    kind: "primary",
    gitBranch: "main",
    inputTokens: 500,
    outputTokens: 50,
    reasoningTokens: 0,
    energyWh: 0.005,
    co2g: 0.25,
    inferenceMs: 50,
    impactVersion: "20250922",
  },
]

describe("branchFootprint", () => {
  it("sums calls for a specific branch", () => {
    const fp = branchFootprint(mockCalls, "feature/test", "alder")
    assert.strictEqual(fp.branch, "feature/test")
    assert.strictEqual(fp.co2g, 2.0)
    assert.strictEqual(fp.energyWh, 0.03)
    assert.strictEqual(fp.inputTokens, 3000)
    assert.strictEqual(fp.outputTokens, 300)
    assert.strictEqual(fp.sessionCount, 1)
    assert.strictEqual(fp.callCount, 2)
    assert.strictEqual(fp.providers.greenpt?.co2g, 2.0)
    assert.strictEqual(fp.providers.greenpt?.calls, 2)
    assert.strictEqual(fp.models["greenpt/gemma4"]?.co2g, 2.0)
    assert.strictEqual(fp.models["greenpt/gemma4"]?.provider, "greenpt")
    assert.strictEqual(fp.missingCalls, 0)
  })

  it("returns zero for empty branch", () => {
    const fp = branchFootprint(mockCalls, "nonexistent", "alder")
    assert.strictEqual(fp.co2g, 0)
    assert.strictEqual(fp.callCount, 0)
    assert.strictEqual(Object.keys(fp.providers).length, 0)
  })

  it("filters by project", () => {
    const fp = branchFootprint(mockCalls, "feature/test", "other-project")
    assert.strictEqual(fp.callCount, 0)
  })
})

describe("formatFootprintMarkdown", () => {
  it("formats small CO2 in grams", () => {
    const fp = branchFootprint(mockCalls, "feature/test", "alder")
    const md = formatFootprintMarkdown(fp)
    assert.ok(md.includes("## Alder Carbon Report"))
    assert.ok(md.includes("2.00 g"))
    assert.ok(md.includes("feature/test"))
    assert.ok(md.includes("alder"))
    assert.ok(md.includes("| CO₂e |"))
    assert.ok(md.includes("### By Provider"))
    assert.ok(md.includes("github.com/DigitalPebble/alder"))
  })

  it("includes commit hash when provided", () => {
    const fp = branchFootprint(mockCalls, "feature/test", "alder")
    const md = formatFootprintMarkdown(fp, "abc1234")
    assert.ok(md.includes("`abc1234`"))
  })

  it("marks estimate-based calls in the PR report", () => {
    const estimate: CallRecord = {
      ...mockCalls[0],
      requestId: "estimated-call",
      source: "estimated",
      methodologyId: "claude-carbon",
      methodologyVersion: "1",
      modelFamily: "sonnet",
    }
    const fp = branchFootprint([...mockCalls, estimate], "feature/test", "alder")
    assert.equal(fp.estimatedCalls, 1)
    assert.ok(formatFootprintMarkdown(fp).includes("1 call uses estimates from the Claude Carbon methodology"))
  })

  it("formats large CO2 in kg", () => {
    const largeFp: any = { ...branchFootprint(mockCalls, "feature/test", "alder"), co2g: 1500 }
    const md = formatFootprintMarkdown(largeFp)
    assert.ok(md.includes("1.50 kg"))
  })

  it("never includes the project path", () => {
    const secret = "/home/someone/clients/secret-project"
    const calls = mockCalls.map((c) => ({ ...c, project: secret }))
    const md = formatFootprintMarkdown(branchFootprint(calls, "feature/test", secret), "abc1234")
    assert.ok(!md.includes(secret))
    assert.ok(!md.includes("secret-project"))
    assert.ok(!md.includes("Project"))
    assert.strictEqual(md.split("\n").filter((l) => l.startsWith("**")).length, 2)
  })

  it("includes By Model section with provider", () => {
    const fp = branchFootprint(mockCalls, "feature/test", "alder")
    const md = formatFootprintMarkdown(fp)
    assert.ok(md.includes("### By Model"))
    assert.ok(md.includes("| Model | Provider |"))
    assert.ok(md.includes("gemma4"))
    assert.ok(md.includes("greenpt"))
    assert.ok(!md.includes("report no carbon data"))
  })

  it("shows providers without impact data as n/a and warns", () => {
    const other: CallRecord = {
      ...mockCalls[0],
      requestId: "req-x",
      providerID: "llmao",
      model: "gemma4-26b",
      inputTokens: 400,
      outputTokens: 100,
      energyWh: 0,
      co2g: 0,
      source: "missing",
    }
    const fp = branchFootprint([...mockCalls, other], "feature/test", "alder")
    assert.strictEqual(fp.co2g, 2.0)
    assert.strictEqual(fp.callCount, 3)
    assert.strictEqual(fp.missingCalls, 1)
    const md = formatFootprintMarkdown(fp)
    assert.ok(md.includes("| llmao | n/a | 500 | 1 |"))
    assert.ok(md.includes("| gemma4-26b | llmao | n/a | 500 |"))
    assert.ok(md.includes("| greenpt | 2.00 g | 3,300 | 2 |"))
    assert.ok(md.includes("1 call is unmetered because no provider impact or supported estimate was available"))
  })

  it("keeps the same model name under two providers apart", () => {
    const twin: CallRecord = { ...mockCalls[0], requestId: "req-y", providerID: "llmao", source: "missing", co2g: 0, energyWh: 0 }
    const fp = branchFootprint([...mockCalls, twin], "feature/test", "alder")
    assert.deepStrictEqual(Object.keys(fp.models).sort(), ["greenpt/gemma4", "llmao/gemma4"])
  })
})
