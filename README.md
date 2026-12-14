<img src="resources/brand/alder-icon.svg" width="96" alt="alder">

# ALDER

**A**ccounting for **L**LM **D**erived **E**nergy and **R**eports. An OpenCode plugin that records provider-reported energy and CO2e where available, and estimates them when the provider does not report impact.

Provider-reported impact is authoritative. For calls without impact data, ALDER estimates energy with the factors of the [SOMA API](https://app.somaai.earth/docs/ai-factors) when you have a SOMA key, and otherwise, for supported Claude models, with the methodology and factors from [claude-carbon](https://github.com/gwittebolle/claude-carbon). It then applies a configurable carbon intensity. Estimates are marked separately from reported figures. Calls with neither usable impact data nor a supported estimate are recorded as `source: "missing"` and add no CO2e or energy.

Tested with OpenCode 2.5.1 (the V2 plugin API) and the `gemma4` model on GreenPT.

## What you get

- **Capture and estimates.** Every model response is stored with energy (Wh), emissions (g CO2e), tokens, model, session, project, git branch and call kind (`primary`, `title`, ...). Provider-reported impact is tagged `source: "reported"`. Calls without it are estimated with SOMA or Claude Carbon and tagged `source: "estimated"`. Calls that neither method covers are tagged `source: "missing"`.
- **Sidebar.** An "AI footprint" block in the session sidebar with session, today, month and all-time totals. The session total includes sub-agent sessions, and shows estimated and unmetered call counts.
- **Desktop pill** (experimental). In OpenCode Desktop, a pill above the composer shows the session footprint. Click it for today, month and all-time totals. It updates after each model call. The desktop prompt also has `/carbon`, `/carbon-pr` and the palette entries "Alder carbon report" and "Alder carbon: post PR footprint", which open their output in a dialog.
- **`/carbon`** in the TUI prompt. Opens a dialog with the current session's footprint. `/carbon day`, `/carbon week`, `/carbon month` and `/carbon year` show totals per period instead. It does not call the model.
- **Command palette** entry "Alder carbon report", with a period picker.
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
      "plugins": [
        {
          "package": "/home/you/tools/alder",
          "options": {
            "carbonIntensity": {
              "gco2ePerKwh": 287,
              "location": "AWS us-east-1"
            },
            "soma": {
              "token": "sk_soma_..."
            }
          }
        }
      ]
    }
    ```

   `gco2ePerKwh` is the assumed grid carbon intensity for estimated inference. The default is 287 gCO2e/kWh, the baseline used by the methodology. Set it to the value for your assumed inference location. The value and location label are saved with each estimated call. Provider-reported emissions are not recalculated with this setting.

   `soma.token` is a SOMA API key with the `ai_factors` scope. Leave `soma` out to use Claude Carbon only. The `SOMA_TOKEN` environment variable takes precedence over the option, so the key can stay out of the config file.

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

GreenPT reports energy in watt-milliseconds and emissions in micrograms CO2e. They are converted to Wh and grams in `src/core/impact.ts` (`normalizeImpact`), using the `unit` field of each response. A response with an unknown unit is not reinterpreted as reported impact.

## Estimates

ALDER tries SOMA first, when a key is set, then Claude Carbon.

### SOMA

ALDER asks the [SOMA AI factors API](https://app.somaai.earth/docs/ai-factors) for the factors of the model, sending only the model name as OpenCode gives it (for example `claude-sonnet-4-5`). SOMA has separate factors per million tokens for uncached input, cached input and output. Cache writes are counted as input. ALDER uses:

- `facility_wh` as the energy. It is SOMA's server energy multiplied by its PUE of 1.2. The configured carbon intensity then gives the operational CO2e, as for the other method. SOMA's own carbon figures are not used.
- `kg_co2e.embodied`, the embodied emissions of the hardware, stored as `embodiedCo2g`. It is shown in reports but not added to the CO2e totals, so totals stay comparable with reported and Claude Carbon figures.

Each call stores `methodologyId: "soma"`, the SOMA `factor_version` as `methodologyVersion` (for example `soma-ai-ef-2026.12-dataset-v3.8.2`) and SOMA's model class as `modelFamily`.

SOMA returns the factors of a default class for a model it does not recognise (`class_assumed`). ALDER does not use them and falls back to Claude Carbon, as it does for non-text models and when the API cannot be reached. The factors of each model are cached for 24 hours in `soma-factors.json`, next to the data file, following the API's `Cache-Control`. On a 429 or a 5xx response ALDER waits as told by `Retry-After` and tries again, up to 5 times. After another error, such as a rejected key, it does not call SOMA again for 10 minutes. Reports that include SOMA estimates say "Carbon data powered by SOMA", as its licence requires.

### Claude Carbon

This method uses Claude Carbon's input/output factors for Haiku, Sonnet, Opus and Fable/Mythos. Cached reads use its 0.08 cache-read factor. ALDER converts those CO2 factors back to energy using the methodology's 287 gCO2e/kWh baseline, then applies the configured carbon intensity. Each estimated call stores its method, family, intensity and location label. Changing the intensity affects new calls; existing records keep their original assumptions.

Without a SOMA key, only these Claude families are estimated. Other models remain unmetered unless their provider reports impact.

## Limits

- With a SOMA key, estimates cover the models SOMA recognises by the name OpenCode sends. Without one, they cover Claude Haiku, Sonnet, Opus and Fable/Mythos family names, using factors from claude-carbon. Other models without provider-reported impact remain unmetered. These are methodology-based estimates, not measurements; their uncertainty is substantial.
- Estimated energy uses the configured static grid carbon intensity. The default 287 gCO2e/kWh is the methodology baseline; inference location and actual electricity mix may differ.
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

## Why "alder"

Alders (*Alnus*, the common alder being *Alnus glutinosa*) are a colonising species at the vanguard of reforestation.
Their roots host *Frankia* bacteria that fix nitrogen from the air, so they take hold on poor, wet or disturbed ground where other trees struggle. Their nitrogen-rich leaf litter enriches the soil, making way for the forest that follows.

