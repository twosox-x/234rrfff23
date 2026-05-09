import { Routes, Route } from 'react-router-dom'
import { ToastProvider } from '@/lib/toast'
import { ToastContainer } from '@/components/toast-container'
import { AppShell } from '@/components/layout/app-shell'
import { Dashboard } from '@/pages/dashboard'
import { Wallets } from '@/pages/wallets'
import { Tasks } from '@/pages/tasks'
import { Settings } from '@/pages/settings'

export default function App() {
  return (
    <ToastProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/wallets" element={<Wallets />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </AppShell>
      <ToastContainer />
    </ToastProvider>
  )
}
