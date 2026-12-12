/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { periodReport, sessionReport } from "./report/text.ts"
import { sidebarSummary } from "./report/summary.ts"
import { readCallsCached } from "./store/calls.ts"

const REFRESH_MS = 5000

export default Plugin.define({
  id: "alder.tui",
  setup(context: any) {
    const [tick, setTick] = createSignal(0)
    const refresh = () => setTick((n) => n + 1)
    const timer = setInterval(refresh, REFRESH_MS)
    const stop = context.data.on("session.execution.succeeded", refresh)

    const Sidebar = (props: { sessionID: string }) => {
      const summary = () => {
        tick()
        const family = context.data.session.family(props.sessionID) ?? [props.sessionID]
        return sidebarSummary(readCallsCached(), family)
      }
      return (
        <box flexDirection="column">
          <text fg={context.theme.text.base}>GreenPT footprint</text>
          <text fg={context.theme.text.base}>{`  Session  ${summary().session}`}</text>
          <text fg={context.theme.text.base}>{`  Today    ${summary().today}`}</text>
          <text fg={context.theme.text.base}>{`  Month    ${summary().month}`}</text>
          <text fg={context.theme.text.base}>{`  All time ${summary().allTime}`}</text>
        </box>
      )
    }

    const unslot = context.ui.slot({
      append: "sidebar.content",
      render: ({ sessionID }: { sessionID: string }) => <Sidebar sessionID={sessionID} />,
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "alder.co2",
          title: "GreenPT carbon: this session",
          group: "Carbon",
          palette: true,
          slash: { name: "co2", arguments: true },
          run: async (input?: string) => {
            const arg = (input ?? "").trim()
            const calls = readCallsCached()
            let message: string
            if (["day", "week", "month", "year"].includes(arg)) message = periodReport(calls, arg as any)
            else {
              const route = context.ui.router.current()
              const id = route?.type === "session" ? route.sessionID : undefined
              const family = id ? (context.data.session.family(id) ?? [id]) : []
              message = id ? sessionReport(calls, family) : periodReport(calls, "day")
            }
            await context.ui.dialog.alert({ title: "GreenPT carbon", message })
          },
        },
        {
          id: "alder.report",
          title: "GreenPT carbon report",
          group: "Carbon",
          palette: true,
          run: async () => {
            const period = await context.ui.dialog.select({
              title: "GreenPT carbon report",
              options: [
                { title: "Per day", value: "day" },
                { title: "Per week", value: "week" },
                { title: "Per month", value: "month" },
                { title: "Per year", value: "year" },
              ],
            })
            if (!period) return
            await context.ui.dialog.alert({ title: "GreenPT carbon report", message: periodReport(readCallsCached(), period) })
          },
        },
      ],
    }))

    return () => {
      clearInterval(timer)
      stop()
      unslot()
    }
  },
})
