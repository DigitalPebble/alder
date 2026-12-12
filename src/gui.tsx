import { Command, ComposerPill, Plugin, createKeyed } from "@opencode/plugin/gui"
import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { Alder } from "./rpc.ts"

type Summary = { session: string; today: string; month: string; allTime: string; calls: number }

const REFRESH_MS = 10000

export default Plugin.define({
  setup(ctx) {
    const [summaries, setSummaries] = createStore<Record<string, Summary>>({})
    const [tick, setTick] = createSignal(0)

    const refresh = () => void setTick((n) => n + 1)
    const timer = setInterval(refresh, REFRESH_MS)
    const unsubscribe = ctx.client.rpc(Alder).events.on("updated", refresh)

    createKeyed(
      () => {
        const session = ctx.sessions.current()
        return session ? [session.id, session.directory, tick()].join("\n") : undefined
      },
      (key) => {
        const [id, directory] = key.split("\n")
        void ctx.client
          .rpc(Alder)
          .summary({ sessionIDs: [id] }, { location: { directory } })
          .then((summary) => setSummaries(id, summary as Summary))
          .catch(() => {})
      },
    )

    const PERIODS = ["day", "week", "month", "year"]

    const show = (title: string, text: string) =>
      ctx.dialogs.open(() => (
        <ctx.ui.Dialog title={title} size="large">
          <pre style={{ "white-space": "pre-wrap", "font-size": "12px" }}>{text}</pre>
        </ctx.ui.Dialog>
      ))

    const call = async (title: string, run: () => Promise<unknown>) => {
      try {
        show(title, (await run() as { text: string }).text)
      } catch (e: any) {
        show(title, String(e?.message ?? e))
      }
    }

    const location = () => {
      const directory = ctx.sessions.current()?.directory
      return directory ? { directory } : undefined
    }

    ctx.add(
      Command,
      (): Command => ({
        id: "carbon",
        title: "GreenPT carbon: this session",
        group: "Carbon",
        slash: { name: "carbon", arguments: true },
        run: (input) => {
          const arg = (input ?? "").trim()
          const id = ctx.sessions.current()?.id
          return call("GreenPT carbon", () =>
            ctx.client.rpc(Alder).report(
              PERIODS.includes(arg) ? { period: arg as any } : id ? { sessionIDs: [id] } : { period: "day" },
              { location: location() },
            ),
          )
        },
      }),
    )

    ctx.add(
      Command,
      (): Command => ({
        id: "report",
        title: "GreenPT carbon report",
        group: "Carbon",
        run: async () => {
          const period = await ctx.dialogs.select({
            title: "GreenPT carbon report",
            options: [
              { title: "Per day", value: "day" },
              { title: "Per week", value: "week" },
              { title: "Per month", value: "month" },
              { title: "Per year", value: "year" },
            ],
          })
          if (!period) return
          return call("GreenPT carbon report", () =>
            ctx.client.rpc(Alder).report({ period: period as any }, { location: location() }),
          )
        },
      }),
    )

    ctx.add(
      Command,
      (): Command => ({
        id: "carbon-pr",
        title: "GreenPT carbon: post PR footprint",
        group: "Carbon",
        slash: { name: "carbon-pr", arguments: true },
        run: (input) => {
          const dryRun = ["--dry-run", "-n"].includes((input ?? "").trim())
          const directory = ctx.sessions.current()?.directory
          return call("Alder PR footprint", () =>
            ctx.client.rpc(Alder).carbonPr({ dryRun, ...(directory ? { directory } : {}) }, { location: location() }),
          )
        },
      }),
    )

    ctx.add(ComposerPill, {
      id: "footprint",
      show: (input) => {
        const summary = summaries[input.session.id]
        if (!summary || summary.calls === 0) return undefined
        return {
          icon: "status",
          label: summary.session,
          title: "GreenPT footprint",
          rows: [
            { id: "today", label: "Today", detail: summary.today },
            { id: "month", label: "Month", detail: summary.month },
            { id: "all", label: "All time", detail: summary.allTime },
          ],
        }
      },
    })

    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  },
})
