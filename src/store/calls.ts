import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import type { CallRecord } from "../core/impact.ts"

export function defaultStorePath(): string {
  const base = process.env.ALDER_DIR ?? join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "alder")
  return join(base, "calls.jsonl")
}

export function readCalls(path = defaultStorePath()): CallRecord[] {
  if (!existsSync(path)) return []
  const seen = new Map<string, CallRecord>()
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue
    try {
      const call = JSON.parse(line) as CallRecord
      seen.set(call.requestId, call)
    } catch {}
  }
  return [...seen.values()]
}

export function appendCall(call: CallRecord, path = defaultStorePath()): void {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, JSON.stringify(call) + "\n")
}

let cache: { path: string; mtimeMs: number; size: number; calls: CallRecord[] } | undefined

/** readCalls with a cache keyed on file mtime and size, for polling from the TUI. */
export function readCallsCached(path = defaultStorePath()): CallRecord[] {
  if (!existsSync(path)) return []
  const { mtimeMs, size } = statSync(path)
  if (cache && cache.path === path && cache.mtimeMs === mtimeMs && cache.size === size) return cache.calls
  const calls = readCalls(path)
  cache = { path, mtimeMs, size, calls }
  return calls
}
