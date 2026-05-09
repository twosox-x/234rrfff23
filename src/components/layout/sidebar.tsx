import { NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'
import {
  LayoutDashboard,
  Wallet,
  ClipboardCheck,
  Settings,
} from 'lucide-react'

const navItems = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/wallets', label: 'Wallets', icon: Wallet },
  { to: '/tasks', label: 'Tasks', icon: ClipboardCheck },
  { to: '/settings', label: 'Settings', icon: Settings },
]

export function Sidebar() {
  return (
    <aside className="fixed left-0 top-0 z-40 flex h-screen w-14 flex-col border-r border-border bg-card pt-10">
      <div className="flex h-12 items-center justify-center">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <span className="text-xs font-bold">W</span>
        </div>
      </div>
      <nav className="flex-1 space-y-2 px-2 py-3">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            title={item.label}
            className={({ isActive }) =>
              cn(
                'flex h-9 w-9 items-center justify-center rounded-md transition-all',
                isActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )
            }
          >
            <item.icon className="h-4 w-4" />
          </NavLink>
        ))}
      </nav>
      <div className="flex h-12 items-center justify-center border-t border-border">
        <div className="h-2 w-2 rounded-full bg-emerald-500" title="System Online" />
      </div>
    </aside>
  )
}
