import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { MARKER, findCarbonComment, getCurrentPR, repoFromUrl, upsertCarbonComment, type Run } from "../src/pr/gh.ts"

type Call = { cmd: string; args: string[]; input?: string }

function fakeGh(opts: { ids?: string; fail?: (args: string[]) => boolean; pr?: unknown }) {
  const calls: Call[] = []
  const run: Run = (cmd, args, o) => {
    calls.push({ cmd, args, input: o?.input })
    if (opts.fail?.(args)) throw new Error("gh failed")
    if (args[0] === "api" && args[1] === "user") return "me\n"
    if (args[0] === "api" && args.includes("--paginate")) return opts.ids ?? ""
    if (args[0] === "pr" && args[1] === "view") return JSON.stringify(opts.pr)
    return ""
  }
  return { run, calls }
}

describe("repoFromUrl", () => {
  it("extracts owner/repo", () => {
    assert.equal(repoFromUrl("https://github.com/DigitalPebble/alder/pull/1"), "DigitalPebble/alder")
    assert.equal(repoFromUrl("not a url"), null)
  })
})

describe("getCurrentPR", () => {
  it("reads the PR and derives the repository from its url", () => {
    const { run, calls } = fakeGh({ pr: { number: 1, headRefName: "b", baseRefName: "main", url: "https://github.com/o/r/pull/1" } })
    assert.deepEqual(getCurrentPR("/p", run), { number: 1, headBranch: "b", baseBranch: "main", repository: "o/r" })
    assert.equal(calls[0].args.join(" "), "pr view --json number,headRefName,baseRefName,url")
  })

  it("returns null when gh fails", () => {
    const { run } = fakeGh({ fail: () => true })
    assert.equal(getCurrentPR("/p", run), null)
  })
})

describe("findCarbonComment", () => {
  it("filters on the current user and the marker, and returns the first id", () => {
    const { run, calls } = fakeGh({ ids: "111\n222\n" })
    assert.equal(findCarbonComment("o/r", 5, run), 111)
    const jq = calls[1].args[calls[1].args.indexOf("--jq") + 1]
    assert.ok(jq.includes('.user.login == "me"'))
    assert.ok(jq.includes(MARKER))
    assert.ok(calls[1].args.includes("repos/o/r/issues/5/comments"))
  })

  it("returns null when there is none", () => {
    assert.equal(findCarbonComment("o/r", 5, fakeGh({ ids: "" }).run), null)
  })
})

describe("upsertCarbonComment", () => {
  it("updates the existing comment in place with PATCH, never creating another", () => {
    const { run, calls } = fakeGh({ ids: "111\n" })
    assert.deepEqual(upsertCarbonComment("o/r", 5, "report", run), { action: "updated", id: 111 })
    const patch = calls.find((c) => c.args.includes("PATCH"))!
    assert.ok(patch.args.includes("repos/o/r/issues/comments/111"))
    assert.equal(patch.input, `${MARKER}\nreport`)
    assert.ok(!calls.some((c) => c.args[0] === "pr" && c.args[1] === "comment"))
  })

  it("creates a comment when there is none, sending the body on stdin", () => {
    const { run, calls } = fakeGh({ ids: "" })
    assert.deepEqual(upsertCarbonComment("o/r", 5, "it's `quoted` $(x)", run), { action: "created" })
    const create = calls.find((c) => c.args[0] === "pr" && c.args[1] === "comment")!
    assert.deepEqual(create.args, ["pr", "comment", "5", "--repo", "o/r", "--body-file", "-"])
    assert.equal(create.input, `${MARKER}\nit's \`quoted\` $(x)`)
  })

  it("does not fall back to creating a comment when the update fails", () => {
    const { run, calls } = fakeGh({ ids: "111\n", fail: (a) => a.includes("PATCH") })
    assert.throws(() => upsertCarbonComment("o/r", 5, "report", run), /gh failed/)
    assert.ok(!calls.some((c) => c.args[0] === "pr" && c.args[1] === "comment"))
  })
})

import { postBranchReport } from "../src/pr/report.ts"
import type { CallRecord } from "../src/core/impact.ts"

const call = (over: Partial<CallRecord> = {}): CallRecord => ({
  requestId: "r1", ts: 0, sessionID: "s", project: "/p", providerID: "greenpt", model: "m", gitBranch: "feat",
  inputTokens: 10, outputTokens: 5, reasoningTokens: 0, energyWh: 1, co2g: 2, inferenceMs: 1, impactVersion: "v", ...over,
})

function repoGh(opts: { branch?: string; prHead?: string; hasPr?: boolean; existing?: string; failPatch?: boolean }) {
  const calls: Call[] = []
  const run: Run = (cmd, args, o) => {
    calls.push({ cmd, args, input: o?.input })
    if (cmd === "git" && args[0] === "rev-parse" && args.includes("--abbrev-ref")) return `${opts.branch ?? "feat"}\n`
    if (cmd === "git") return "abc1234\n"
    if (args[0] === "pr" && args[1] === "view") {
      if (opts.hasPr === false) throw new Error("no pull requests found")
      return JSON.stringify({ number: 7, headRefName: opts.prHead ?? "feat", baseRefName: "main", url: "https://github.com/o/r/pull/7" })
    }
    if (args[0] === "api" && args[1] === "user") return "me\n"
    if (args.includes("--paginate")) return opts.existing ?? ""
    if (opts.failPatch && args.includes("PATCH")) throw Object.assign(new Error("x"), { stderr: "HTTP 403" })
    return ""
  }
  return { run, calls }
}

describe("postBranchReport", () => {
  const base = { directory: "/p", project: "/p" }

  it("previews without touching GitHub", () => {
    const { run, calls } = repoGh({})
    const r = postBranchReport({ ...base, calls: [call()], dryRun: true, run })
    assert.ok("output" in r && r.output.includes("## Alder Carbon Report") && r.output.includes("nothing posted"))
    assert.ok(!calls.some((c) => c.cmd === "gh"))
  })

  it("reports when nothing was recorded for the branch", () => {
    const r = postBranchReport({ ...base, calls: [call({ gitBranch: "other" })], run: repoGh({}).run })
    assert.deepEqual(r, { output: 'No model calls recorded for branch "feat".' })
  })

  it("errors on a detached HEAD", () => {
    const r = postBranchReport({ ...base, calls: [call()], run: repoGh({ branch: "HEAD" }).run })
    assert.ok("error" in r)
  })

  it("errors when the branch has no PR", () => {
    const r = postBranchReport({ ...base, calls: [call()], run: repoGh({ hasPr: false }).run })
    assert.ok("error" in r && r.error.includes("No open PR"))
  })

  it("errors on a PR branch mismatch", () => {
    const r = postBranchReport({ ...base, calls: [call()], run: repoGh({ prHead: "elsewhere" }).run })
    assert.ok("error" in r && r.error.includes("mismatch"))
  })

  it("creates, then updates, the comment", () => {
    const created = postBranchReport({ ...base, calls: [call()], run: repoGh({}).run })
    assert.ok("output" in created && created.output.startsWith("Posted carbon footprint on PR #7"))
    const updated = postBranchReport({ ...base, calls: [call()], run: repoGh({ existing: "99\n" }).run })
    assert.ok("output" in updated && updated.output.startsWith("Updated carbon footprint on PR #7"))
  })

  it("returns gh's message when posting fails", () => {
    const r = postBranchReport({ ...base, calls: [call()], run: repoGh({ existing: "99\n", failPatch: true }).run })
    assert.ok("error" in r && r.error.includes("HTTP 403"))
  })
})
