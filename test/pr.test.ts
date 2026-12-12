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
