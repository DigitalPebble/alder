# ALDER

**A**ccounting for **L**LM **D**erived **E**nergy and **R**eports. An OpenCode plugin that records the energy and CO2e that [GreenPT](https://greenpt.ai) reports for each model call, and shows them in the terminal UI.

The figures are the ones GreenPT returns in the `impact` field of every response. Nothing is estimated from token counts. Calls to providers that return no `impact` field are still recorded (provider, model, tokens) but flagged `source: "missing"`: they add no CO2e or energy, and reports show them as "n/a" and say how many calls are not covered.

Tested with OpenCode 2.5.1 (the V2 plugin API) and the `gemma4` model on GreenPT.

## What you get

- **Capture.** Every model response that carries a GreenPT `impact` object is stored: energy (Wh), emissions (g CO2e), tokens, model, session, project, git branch and call kind (`primary`, `title`, ...).
- **Sidebar.** A "GreenPT footprint" block in the session sidebar with session, today, month and all-time totals. The session total includes sub-agent sessions.
- **Desktop pill** (experimental). In OpenCode Desktop, a pill above the composer shows the session footprint. Click it for today, month and all-time totals. It updates after each model call. The desktop prompt also has `/co2`, `/carbon-pr` and the palette entries "GreenPT carbon report" and "GreenPT carbon: post PR footprint", which open their output in a dialog.
- **`/co2`** in the TUI prompt. Opens a dialog with the current session's footprint. `/co2 day`, `/co2 week`, `/co2 month` and `/co2 year` show totals per period instead. It does not call the model.
- **Command palette** entry "GreenPT carbon report", with a period picker.
- **`co2_report` tool** that the model can call, for example when you ask "what is this session's footprint?". Optional argument `period`: `day`, `week`, `month` or `year`.
- **`/carbon-pr`** in the TUI prompt. Posts the carbon footprint of the current git branch as a sticky comment on the associated GitHub PR. Requires the `gh` CLI. Use `/carbon-pr --dry-run` to preview.
- **`carbon_pr` tool** that the model can call to post or preview the PR footprint.

## Install

Requirements: OpenCode 2.x, Bun 1.x, a GreenPT API key.

1. Install Bun (if you don't have it yet):

   ```sh
   brew install oven-sh/bun/bun
   ```

2. Get the code and install its dependencies:

   ```sh
   git clone <this repository> ~/tools/alder
   cd ~/tools/alder
   bun install
   bun run build   # only needed for the desktop app
   ```

2. Add the plugin to your global config, `~/.config/opencode/opencode.json`. Use the absolute path of the directory (not a single file). One entry loads the server, TUI and desktop parts (the desktop app only reads the global config):

    ```jsonc
    {
      "plugins": ["/home/you/tools/alder"]
    }
    ```

3. Connect to GreenPT to provide your API key safely. Use the `/connect` command in the OpenCode TUI:

   1. Run `/connect`.
   2. Select "Custom" or follow the prompt to add an OpenAI-compatible provider.
   3. Enter the GreenPT details:
      - Name: `GreenPT`
      - Package: `@opencode/ai/providers/openai-compatible`
      - Base URL: `https://api.greenpt.ai/v1`
      - API Key: `<your key>`
   4. Once connected, run `/models` and select a GreenPT model (e.g., `greenpt/gemma4`).

This method ensures your API key is stored in OpenCode's secure credential store rather than in a plaintext configuration file. Pick the models you want from `GET https://api.greenpt.ai/v1/models`.

4. Remove any older GreenPT plugin, such as `~/.config/opencode/plugins/greenpt-impact/`. Two plugins reading the same responses will confuse the totals.

5. Restart OpenCode (`opencode service restart` if you use the background service). Send a message with a GreenPT model. The sidebar block appears in the session view, after the first reply.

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

- Only GreenPT figures are captured. Calls to other providers are counted and shown as unmetered (`n/a`), with no CO2e. Totals therefore understate the footprint of a mixed session.
- Title generation is a separate model call and is counted in the totals (`kind: "title"` in the data file).
- The TUI reads the data file directly, so the TUI and the OpenCode server must share a filesystem. A remote server is not supported yet.
- The sidebar is a TUI feature. The desktop app gets a composer pill instead, through the experimental GUI plugin API (`dist/gui-experimental.cjs`, rebuilt with `bun run build`). It is untested in the desktop app so far. Its session figure does not include sub-agent sessions yet.
- Per-call figures vary with inference time, so identical prompts give different numbers.
- PR footprint (`/carbon-pr`) requires the GitHub CLI (`gh`) and an open PR for the current branch.

## Development

```sh
bun test      # unit tests
```

Tests use real GreenPT responses saved in `test/fixtures/`. `AGENTS.md` has design notes, verified OpenCode behaviour and a recipe for testing the TUI headlessly.
