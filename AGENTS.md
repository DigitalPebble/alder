# ALDER

ALDER (Accounting for LLM Derived Energy and Reports) is an OpenCode plugin that records provider-reported impact where available, estimates impact for supported Claude model families when providers do not report it, and turns the results into session totals, period totals and PR summaries. Estimates use a versioned methodology and configurable carbon intensity; they are marked separately from reported values.

## Status

Capture works end to end (verified live on OpenCode 2.5.1 with GreenPT `gemma4`). Built: impact parsing, aggregation, JSONL store, `http.response` capture hook, `/carbon` command, `carbon_report` tool, TUI sidebar, PR summary (`carbon_pr` tool, `/carbon-pr`), and estimates for calls without reported impact: SOMA API factors first when a key is set (`SOMA_TOKEN` or `options.soma.token`), then Claude Carbon for supported Claude families. Calls are tagged `reported`, `estimated` or `missing`; estimates store methodology and carbon-intensity provenance. SOMA's `factor_version` is stored as `methodologyVersion`.

## Verified OpenCode facts (v2.5.1, 2026-12-11)

- This is the V2 plugin API: `import { Plugin } from "@opencode/plugin"`, `export default Plugin.define({ id, setup(ctx) })`. Docs: https://opencode.ai/docs/build/plugins/ (server, cli sub-pages). The old `@opencode-ai/plugin` 1.14 in `~/.config/opencode/` is V1 and unrelated.
- **Interception seam is native**: `ctx.session.hook("http.response", (event) => ...)`. The event has `sessionID`, `kind` (`primary` | `title` | `compaction` | `generate`), `model`, and `response`. No `fetch` patching needed. The body is a one-shot stream: `response.clone().text()` in the background, never read the original.
- Title generation is a separate model call and is also recorded (`kind: "title"`). Keep `kind` so reports can split or filter it.
- Commands: `ctx.command.transform(editor => editor.add({ name, description, execute({sessionID, prompt}) }))`; output via `ctx.session.synthetic`. Tools: `ctx.tool.transform(editor => editor.add({ name, description, input (JSON schema), execute }))`.
- TUI part: separate `./tui` export using `@opencode/plugin/tui`; slots include `sidebar.content`, `sidebar.footer`, `home.footer.status`, `prompt.footer.status`, `session.panel`. `home.footer.status` and `append` placement add content without replacing the built-in footer, so the earlier single-winner worry applies only to `replace`. TUI data: `context.data.on(...)`, `context.storage.store(...)`.
- Plugin ctx also has `ctx.location` (`directory`, `project.canonical`), `ctx.storage` (durable JSON), `ctx.vcs` (branch, diff), `ctx.event.subscribe`.
- Loading: `plugins` array in `opencode.json(c)` takes a directory (single files are skipped), or drop it under `.opencode/plugins/` / `~/.config/opencode/plugins/`. Config in `~/.config/opencode/opencode.json`. TUI-only packages are listed in `cli.json`.
- The GreenPT provider in the user's setup: none configured globally (only `llmao`). To try it, add a provider with `package: "@opencode/ai/providers/openai-compatible"`, `settings.baseURL: "https://api.greenpt.ai/v1"`.
- Test run: `cd <tmp project with opencode.json> && ALDER_DIR=<tmp> opencode run --standalone "Say hi"` (no `-p` flag). Never leave the API key in a project file.
- `~/.config/opencode/plugins/greenpt-impact/` is an older, guessed-shape plugin from the first chat. It expects flat field names and will not match GreenPT's real `{total, unit}` shape. Remove it before enabling this plugin, or both will run.

## TUI part (built)

- `src/tui.tsx`, exported as `./tui` in `package.json`; loaded automatically by the one `plugins` entry (no `cli.json` needed, verified live). Needs `/** @jsxImportSource @opentui/solid */`; OpenCode supplies solid-js and OpenTUI at runtime, so nothing is installed locally and the file can't be run under Node tests.
- Appends to the `sidebar.content` slot: session, today, month and all-time figures (CO2e, energy). The session figure includes sub-agent sessions through `context.data.session.family(sessionID)`.
- Refresh: a Solid signal bumped by `session.execution.succeeded` and a 5 s timer; `readCallsCached` rereads the JSONL only when mtime or size changes.
- TUI slash command `/carbon [day|week|month|year]` (keymap command with `slash`), bare form shows the session family's report in an alert dialog. Palette command "GreenPT carbon report" opens a period picker. Both verified live; neither makes a model call.
- The server `/carbon` command was removed: `ctx.session.synthetic` triggers a model turn (an extra billed call, and carbon). Use TUI commands for display. The `carbon_report` tool stays (verified live: the model calls it and returns the report).
- The TUI `Context` has no `command` or tool runner: a TUI command cannot call a server tool. `/carbon-pr` therefore calls the shared `postBranchReport` (`src/pr/report.ts`) directly, as does the `carbon_pr` tool. Directory comes from `context.location.directory`; the project key from `context.data.project.list()` (`canonical` or `sandboxes`). Verified live: `/carbon-pr --dry-run` and `/carbon-pr` (updates the PR comment in place). Slash commands only receive arguments when `slash.arguments` is true.
- A tool's `execute` must return `{ content }` (`output` needs a declared output schema; there is no `error` field). Fail by throwing.
- `ctx.vcs.branch` is an object (`VcsBranch`), not a string: use `git rev-parse` in `ctx.location.directory`.
- `gh pr view --json` has no `owner`/`name` fields: derive owner/repo from `url`.
- In the TUI, typing `/carbon` then Enter only completes the menu entry; a second Enter runs it.
- `run "/carbon"` from the CLI is sent to the model as plain text, not dispatched as a command.
- The TUI reads the JSONL file directly, so it only works when the TUI and server share a filesystem. A remote server would need the data served through an RPC part (`./rpc`) instead.
- Pure logic is in `src/report/summary.ts` (tested). Keep rendering thin.
- Live test recipe: temp project with `opencode.json` (plugin path plus GreenPT provider), `opencode run --standalone "Say hi"`, then drive `opencode --standalone -c` through a Python `pty.fork()` at 200x50 and grep the output. Name the script anything but `pty.py`. Delete the project afterwards (it holds the key).

## GUI part (built, not yet seen in the desktop app)

- `src/gui.tsx` is the `./gui-experimental` export, built by `bun run build` (`vite.config.ts`, `gui()` preset from `@opencode/plugin/gui/vite`) into `dist/gui-experimental.cjs` (gitignored, must be rebuilt before the desktop app sees changes). Desktop reads only the global `opencode.json(c)`. Docs: https://opencode.ai/docs/build/plugins/gui
- A window has no filesystem, so data comes from the server part through RPC: `src/rpc.ts` (`Alder`, methods `summary` and `report`, event `updated`), registered in `src/index.ts` with `ctx.rpc.register`; `updated` is emitted after each recorded call.
- RPC is location-scoped: a call without `{ location: { directory } }` fails with `rpc.unavailable`. The GUI passes `session.directory`. Verified with `opencode serve` and `@opencode/client` (the server wants basic auth with the printed password).
- Display is a `ComposerPill` (session figure, rows for today, month, all time), refreshed by the `updated` event and a 10 s timer. Not yet seen in the real desktop app; no sub-agent roll-up (the GUI has no `session.family`).

## Implementation notes

- Store is JSONL (`~/.local/share/alder/calls.jsonl`, override with `ALDER_DIR`), not SQLite: no dependency, runs under Node and Bun, easy to inspect. Reads dedupe by `requestId` (last write wins). Move to SQLite only if reads get slow.
- Runtime for tests is Node 22 (`npm test`, `node --test`, native TS stripping), so imports use `.ts` extensions and no TS-only syntax like enums.
- Layout as built: `src/core/{impact,aggregate}.ts`, `src/store/calls.ts`, `src/report/text.ts`, `src/index.ts`, `test/`.

## Verified GreenPT response (2026-12-11)

API key: single file `~/.config/greenpt` (never print or commit it). Base URL `https://api.greenpt.ai/v1` (OpenAI-compatible). Fixtures are in `test/fixtures/` (model `gemma4`, prompt "Say hi", max_tokens 20).

`impact` sits at the top level of the response, next to `usage`:

```json
"impact": {
  "version": "20250922",
  "inferenceTime": {"total": 197, "unit": "ms"},
  "energy":        {"total": 76823, "unit": "Wms"},
  "emissions":     {"total": 594, "unit": "ugCO2e"}
}
```

- Units confirmed: energy in watt-milliseconds, emissions in micrograms CO2e. 76823 Wms = 0.0213 Wh; 594 ug = 0.000594 g. Read `unit` and convert from it rather than hardcoding, and keep `version` in the record.
- Non-streaming: `impact` is in the JSON body.
- Streaming with `stream_options.include_usage: true`: `impact` arrives in the last data chunk (empty `choices`, with `usage`), before `[DONE]`.
- Streaming without `include_usage`: the last chunk still carries `usage` and `impact`. So GreenPT always sends them.
- `usage` also has `inferenceTiming` (`inferenceTimeMs`, `ttftMs` when streaming) and `completion_tokens_details.reasoning_tokens`.
- Figures vary run to run for identical calls (energy 76823 to 228674 Wms), driven by inference time. Do not treat them as a function of tokens.
- `GET /v1/models` lists the models. Some ids are variants (`-honey`, `-caveman`, `-ponytail`); the user's API key sees them.

## Goals (parity with claude-carbon)

1. Per-call capture of GreenPT's `impact` object.
2. Aggregate per session: energy, CO2e, tokens, model, call count.
3. Totals over time: day, week, month, all-time, by project and by model.
4. PR summary: footprint of the current branch, posted as a sticky PR comment (`carbon-pr` equivalent).
5. TUI display: live session figure, a `/carbon` report command.
6. Later: report/card/badge outputs, GUI support.

## Design decisions

### Reported over estimated
Provider-reported impact takes precedence and is stored as received. When there is no usable provider impact, estimate only supported model families using a named methodology; tag those records `source: "estimated"` and store the methodology version, model family and carbon-intensity assumption. Calls without a supported estimate remain `source: "missing"`. Reports include estimates in totals but identify them separately from reported calls.

### Split capture from use
Keep two layers, in separate modules:

- **Capture** gets a request/response pair and writes one normalized record to the store. It knows about hooks and `fetch`, and nothing about display.
- **Use** reads the store and does aggregation, TUI display, reports and PR summaries. It knows nothing about how records were captured.

The store is the only contract between them. This lets us change the capture method (see below) without touching reporting.

### No real proxy
Capture runs inside the OpenCode server process. Preferred order, to be validated:

1. A documented hook that exposes the provider response, if one carries the `impact` object.
2. A `globalThis.fetch` wrapper installed in the plugin's `setup()`, restored on cleanup. Filter to model endpoints (`/chat/completions`, `/responses`, `/messages`). Stamp an `X-GreenPT-Request-Id` header on the way out. `response.body.tee()` so OpenCode gets an untouched branch and we read the other. Catch cancellation errors. Set `duplex: "half"` when the body is a stream.
3. A wrapper provider package, if native providers do not use the global `fetch`.

OpenCode's provider package parses a fixed response shape, so we cannot reliably inject fields into the live response. The side store is the source of truth. Decorating the live object is best effort at most.

### Streaming
Impact data may only appear in the final chunk of an SSE stream (or not at all unless `stream_options` asks for it). Check this first, since it decides whether capture works at all for streamed calls.

## Data model

Storage: SQLite, one global file at `~/.local/share/alder/carbon.db` (or the XDG data dir), shared by all projects. claude-carbon uses `~/.claude/claude-carbon/carbon.db` with the same idea. Use `bun:sqlite` (OpenCode runs on Bun), which avoids a native dependency.

Tables, modelled on claude-carbon's:

- `calls`: one row per request. `request_id`, `session_id`, `project`, `git_branch`, `model`, `ts`, `input_tokens`, `output_tokens`, `energy_wh`, `co2_g`, `source` (`reported` | `missing` | `estimated`), `raw_impact` (JSON, as received).
- `sessions`: derived or materialized per session totals, with `started_at`, `ended_at`, `project`, `git_branch`, `excluded`.
- `session_models`: per session and model totals, as in claude-carbon.

Keep `calls` as the source of truth and make `sessions` rebuildable from it. Idempotent writes: `request_id` is the primary key, so retried or replayed calls do not double count.

### Units
GreenPT energy is reportedly in watt-milliseconds and emissions in µgCO2e (unverified, see below). Store canonical units: Wh and grams. Do the conversion in exactly one function (`normalizeImpact`) so a change of unit is a one-line edit.

- Wh = W·ms / 3,600,000
- g = µg / 1,000,000

## Planned layout

```
alder/
  AGENTS.md
  package.json
  tui.json               # TUI plugin registration (project or global)
  src/
    capture/             # hook / fetch interception -> normalized record
    store/               # sqlite schema, migrations, queries
    core/                # impact normalization, estimation, aggregation and formatting (pure, unit-tested)
    server.ts            # server plugin entry: wires capture, tools, /carbon
    tui.tsx              # TUI plugin entry: sidebar/footer display
    report/              # /carbon report, period totals
    pr/                  # PR summary generation
  commands/carbon.md
  test/
```

Keep `core/` pure (no I/O) so it is easy to test.

## Features: how each maps from claude-carbon

| claude-carbon | here |
|---|---|
| status line with live CO2 | TUI sidebar footer slot (see caveat below) |
| `/carbon-report` | `/carbon` command and a `carbon_report` tool |
| `/carbon-pr` sticky PR comment | `pr/` script: sum `calls` for the branch since it diverged from base, render markdown, upsert a comment through `gh` using a hidden marker so it updates instead of duplicating |
| monthly / yearly totals | SQL over `calls` grouped by day/week/month |
| `carbon-card`, `carbon-badge` | later |
| methodology doc | document that figures are provider-reported and what GreenPT says about its method |

For the PR summary, claude-carbon's `skills/carbon-pr/SKILL.md` and `scripts/generate-pr-report.sh` (in `~/.claude/plugins/marketplaces/claude-carbon/`) are a good reference for structure and the sticky-comment behaviour. Note the user's global rule: after creating any PR, run the carbon-pr step so the footprint is posted at once. Here that means an OpenCode command that does the same.

## Reference material

- claude-carbon source: `~/.claude/plugins/marketplaces/claude-carbon/` (schema in `~/.claude/claude-carbon/carbon.db`).
- `scaccogatto/opencode-footprint`: closest OpenCode plugin. Token-based estimate, TUI sidebar, `/co2`, `co2-report.json`. Its `co2-core.ts` is a pure model worth reading for the TUI wiring. It is MIT licensed.
- `neuralwatt-flex`: OpenCode plugin reporting provider-supplied energy and carbon. Read for working hook examples.
- OpenCode docs: plugins, providers, server plugins (opencode.ai).

## Constraints and caveats

- `sidebar_footer` is a single-winner slot. Registering in it replaces OpenCode's built-in footer (path, version, hint). Decide whether to accept that or choose another surface (toast, `/carbon` only).
- TUI plugins are not auto-discovered: they need a `tui.json` entry. Whether a global `~/.config/opencode/tui.json` is honoured is unverified.
- The sidebar is drawn by the terminal UI. Do not expect it in the desktop GUI. Server-side pieces (capture, `/carbon`, tools) should work wherever the server runs.
- Project scope vs global: capture and store are global by design (one DB), and every record carries `project`, so per-project views are just a filter.
- Grid intensity: only matters for the estimate fallback. Default to a French figure (~50 gCO2/kWh) there and make it configurable.

## Unverified (check first, in this order)

1. ~~GreenPT impact shape, streaming, interception route, plugin API version~~: verified, see above. The `fetch` wrapper and V1 hook names in earlier notes are obsolete.
2. Whether `http.response` also fires for providers on WebSocket transport (it does not, per the docs; GreenPT uses HTTP).
3. ~~`/carbon`, palette report, `carbon_report`~~: verified live.
4. `carbon_report` tool sums one session only; the TUI uses the session family.
5. Whether a plugin may add a tool/command and a TUI slot from the same package, or needs two entries.
6. GUI support for any of this.
7. Whether OpenCode already exposes the raw provider response (including extra fields) on a message part or event. If yes, no interception is needed.

## Build order

1. Done: fixtures.
2. Done: `normalizeImpact`, SSE parser, aggregation, tests.
3. Done: capture via `http.response`.
4. Done (needs a live check): `/carbon` command and `carbon_report` tool.
4b. Sub-agent roll-up: done for the TUI via `session.family`; the `/carbon` command still sums one session only.
4c. Done: `/carbon`, palette report and tool verified live. README written.
5. Done: TUI sidebar.
6. PR summary command with sticky comment.
7. Done: Claude Carbon estimate fallback for supported Claude families; card/badge remain optional.
8. Done, verified against the live API on 2026-12-14 (key in `~/.config/soma/key`, never print it): SOMA estimate (issue #6). `src/core/soma.ts` (pure), `src/soma/client.ts` (fetch, 24 h cache in `soma-factors.json`, retries), `src/capture/estimate.ts` (SOMA first, Claude Carbon fallback). Uses `facility_wh` (SOMA's PUE 1.2) and the configured intensity; embodied emissions go to `embodiedCo2g`, outside `co2g`. Reports must say "Carbon data powered by SOMA" (licence). Live: dated and prefixed Claude ids (`claude-sonnet-4-5-20250929`, `anthropic/claude-sonnet-4-5`), `gpt-5`, `gemma-4-31b` are recognised; `gemma4` and unknown ids come back `class_assumed: true`.

## Conventions

- TypeScript, Bun runtime, no native dependencies.
- Pure logic in `core/`, tested with `bun test`.
- Never print or store API keys or prompts. Store only the impact object, token counts, model, ids and timestamps.
- Never let a capture failure break a user's request: wrap everything in try/catch and fail open.
- Keep comments sparse, only for non-obvious behaviour.
