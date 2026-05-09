import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'path'
import { BackendOrchestrator, IPC_CHANNELS } from '../src/backend/index'

let mainWindow: BrowserWindow | null = null
let backend!: BackendOrchestrator

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173')
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

/* ── IPC Handlers ── */

function broadcast(channel: string, payload: unknown) {
  BrowserWindow.getAllWindows().forEach((win) => {
    win.webContents.send(channel, payload)
  })
}

function setupIpc() {
  /* Provider config */
  ipcMain.handle(IPC_CHANNELS.PROVIDER_GET_CONFIG, () => backend.getProviderConfig())
  ipcMain.handle(IPC_CHANNELS.PROVIDER_SET_CONFIG, (_, config: unknown) => {
    backend.setProviderConfig(config as Parameters<BackendOrchestrator['setProviderConfig']>[0])
    // Broadcast provider status change to all renderers
    backend.testConnection().then((result) => {
      broadcast(IPC_CHANNELS.PROVIDER_STATUS, { ...result, config })
    }).catch(() => {
      broadcast(IPC_CHANNELS.PROVIDER_STATUS, { success: false, latencyMs: 0, error: 'Failed to broadcast status', config })
    })
  })
  ipcMain.handle(IPC_CHANNELS.PROVIDER_TEST, () => backend.testConnection())

  /* Balances */
  ipcMain.handle(IPC_CHANNELS.BALANCE_REFRESH, async (_, addresses: string[]) => {
    const map = await backend.getBalances(addresses)
    return Object.fromEntries(map)
  })

  /* Tasks */
  ipcMain.handle(IPC_CHANNELS.TASK_CREATE, (_, payload) => {
    const task = backend.createTask(payload)
    return task
  })
  ipcMain.handle(IPC_CHANNELS.TASK_START, async (_, taskId: string, vaultPassword?: string) => {
    return backend.startTask(taskId, vaultPassword)
  })
  ipcMain.handle(IPC_CHANNELS.TASK_PAUSE, (_, taskId: string) => {
    return backend.pauseTask(taskId)
  })
  ipcMain.handle(IPC_CHANNELS.TASK_CANCEL, (_, taskId: string) => {
    return backend.cancelTask(taskId)
  })
  ipcMain.handle(IPC_CHANNELS.TASK_GET_ALL, () => {
    return backend.getAllTasks()
  })
  ipcMain.handle(IPC_CHANNELS.TASK_GET_ONE, (_, taskId: string) => {
    return backend.getTask(taskId)
  })

  /* Task updates → renderer */
  backend.onTaskUpdate((task: unknown) => {
    broadcast(IPC_CHANNELS.TASK_ON_UPDATE, task)
  })

  /* Wallet refresh queue */
  ipcMain.handle(IPC_CHANNELS.REFRESH_SELECTED, (_, groupId: string, wallets: { id: string; address: string }[]) => {
    return backend.refreshSelected(groupId, wallets)
  })
  ipcMain.handle(IPC_CHANNELS.REFRESH_ALL, (_, groups: { id: string; wallets: { id: string; address: string }[] }[]) => {
    return backend.refreshAll(groups)
  })
  ipcMain.handle(IPC_CHANNELS.REFRESH_CANCEL, () => backend.cancelRefresh())
  ipcMain.handle(IPC_CHANNELS.REFRESH_SET_CONCURRENCY, (_, n: number) => backend.setRefreshConcurrency(n as 5 | 10 | 25))
  ipcMain.handle(IPC_CHANNELS.REFRESH_GET_STATS, () => backend.getRefreshQueueStats())

  /* Refresh result / progress → renderer */
  backend.onRefreshResult((result: unknown) => {
    broadcast(IPC_CHANNELS.REFRESH_ON_RESULT, result)
  })
  backend.onRefreshProgress((progress: unknown) => {
    broadcast(IPC_CHANNELS.REFRESH_ON_PROGRESS, progress)
  })

  /* Quote Engine */
  ipcMain.handle(IPC_CHANNELS.QUOTE_GET, (_, req) => backend.getQuote(req))
  ipcMain.handle(IPC_CHANNELS.QUOTE_ESTIMATE_BATCH, (_, req, wallets) => backend.estimateBatch(req, wallets))
  ipcMain.handle(IPC_CHANNELS.QUOTE_INVALIDATE, (_, req) => backend.invalidateQuote(req))
  ipcMain.handle(IPC_CHANNELS.QUOTE_CLEAR, () => backend.clearQuotes())
  ipcMain.handle(IPC_CHANNELS.QUOTE_GET_STATS, () => backend.getQuoteCacheStats())
}

app.whenReady().then(() => {
  const dataDir = path.join(app.getPath('userData'), 'wormr')
  backend = BackendOrchestrator.getInstance(dataDir)
  createWindow()
  setupIpc()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})
