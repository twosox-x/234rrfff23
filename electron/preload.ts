import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '../src/backend/types'

const api = {
  /* Provider */
  getProviderConfig: () => ipcRenderer.invoke(IPC_CHANNELS.PROVIDER_GET_CONFIG),
  setProviderConfig: (config: unknown) => ipcRenderer.invoke(IPC_CHANNELS.PROVIDER_SET_CONFIG, config),
  testConnection: () => ipcRenderer.invoke(IPC_CHANNELS.PROVIDER_TEST),

  /* Balances */
  refreshBalances: (addresses: string[]) => ipcRenderer.invoke(IPC_CHANNELS.BALANCE_REFRESH, addresses),

  /* Wallet Refresh Queue */
  refreshSelected: (groupId: string, wallets: unknown[]) => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_SELECTED, groupId, wallets),
  refreshAll: (groups: unknown[]) => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_ALL, groups),
  cancelRefresh: () => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_CANCEL),
  setRefreshConcurrency: (n: number) => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_SET_CONCURRENCY, n),
  getRefreshStats: () => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_GET_STATS),
  onRefreshResult: (cb: (result: unknown) => void) => {
    const handler = (_: unknown, result: unknown) => cb(result)
    ipcRenderer.on(IPC_CHANNELS.REFRESH_ON_RESULT, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.REFRESH_ON_RESULT, handler)
  },
  onRefreshProgress: (cb: (progress: unknown) => void) => {
    const handler = (_: unknown, progress: unknown) => cb(progress)
    ipcRenderer.on(IPC_CHANNELS.REFRESH_ON_PROGRESS, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.REFRESH_ON_PROGRESS, handler)
  },

  /* Quote Engine */
  getQuote: (req: unknown) => ipcRenderer.invoke(IPC_CHANNELS.QUOTE_GET, req),
  estimateBatch: (req: unknown, wallets: unknown[]) => ipcRenderer.invoke(IPC_CHANNELS.QUOTE_ESTIMATE_BATCH, req, wallets),
  invalidateQuote: (req: unknown) => ipcRenderer.invoke(IPC_CHANNELS.QUOTE_INVALIDATE, req),
  clearQuotes: () => ipcRenderer.invoke(IPC_CHANNELS.QUOTE_CLEAR),
  getQuoteStats: () => ipcRenderer.invoke(IPC_CHANNELS.QUOTE_GET_STATS),

  /* Provider status broadcast */
  onProviderStatus: (cb: (status: unknown) => void) => {
    const handler = (_: unknown, status: unknown) => cb(status)
    ipcRenderer.on(IPC_CHANNELS.PROVIDER_STATUS, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PROVIDER_STATUS, handler)
  },

  /* Tasks */
  createTask: (payload: unknown) => ipcRenderer.invoke(IPC_CHANNELS.TASK_CREATE, payload),
  startTask: (taskId: string, vaultPassword?: string) => ipcRenderer.invoke(IPC_CHANNELS.TASK_START, taskId, vaultPassword),
  pauseTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.TASK_PAUSE, taskId),
  cancelTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.TASK_CANCEL, taskId),
  getAllTasks: () => ipcRenderer.invoke(IPC_CHANNELS.TASK_GET_ALL),
  getTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.TASK_GET_ONE, taskId),
  onTaskUpdate: (cb: (task: unknown) => void) => {
    const handler = (_: unknown, task: unknown) => cb(task)
    ipcRenderer.on(IPC_CHANNELS.TASK_ON_UPDATE, handler)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TASK_ON_UPDATE, handler)
  },
}

contextBridge.exposeInMainWorld('electronAPI', api)

export type ElectronAPI = typeof api
