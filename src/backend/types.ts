/* ─────────────────────────────────────────────────────────────
   WORMR Backend Types — shared between main process modules
   ───────────────────────────────────────────────────────────── */

export type TaskType = 'buy' | 'sell' | 'distribute'
export type TaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'cancelled' | 'failed' | 'draft' | 'dry_run'
export type JobStatus = 'queued' | 'running' | 'success' | 'failed' | 'timeout'

export interface EncryptedMnemonic {
  ciphertext: string
  iv: string
  salt: string
}

export interface WalletRef {
  id: string
  name: string
  address: string
  publicKey: string
  encryptedMnemonic?: EncryptedMnemonic
}

export interface TaskPayload {
  id: string
  name: string
  type: TaskType
  tokenAddress: string
  dex: string
  wallets: WalletRef[]
  slippage: number
  amountMode: 'fixed' | 'random' | 'splitTotal'
  fixedAmount?: string
  randomMin?: string
  randomMax?: string
  totalAmount?: string
  keepMinimumTon?: string
  timing: 'immediate' | 'staggered' | 'randomDelay'
  staggerDelayMin?: number
  staggerDelayMax?: number
  /* Distribute-specific: send from source to destinations */
  sourceWallet?: WalletRef
  /* Collect-specific: send from sources to destination */
  destinationWallet?: WalletRef
  /* Per-wallet planned amounts for dry-run / execution */
  walletAmounts?: { walletId: string; amountIn: string; delayMs: number }[]
}

export interface Task {
  id: string
  payload: TaskPayload
  status: TaskStatus
  createdAt: number
  startedAt?: number
  completedAt?: number
  progress: { done: number; total: number }
  errors: string[]
  results: JobResult[]
}

export interface Job {
  id: string
  taskId: string
  wallet: WalletRef
  status: JobStatus
  payload: unknown
  attempt: number
  maxAttempts: number
  createdAt: number
  startedAt?: number
  completedAt?: number
  error?: string
  txHash?: string
}

export interface JobResult {
  jobId: string
  walletId: string
  walletAddress?: string
  status: JobStatus
  txHash?: string
  error?: string
}

export interface CacheEntry<T> {
  value: T
  timestamp: number
  ttlMs: number
}

export interface BalanceCache {
  [address: string]: CacheEntry<string>
}

export interface ProviderConfig {
  provider: 'toncenter' | 'tonapi'
  apiKey: string
  testnet: boolean
  endpoint?: string
}

export interface BroadcastResult {
  success: boolean
  txHash?: string
  error?: string
}

export interface ConfirmationResult {
  confirmed: boolean
  txHash: string
  confirmations?: number
  error?: string
}

/* IPC channel names */
export const IPC_CHANNELS = {
  TASK_CREATE: 'wormr:task:create',
  TASK_START: 'wormr:task:start',
  TASK_PAUSE: 'wormr:task:pause',
  TASK_CANCEL: 'wormr:task:cancel',
  TASK_GET_ALL: 'wormr:task:getAll',
  TASK_GET_ONE: 'wormr:task:getOne',
  TASK_ON_UPDATE: 'wormr:task:onUpdate',

  BALANCE_REFRESH: 'wormr:balance:refresh',
  BALANCE_ON_UPDATE: 'wormr:balance:onUpdate',

  PROVIDER_SET_CONFIG: 'wormr:provider:setConfig',
  PROVIDER_GET_CONFIG: 'wormr:provider:getConfig',
  PROVIDER_TEST: 'wormr:provider:test',

  REFRESH_SELECTED: 'wormr:refresh:selected',
  REFRESH_ALL: 'wormr:refresh:all',
  REFRESH_CANCEL: 'wormr:refresh:cancel',
  REFRESH_SET_CONCURRENCY: 'wormr:refresh:setConcurrency',
  REFRESH_GET_STATS: 'wormr:refresh:getStats',
  REFRESH_ON_RESULT: 'wormr:refresh:onResult',
  REFRESH_ON_PROGRESS: 'wormr:refresh:onProgress',

  QUOTE_GET: 'wormr:quote:get',
  QUOTE_ESTIMATE_BATCH: 'wormr:quote:estimateBatch',
  QUOTE_INVALIDATE: 'wormr:quote:invalidate',
  QUOTE_CLEAR: 'wormr:quote:clear',
  QUOTE_GET_STATS: 'wormr:quote:getStats',

  PROVIDER_STATUS: 'wormr:provider:status',
} as const
