import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  CircleDollarSign,
  Wallet,
  RefreshCw,
  Zap,
} from 'lucide-react'
import { refreshAll, cancelRefresh } from '@/lib/backend-service'
import { useAppStore } from '@/lib/app-store'

function computeTotals(groups: { wallets: { balance: string }[] }[]) {
  const totalWallets = groups.reduce((sum, g) => sum + g.wallets.length, 0)
  const totalTon = groups.reduce((sum, g) => sum + g.wallets.reduce((s, w) => s + (parseFloat(w.balance) || 0), 0), 0).toFixed(4)
  return { totalWallets, totalTon }
}

function taskStatusColor(status: string) {
  if (status === 'completed') return 'bg-emerald-500/10 text-emerald-400'
  if (status === 'running') return 'bg-blue-500/10 text-blue-400'
  if (status === 'failed') return 'bg-red-500/10 text-red-400'
  if (status === 'cancelled') return 'bg-zinc-500/10 text-zinc-400'
  return 'bg-zinc-500/10 text-zinc-400'
}

export function Dashboard() {
  const { state } = useAppStore()
  const { walletGroups: groups, refresh, tasks, activeTaskCount } = state
  const recentTasks = [...tasks].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5)

  async function handleRefreshAll() {
    if (groups.length === 0) return
    await refreshAll(
      groups.map((g) => ({
        id: g.id,
        wallets: g.wallets.map((w) => ({ id: w.id, address: w.address })),
      }))
    )
  }

  async function handleCancelRefresh() {
    await cancelRefresh()
  }

  const { totalWallets, totalTon } = computeTotals(groups)

  const topStats = [
    { label: 'Total TON Balance', value: `${totalTon} TON`, icon: CircleDollarSign },
    { label: 'Running Tasks', value: String(activeTaskCount), icon: Zap },
    { label: 'Total Wallets', value: String(totalWallets), icon: Wallet },
  ]

  return (
    <div className="flex flex-col gap-4">
      {/* Header + Stats */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-foreground">Dashboard</h1>
          <p className="text-xs text-muted-foreground">Live command center</p>
        </div>
        <div className="flex items-center gap-3">
          {refresh?.isRefreshing && (
            <span className="text-[10px] tabular-nums text-muted-foreground">{refresh.done}/{refresh.total}</span>
          )}
          <button
            onClick={refresh?.isRefreshing ? handleCancelRefresh : handleRefreshAll}
            className="flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
          >
            <RefreshCw className={`h-3 w-3 ${refresh?.isRefreshing ? 'animate-spin' : ''}`} />
            {refresh?.isRefreshing ? 'Cancel' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Compact Stats */}
      <div className="grid grid-cols-3 gap-2">
        {topStats.map((stat) => (
          <div
            key={stat.label}
            className="flex items-center gap-3 rounded-lg border border-border bg-card/50 px-4 py-2.5"
          >
            <stat.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground truncate">
                {stat.label}
              </p>
              <p className="text-base font-bold text-foreground leading-tight">{stat.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Bottom Row */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between py-3 px-4 pb-0">
            <CardTitle className="text-sm">Recent Tasks</CardTitle>
            <Badge variant="outline" className="text-[10px] h-5">
              {recentTasks.length}
            </Badge>
          </CardHeader>
          <CardContent className="px-0 pb-0 pt-2">
            {recentTasks.length === 0 ? (
              <p className="px-4 py-4 text-center text-xs text-muted-foreground">No tasks yet</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/20">
                    <th className="px-4 py-1.5 text-left font-medium text-muted-foreground">Task</th>
                    <th className="px-4 py-1.5 text-left font-medium text-muted-foreground hidden sm:table-cell">Mode</th>
                    <th className="px-4 py-1.5 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-4 py-1.5 text-right font-medium text-muted-foreground">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {recentTasks.map((task) => (
                    <tr key={task.id} className="border-b border-border/40 last:border-b-0">
                      <td className="px-4 py-2 font-medium text-foreground truncate max-w-[140px]">{task.name}</td>
                      <td className="px-4 py-2 text-muted-foreground capitalize hidden sm:table-cell">{task.mode}</td>
                      <td className="px-4 py-2">
                        <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${taskStatusColor(task.status)}`}>
                          {task.status}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                        {new Date(task.createdAt).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between py-3 px-4 pb-0">
            <CardTitle className="text-sm">Wallet Overview</CardTitle>
            <Badge variant="outline" className="text-[10px] h-5">
              {groups.length} groups
            </Badge>
          </CardHeader>
          <CardContent className="px-0 pb-0 pt-2">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/20">
                  <th className="px-4 py-1.5 text-left font-medium text-muted-foreground">Group</th>
                  <th className="px-4 py-1.5 text-right font-medium text-muted-foreground">Wallets</th>
                  <th className="px-4 py-1.5 text-right font-medium text-muted-foreground">Balance</th>
                </tr>
              </thead>
              <tbody>
                {groups.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-4 py-4 text-center text-xs text-muted-foreground">
                      No wallet groups found
                    </td>
                  </tr>
                ) : (
                  groups.map((group) => {
                    const groupBalance = group.wallets.reduce((s, w) => s + (parseFloat(w.balance) || 0), 0).toFixed(4)
                    return (
                      <tr key={group.id} className="border-b border-border/40 last:border-b-0">
                        <td className="px-4 py-2 font-medium text-foreground">{group.name}</td>
                        <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                          {group.wallets.length}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-foreground">
                          {groupBalance} TON
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
