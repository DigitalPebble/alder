# PR Summary Design

Posts the current branch's provider-reported and methodology-estimated carbon footprint as a sticky GitHub PR comment. Estimated calls are identified in the comment; unmetered calls are excluded from the totals.

## Repository

https://github.com/DigitalPebble/alder

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        OpenCode Plugin                          │
├─────────────────────────────────────────────────────────────────┤
│  Capture Layer (src/index.ts)                                   │
│  └─ http.response hook → adds git_branch to each CallRecord    │
├─────────────────────────────────────────────────────────────────┤
│  Store Layer (src/store/calls.ts)                               │
│  └─ JSONL with git_branch field per record                     │
├─────────────────────────────────────────────────────────────────┤
│  Core Logic (src/core/branch.ts)                                │
│  └─ Pure functions: branchFootprint(), formatReport()          │
├─────────────────────────────────────────────────────────────────┤
│  PR Integration (src/pr/gh.ts)                                  │
│  └─ gh CLI wrapper: findPR(), upsertComment()                  │
├─────────────────────────────────────────────────────────────────┤
│  Commands & Tools                                               │
│  └─ /carbon-pr command, carbon_pr tool                         │
└─────────────────────────────────────────────────────────────────┘
```

## Data Model

Add `gitBranch` to `CallRecord`:

```typescript
export interface CallRecord {
  requestId: string
  sessionID: string
  model: string
  inputTokens: number
  outputTokens: number
  reasoningTokens?: number
  energyWh: number
  co2g: number
  inferenceMs?: number
  impactVersion?: string
  ts: number
  project: string
  providerID?: string
  kind?: string
  gitBranch?: string  // NEW
}
```

Capture via `git rev-parse` in the session's working directory (`ctx.vcs.branch` is an object, not a string).

The report deliberately omits the project path (it can reveal client or directory names). Only the branch, commit, models and providers appear.

## GitHub Comment Format

```markdown
<!-- alder-carbon-marker -->
## Alder Carbon Report

**Branch:** `feature/xyz`  
**Commit:** `abc1234`

| Metric | Value |
|--------|-------|
| CO₂e | 12.34 g |
| Energy | 0.0456 Wh |
| Sessions | 3 |
| API Calls | 12 |

### Token Usage

| Type | Count |
|------|-------|
| Input | 45,678 |
| Output | 1,234 |

### By Provider

| Provider | CO₂e | Tokens | Calls |
|----------|------|--------|-------|
| greenpt | 12.34 g | 46,912 | 12 |

### By Model

| Model | Provider | CO₂e | Tokens |
|-------|----------|------|--------|
| qwen3.5-397b-a17b | greenpt | 12.34 g | 46,912 |

---
*Recorded by [ALDER](https://github.com/DigitalPebble/alder) using provider-reported data and documented estimates*
```

## Implementation

- **Sticky comment**: Hidden marker `<!-- alder-carbon-marker -->` + `gh pr comment --edit`
- **PR detection**: `gh pr view` to get current PR and branch
- **No PR**: Suggest creating one with `gh pr create`

## Build Order

1. Add `gitBranch` field to `CallRecord` and capture hook
2. Create `src/core/branch.ts` with pure aggregation functions
3. Create `src/pr/gh.ts` with GitHub CLI wrapper
4. Add `carbon_pr` tool to server plugin
5. Add `/carbon-pr` command to TUI
6. Write tests for branch aggregation
7. Update README

## Future Enhancements

- Subagent branch attribution (worktree detection)
- Auto-post on PR create with user consent
- Repository summary (merged PRs per month/author)
- Base branch comparison
