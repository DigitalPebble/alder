import { execSync } from "node:child_process"

export interface PRInfo {
  number: number
  headBranch: string
  baseBranch: string
  repository: string
}

const MARKER = "<!-- alder-carbon-marker -->"

/**
 * Get current PR info via gh CLI.
 */
export function getCurrentPR(): PRInfo | null {
  try {
    const prJson = execSync("gh pr view --json number,headRefName,baseRefName,owner,name", {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    })
    const pr = JSON.parse(prJson)
    return {
      number: pr.number,
      headBranch: pr.headRefName,
      baseBranch: pr.baseRefName,
      repository: `${pr.owner.login}/${pr.name}`,
    }
  } catch {
    return null
  }
}

/**
 * Get current git commit hash.
 */
export function getCurrentCommit(): string | null {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim()
  } catch {
    return null
  }
}

/**
 * Find existing carbon comment on PR.
 */
export function findCarbonComment(prNumber: number): number | null {
  try {
    const commentsJson = execSync(`gh pr view ${prNumber} --json comments`, {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    })
    const comments = JSON.parse(commentsJson).comments as Array<{ body: string; databaseId: number }>
    const existing = comments.find((c) => c.body?.includes(MARKER))
    return existing?.databaseId ?? null
  } catch {
    return null
  }
}

/**
 * Create or update sticky comment on PR.
 */
export function upsertCarbonComment(prNumber: number, markdown: string): void {
  const body = `${MARKER}\n${markdown}`

  const existingId = findCarbonComment(prNumber)
  if (existingId) {
    execSync(`gh api graphql -F id=${existingId} -F body='${escapeShell(body)}' -f query='mutation($id: ID!, $body: String!) { updateIssueComment(input: { id: $id, body: $body }) { issueComment { id } } }'`, {
      stdio: "inherit",
    })
  } else {
    execSync(`gh pr comment ${prNumber} --body '${escapeShell(body)}'`, {
      stdio: "inherit",
    })
  }
}

function escapeShell(s: string): string {
  return s.replace(/'/g, "'\"'\"'")
}
