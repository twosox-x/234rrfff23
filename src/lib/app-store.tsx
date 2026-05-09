/* ─────────────────────────────────────────────────────────────
   WORMR Global App Store
   - Lives ABOVE routing, persists across tab switches
   - Subscribes to backend events once, shares state everywhere
   - React pages read from context, never own operation lifecycle
   ───────────────────────────────────────────────────────────── */

import { createContext, useContext, useEffect, useReducer, useRef } from 'react'
import {
  onRefreshResult,
  onRefreshProgress,
  onTaskUpdate,
  getProviderConfig,
  testConnection,
  type RefreshResult,
  type RefreshProgress,
  type TaskPayload,
} from '@/lib/backend-service'
import type { ProviderConfig } from '@/backend/types'

/* ─── Types ─── */

export interface WalletItem {
  id: string
  name: string
  address: string
  balance: string
  publicKey: string
  encryptedMnemonic?: unknown
  format?: string
  tokenCount?: number
  status?: string
}

export interface WalletGroup {
  id: string
  name: string
  wallets: WalletItem[]
}

export interface TaskLog {
  timestamp: number
  walletId: string
  walletName: string
  message: string
  status: 'info' | 'success' | 'error' | 'warning'
}

export interface TaskResult {
  walletId: string
  walletAddress?: string
  status: string
  txHash?: string
  error?: string
}

export interface FrontendTask {
  id: string
  name: string
  mode: 'buy' | 'sell' | 'distribute'
  status: string
  createdAt: number
  startedAt?: number
  completedAt?: number
  walletCount: number
  totalAmount?: string
  tokenAddress?: string
  targetGroup?: string
  logs: TaskLog[]
  results?: TaskResult[]
  progress?: { done: number; total: number }
}

export interface RefreshState {
  jobId: string
  total: number
  done: number
  failed: number
  isRefreshing: boolean
}

export interface ProviderStatus {
  config: ProviderConfig
  online: boolean
  latencyMs: number
  lastSuccessAt?: number
  error?: string
  isTestnet?: boolean
}

interface AppState {
  walletGroups: WalletGroup[]
  tasks: FrontendTask[]
  refresh: RefreshState | null
  provider: ProviderStatus
  activeTaskCount: number
}

type Action =
  | { type: 'SET_WALLET_GROUPS'; payload: WalletGroup[] }
  | { type: 'UPDATE_WALLET_BALANCE'; address: string; balance: string }
  | { type: 'SET_REFRESH'; payload: RefreshState | null }
  | { type: 'SET_TASKS'; payload: FrontendTask[] }
  | { type: 'UPDATE_TASK'; payload: FrontendTask }
  | { type: 'ADD_TASK_LOG'; taskId: string; log: TaskLog }
  | { type: 'SET_PROVIDER'; payload: ProviderStatus }
  | { type: 'SET_ACTIVE_TASK_COUNT'; payload: number }

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'SET_WALLET_GROUPS':
      return { ...state, walletGroups: action.payload }

    case 'UPDATE_WALLET_BALANCE': {
      const updated = state.walletGroups.map((g) => ({
        ...g,
        wallets: g.wallets.map((w) =>
          w.address === action.address ? { ...w, balance: action.balance } : w
        ),
      }))
      return { ...state, walletGroups: updated }
    }

    case 'SET_REFRESH':
      return { ...state, refresh: action.payload }

    case 'SET_TASKS':
      return {
        ...state,
        tasks: action.payload,
        activeTaskCount: action.payload.filter((t) => t.status === 'running').length,
      }

    case 'UPDATE_TASK': {
      const existing = state.tasks.find((t) => t.id === action.payload.id)
      const merged: FrontendTask = existing
        ? { ...existing, ...action.payload, logs: [...existing.logs, ...action.payload.logs] }
        : action.payload
      const nextTasks = state.tasks
        .map((t) => (t.id === merged.id ? merged : t))
        .sort((a, b) => b.createdAt - a.createdAt)
      return {
        ...state,
        tasks: nextTasks,
        activeTaskCount: nextTasks.filter((t) => t.status === 'running').length,
      }
    }

    case 'ADD_TASK_LOG': {
      const nextTasks = state.tasks.map((t) =>
        t.id === action.taskId ? { ...t, logs: [...t.logs, action.log] } : t
      )
      return { ...state, tasks: nextTasks }
    }

    case 'SET_PROVIDER':
      return { ...state, provider: action.payload }

    case 'SET_ACTIVE_TASK_COUNT':
      return { ...state, activeTaskCount: action.payload }

    default:
      return state
  }
}

function loadWalletGroups(): WalletGroup[] {
  try {
    const raw = localStorage.getItem('wormr:wallets')
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return []
}

function loadTasks(): FrontendTask[] {
  try {
    const raw = localStorage.getItem('wormr:taskHistory')
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return []
}

const defaultProviderConfig: ProviderConfig = { provider: 'tonapi', apiKey: '', testnet: false }

const initialState: AppState = {
  walletGroups: loadWalletGroups(),
  tasks: loadTasks(),
  refresh: null,
  provider: { config: defaultProviderConfig, online: false, latencyMs: 0 },
  activeTaskCount: 0,
}

/* ─── Context ─── */

interface AppStoreContextValue {
  state: AppState
  dispatch: React.Dispatch<Action>
}

const AppStoreContext = createContext<AppStoreContextValue | null>(null)

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState)

  /* Sync wallet groups from localStorage periodically */
  useEffect(() => {
    const handler = () => dispatch({ type: 'SET_WALLET_GROUPS', payload: loadWalletGroups() })
    window.addEventListener('storage', handler)
    const id = setInterval(handler, 5000)
    return () => {
      window.removeEventListener('storage', handler)
      clearInterval(id)
    }
  }, [])

  /* Persist wallet group balance updates to localStorage */
  useEffect(() => {
    try {
      localStorage.setItem('wormr:wallets', JSON.stringify(state.walletGroups))
    } catch { /* ignore */ }
  }, [state.walletGroups])

  /* Load initial provider config and test connection */
  useEffect(() => {
    getProviderConfig().then((cfg) => {
      dispatch({ type: 'SET_PROVIDER', payload: { config: cfg, online: false, latencyMs: 0 } })
      if (cfg.apiKey) {
        testConnection().then((result) => {
          dispatch({
            type: 'SET_PROVIDER',
            payload: { config: cfg, online: result.success, latencyMs: result.latencyMs, error: result.error, isTestnet: cfg.testnet },
          })
          // Auto-load wallet balances if RPC is online
          if (result.success) {
            const groups = loadWalletGroups()
            if (groups.length > 0) {
              const { refreshAll } = require('@/lib/backend-service')
              refreshAll(
                groups.map((g) => ({
                  id: g.id,
                  wallets: g.wallets.map((w) => ({ id: w.id, address: w.address })),
                }))
              ).catch(() => {
                /* silently fail, user can manually refresh */
              })
            }
          }
        }).catch(() => {
          dispatch({ type: 'SET_PROVIDER', payload: { config: cfg, online: false, latencyMs: 0, error: 'Connection test failed', isTestnet: cfg.testnet } })
        })
      }
    })
  }, [])

  /* Periodic health check every 10 seconds */
  useEffect(() => {
    const interval = setInterval(() => {
      if (state.provider.config.apiKey) {
        testConnection().then((result) => {
          dispatch({
            type: 'SET_PROVIDER',
            payload: { config: state.provider.config, online: result.success, latencyMs: result.latencyMs, error: result.error, isTestnet: state.provider.config.testnet },
          })
        }).catch(() => {
          dispatch({ type: 'SET_PROVIDER', payload: { config: state.provider.config, online: false, latencyMs: 0, error: 'Health check failed', isTestnet: state.provider.config.testnet } })
        })
      }
    }, 10000)
    return () => clearInterval(interval)
  }, [state.provider.config.apiKey, state.provider.config.testnet])

  /* Auto-refresh balances every 30 seconds when RPC is online */
  useEffect(() => {
    if (!state.provider.online || state.walletGroups.length === 0 || state.refresh?.isRefreshing) return

    const interval = setInterval(async () => {
      if (state.provider.online && !state.refresh?.isRefreshing) {
        try {
          const { refreshAll } = await import('@/lib/backend-service')
          await refreshAll(
            state.walletGroups.map((g) => ({
              id: g.id,
              wallets: g.wallets.map((w) => ({ id: w.id, address: w.address })),
            }))
          )
        } catch {
          /* silently fail, health check will catch it */
        }
      }
    }, 30000)
    return () => clearInterval(interval)
  }, [state.provider.online, state.walletGroups, state.refresh?.isRefreshing])

  /* Subscribe to wallet refresh results — NEVER unsubscribe */
  useEffect(() => {
    const unsubResult = onRefreshResult((result: RefreshResult) => {
      dispatch({
        type: 'UPDATE_WALLET_BALANCE',
        address: result.address,
        balance: (Number(result.balance) / 1e9).toFixed(4),
      })
    })
    const unsubProgress = onRefreshProgress((p: RefreshProgress) => {
      dispatch({
        type: 'SET_REFRESH',
        payload: {
          jobId: p.jobId,
          total: p.total,
          done: p.done,
          failed: p.failed,
          isRefreshing: p.done < p.total,
        },
      })
    })
    return () => {
      unsubResult()
      unsubProgress()
    }
  }, [])

  /* Subscribe to task updates — NEVER unsubscribe */
  const logBuffer = useRef<Map<string, TaskLog[]>>(new Map())

  useEffect(() => {
    const unsub = onTaskUpdate((raw: unknown) => {
      const t = raw as {
        id: string
        payload: TaskPayload
        status: string
        createdAt: number
        startedAt?: number
        completedAt?: number
        progress: { done: number; total: number }
        errors: string[]
        results: { walletId: string; walletAddress?: string; status: string; error?: string; txHash?: string }[]
      }

      const task: FrontendTask = {
        id: t.id,
        name: t.payload.name,
        mode: t.payload.type,
        status: t.status,
        createdAt: t.createdAt,
        startedAt: t.startedAt,
        completedAt: t.completedAt,
        walletCount: t.payload.wallets.length,
        tokenAddress: t.payload.tokenAddress,
        logs: [],
        results: t.results?.map((r) => ({
          walletId: r.walletId,
          walletAddress: r.walletAddress,
          status: r.status,
          txHash: r.txHash,
          error: r.error,
        })),
        progress: t.progress,
      }

      if (t.results) {
        for (const r of t.results) {
          if (r.status === 'success' || r.status === 'failed') {
            const hashSuffix = r.txHash ? `  hash: ${r.txHash.slice(0, 16)}...` : ''
            const log: TaskLog = {
              timestamp: Date.now(),
              walletId: r.walletId,
              walletName: r.walletId,
              message: r.status === 'success'
                ? `Broadcasted${hashSuffix}`
                : r.error || 'Execution failed',
              status: r.status === 'success' ? 'success' : 'error',
            }
            const buf = logBuffer.current.get(t.id) ?? []
            buf.push(log)
            logBuffer.current.set(t.id, buf)
          }
        }
      }

      const logs = logBuffer.current.get(t.id) ?? []
      task.logs = logs
      dispatch({ type: 'UPDATE_TASK', payload: task })
    })
    return unsub
  }, [])

  return (
    <AppStoreContext.Provider value={{ state, dispatch }}>
      {children}
    </AppStoreContext.Provider>
  )
}

export function useAppStore() {
  const ctx = useContext(AppStoreContext)
  if (!ctx) throw new Error('useAppStore must be used within AppStoreProvider')
  return ctx
}
