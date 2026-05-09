import { useAppStore } from '@/lib/app-store'
import { Sidebar } from './sidebar'
import { ScrollArea } from '@/components/ui/scroll-area'

export function AppShell({ children }: { children: React.ReactNode }) {
  const { state } = useAppStore()
  const { provider } = state

  return (
    <div className="flex min-h-screen bg-background">
      <div className="fixed top-0 left-0 z-50 h-10 w-full app-region-drag bg-card/90 border-b border-border backdrop-blur-sm flex items-center justify-between px-4">
        <div className="flex items-center gap-2">
          {provider.isTestnet && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-400">TESTNET</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${provider.online ? 'bg-emerald-400' : 'bg-red-400'}`} />
          <span className={`text-xs font-medium ${provider.online ? 'text-emerald-400' : 'text-red-400'}`}>
            {provider.online ? `RPC ${provider.latencyMs}ms` : 'RPC Offline'}
          </span>
        </div>
      </div>
      <Sidebar />
      <main className="ml-14 flex-1 flex flex-col pt-10">
        <ScrollArea className="flex-1">
          <div className="p-8">{children}</div>
        </ScrollArea>
      </main>
    </div>
  )
}
