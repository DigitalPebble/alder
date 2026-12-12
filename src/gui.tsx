import { ComposerPill, Plugin, createKeyed } from "@opencode/plugin/gui"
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
