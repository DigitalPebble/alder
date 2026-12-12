# ALDER

**A**ccounting for **L**LM **D**erived **E**nergy and **R**eports. An OpenCode plugin that records the energy and CO2e that [GreenPT](https://greenpt.ai) reports for each model call, and shows them in the terminal UI.

The figures are the ones GreenPT returns in the `impact` field of every response. Nothing is estimated from token counts. Calls to providers that return no `impact` field are still recorded (provider, model, tokens) but flagged `source: "missing"`: they add no CO2e or energy, and reports say how many calls are not covered ("without impact data" in `/carbon` reports, "unmetered" in the sidebar and pill, "n/a" in the PR comment).

Tested with OpenCode 2.5.1 (the V2 plugin API) and the `gemma4` model on GreenPT.

## What you get

- **Capture.** Every model response is stored: energy (Wh), emissions (g CO2e), tokens, model, session, project, git branch and call kind (`primary`, `title`, ...). Responses without a GreenPT `impact` object are stored with tokens only and flagged `source: "missing"`.
- **Sidebar.** A "GreenPT footprint" block in the session sidebar with session, today, month and all-time totals. The session total includes sub-agent sessions.
- **Desktop pill** (experimental). In OpenCode Desktop, a pill above the composer shows the session footprint. Click it for today, month and all-time totals. It updates after each model call. The desktop prompt also has `/carbon`, `/carbon-pr` and the palette entries "GreenPT carbon report" and "GreenPT carbon: post PR footprint", which open their output in a dialog.
- **`/carbon`** in the TUI prompt. Opens a dialog with the current session's footprint. `/carbon day`, `/carbon week`, `/carbon month` and `/carbon year` show totals per period instead. It does not call the model.
- **Command palette** entry "GreenPT carbon report", with a period picker.
- **`carbon_report` tool** that the model can call, for example when you ask "what is this session's footprint?". Optional argument `period`: `day`, `week`, `month` or `year`.
- **`/carbon-pr`** in the TUI prompt. Posts the carbon footprint of the current git branch as a sticky comment on the associated GitHub PR. Requires the `gh` CLI. Use `/carbon-pr --dry-run` to preview.
- **`carbon_pr` tool** that the model can call to post or preview the PR footprint.

## Install

Requirements: OpenCode 2.x, Bun 1.x (install and build), Node 22 (tests only), a GreenPT API key.

1. Install Bun (if you don't have it yet):

   ```sh
   brew install bun
   ```

2. Get the code and install its dependencies:

   ```sh
   git clone <this repository> ~/tools/alder
   cd ~/tools/alder
   bun install
   bun run build   # only needed for the desktop app
   ```

3. Add the plugin to your global config, `~/.config/opencode/opencode.json`. Use the absolute path of the directory (not a single file). One entry loads the server, TUI and desktop parts (the desktop app only reads the global config):

    ```jsonc
    {
      "plugins": ["/home/you/tools/alder"]
    }
    ```

4. Run `/connect` in OpenCode to add GreenPT as an OpenAI-compatible provider (base URL `https://api.greenpt.ai/v1`) with your API key, then pick a GreenPT model with `/models`.

5. Remove any older GreenPT plugin, such as `~/.config/opencode/plugins/greenpt-impact/`. Two plugins reading the same responses will confuse the totals.

6. Restart OpenCode (`opencode service restart` if you use the background service). Send a message with a GreenPT model. The sidebar block appears in the session view, after the first reply.

To enable it for one project only, put the same `plugins` entry in that project's `opencode.json`. The data file is shared either way.

## Where the data lives

One line of JSON per call in `~/.local/share/alder/calls.jsonl` (or `$XDG_DATA_HOME/alder/`). Set `ALDER_DIR` to use another directory. The file is shared by all projects, and each record carries its project path. Duplicate request IDs are counted once. The file holds token counts and impact figures only: no prompts, no responses, no keys.

Quick look from the shell:

```sh
jq -s 'map(.co2g) | add' ~/.local/share/alder/calls.jsonl   # total grams CO2e
```

## Units

GreenPT reports energy in watt-milliseconds and emissions in micrograms CO2e. They are converted to Wh and grams in `src/core/impact.ts` (`normalizeImpact`), using the `unit` field of each response. A response with an unknown unit is skipped rather than guessed.

## Limits

- Only GreenPT figures are captured. Calls to other providers are counted and shown as unmetered, with no CO2e. Totals therefore understate the footprint of a mixed session.
- Title generation is a separate model call and is counted in the totals (`kind: "title"` in the data file).
- The TUI reads the data file directly, so the TUI and the OpenCode server must share a filesystem. A remote server is not supported yet.
- The sidebar is a TUI feature. The desktop app gets a composer pill instead, through the experimental GUI plugin API (`dist/gui-experimental.cjs`, rebuilt with `bun run build`). It is untested in the desktop app so far. Its session figure does not include sub-agent sessions yet.
- Per-call figures vary with inference time, so identical prompts give different numbers.
- Posting the PR footprint (`/carbon-pr`) requires the GitHub CLI (`gh`) and an open PR whose branch is the current branch. `/carbon-pr --dry-run` needs no PR. The report covers calls recorded for the current git branch in the current project only.
- `/carbon` outside a session shows the daily report instead of a session report.

## Development

```sh
npm test      # unit tests (node --test, needs Node 22)
```

Tests use real GreenPT responses saved in `test/fixtures/`. `docs/pr-summary.md` describes the PR summary design. `AGENTS.md` has design notes, verified OpenCode behaviour and a recipe for testing the TUI headlessly.

## Uninstall

1. Remove the plugin path from the `plugins` array in `~/.config/opencode/opencode.json` (or from the project's `opencode.json` if you enabled it there).
2. Restart OpenCode (`opencode service restart` if you use the background service).
3. Delete the code: `rm -rf ~/tools/alder` (or wherever you cloned it).
4. Optional: delete the recorded data with `rm -rf ~/.local/share/alder` (or `$XDG_DATA_HOME/alder`, or the directory in `ALDER_DIR`). Keep it if you may reinstall and want your history.
5. Optional: if you added GreenPT only for this plugin, remove it from your providers.
