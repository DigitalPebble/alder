import { execFileSync } from "node:child_process"

export interface PRInfo {
  number: number
  headBranch: string
  baseBranch: string
  /** owner/repo */
  repository: string
}

export const MARKER = "<!-- alder-carbon-marker -->"

/** Runs a command and returns stdout. Injectable so the comment logic can be tested without gh. */
export type Run = (cmd: string, args: string[], opts?: { input?: string; cwd?: string }) => string

const defaultRun: Run = (cmd, args, opts) =>
  execFileSync(cmd, args, { encoding: "utf8", input: opts?.input, cwd: opts?.cwd, stdio: ["pipe", "pipe", "pipe"] })

/** owner/repo from a PR url such as https://github.com/owner/repo/pull/1 */
export function repoFromUrl(url: string): string | null {
  const m = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+/.exec(url)
  return m ? m[1] : null
}

/**
 * Get the PR of the current branch via gh CLI.
 */
export function getCurrentPR(cwd?: string, run: Run = defaultRun): PRInfo | null {
  try {
    const pr = JSON.parse(run("gh", ["pr", "view", "--json", "number,headRefName,baseRefName,url"], { cwd }))
    const repository = repoFromUrl(pr.url)
    if (!repository) return null
    return { number: pr.number, headBranch: pr.headRefName, baseBranch: pr.baseRefName, repository }
  } catch {
    return null
  }
}

/**
 * Current git branch in `cwd`, or null.
 */
export function getCurrentBranch(cwd?: string, run: Run = defaultRun): string | null {
  try {
    return run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd }).trim() || null
  } catch {
    return null
  }
}

/**
 * Get current git commit hash.
 */
export function getCurrentCommit(cwd?: string, run: Run = defaultRun): string | null {
  try {
    return run("git", ["rev-parse", "--short", "HEAD"], { cwd }).trim()
  } catch {
    return null
  }
}

/**
 * Id of our sticky comment on the PR: the first comment written by the current gh user that carries the marker.
 * Comments by other users are ignored (they cannot be edited, and anyone can copy the marker).
 */
export function findCarbonComment(repository: string, prNumber: number, run: Run = defaultRun): number | null {
  const login = run("gh", ["api", "user", "--jq", ".login"]).trim()
  const out = run("gh", [
    "api",
    "--paginate",
    `repos/${repository}/issues/${prNumber}/comments`,
    "--jq",
    `.[] | select(.user.login == "${login}" and (.body | contains("${MARKER}"))) | .id`,
  ])
  const id = out.split("\n").map((s) => s.trim()).find(Boolean)
  return id ? Number(id) : null
}

/**
 * Update the sticky comment in place, or create it when there is none.
 * Throws when gh fails: a failed update must not silently turn into a second comment.
 */
export function upsertCarbonComment(repository: string, prNumber: number, markdown: string, run: Run = defaultRun): { action: "created" | "updated"; id?: number } {
  const body = `${MARKER}\n${markdown}`
  const existing = findCarbonComment(repository, prNumber, run)
  if (existing) {
    run("gh", ["api", "-X", "PATCH", `repos/${repository}/issues/comments/${existing}`, "-F", "body=@-"], { input: body })
    return { action: "updated", id: existing }
  }
  run("gh", ["pr", "comment", String(prNumber), "--repo", repository, "--body-file", "-"], { input: body })
  return { action: "created" }
}
