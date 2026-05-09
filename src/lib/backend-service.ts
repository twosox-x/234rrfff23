/* ─────────────────────────────────────────────────────────────
   Backend Service — Frontend wrapper around IPC API
   All blockchain calls go through the main process.
   No direct RPC requests from the renderer.
   ───────────────────────────────────────────────────────────── */

import type { ProviderConfig } from '@/backend/types'

const api = typeof window !== 'undefined' ? window.electronAPI : undefined

export async function getProviderConfig(): Promise<ProviderConfig> {
  if (!api) return { provider: 'tonapi', apiKey: '', testnet: false }
  return api.getProviderConfig()
}

export function onProviderStatus(cb: (status: { online: boolean; latencyMs: number; error?: string }) => void): () => void {
  if (!api) return () => {}
  return api.onProviderStatus(cb as (status: unknown) => void)
}

export async function setProviderConfig(config: ProviderConfig): Promise<void> {
  if (!api) return
  await api.setProviderConfig(config)
}

export interface TestConnectionResult {
  success: boolean
  latencyMs: number
  error?: string
}

export async function testConnection(): Promise<TestConnectionResult> {
  if (!api) return { success: false, latencyMs: 0, error: 'Backend not available' }
  return api.testConnection() as Promise<TestConnectionResult>
}

export interface BalanceResult {
  address: string
  balance: string
  error?: string
}

export async function refreshBalances(addresses: string[]): Promise<BalanceResult[]> {
  if (!api) {
    // Fallback for non-Electron environments (dev server without preload)
    return addresses.map((addr) => ({ address: addr, balance: '0.0000' }))
  }
  const obj = await api.refreshBalances(addresses)
  return Object.entries(obj as Record<string, string>).map(([address, balance]) => ({
    address,
    balance: (Number(balance) / 1e9).toFixed(4),
    error: undefined,
  }))
}

export interface TaskPayload {
  id: string
  name: string
  type: 'buy' | 'sell' | 'distribute'
  tokenAddress: string
  dex: string
  wallets: { id: string; name: string; address: string; publicKey: string }[]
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
  sourceWallet?: { id: string; name: string; address: string; publicKey: string; encryptedMnemonic?: { ciphertext: string; iv: string; salt: string } }
  destinationWallet?: { id: string; name: string; address: string; publicKey: string; encryptedMnemonic?: { ciphertext: string; iv: string; salt: string } }
  walletAmounts?: { walletId: string; amountIn: string; delayMs: number }[]
}

export async function createTask(payload: TaskPayload): Promise<unknown> {
  if (!api) throw new Error('Backend not available')
  return api.createTask(payload)
}

export async function startTask(taskId: string, vaultPassword?: string): Promise<boolean> {
  if (!api) return false
  return api.startTask(taskId, vaultPassword)
}

export async function pauseTask(taskId: string): Promise<boolean> {
  if (!api) return false
  return api.pauseTask(taskId)
}

export async function cancelTask(taskId: string): Promise<boolean> {
  if (!api) return false
  return api.cancelTask(taskId)
}

export async function getAllTasks(): Promise<unknown[]> {
  if (!api) return []
  return api.getAllTasks()
}

export async function getTask(taskId: string): Promise<unknown> {
  if (!api) return undefined
  return api.getTask(taskId)
}

export function onTaskUpdate(cb: (task: unknown) => void): () => void {
  if (!api) return () => {}
  return api.onTaskUpdate(cb)
}

/* ── Wallet Refresh Queue ── */

export interface RefreshResult {
  walletId: string
  address: string
  balance: string
  timestamp: number
  error?: string
}

export interface RefreshProgress {
  jobId: string
  total: number
  done: number
  failed: number
  addresses: string[]
}

export async function refreshSelected(groupId: string, wallets: { id: string; address: string }[]): Promise<string> {
  if (!api) return ''
  return api.refreshSelected(groupId, wallets)
}

export async function refreshAll(groups: { id: string; wallets: { id: string; address: string }[] }[]): Promise<string> {
  if (!api) return ''
  return api.refreshAll(groups)
}

export async function cancelRefresh(): Promise<boolean> {
  if (!api) return false
  return api.cancelRefresh()
}

export async function setRefreshConcurrency(n: 5 | 10 | 25): Promise<void> {
  if (!api) return
  await api.setRefreshConcurrency(n)
}

export async function getRefreshStats(): Promise<{ pending: number; running: number; concurrency: number }> {
  if (!api) return { pending: 0, running: 0, concurrency: 10 }
  return api.getRefreshStats()
}

export function onRefreshResult(cb: (result: RefreshResult) => void): () => void {
  if (!api) return () => {}
  return api.onRefreshResult(cb as (result: unknown) => void)
}

export function onRefreshProgress(cb: (progress: RefreshProgress) => void): () => void {
  if (!api) return () => {}
  return api.onRefreshProgress(cb as (progress: unknown) => void)
}

/* ── Quote Engine ── */

export interface QuoteRequest {
  fromToken: string
  toToken: string
  amountIn: string
  slippage: number
}

export interface QuoteResult {
  quote: {
    fromToken: string
    toToken: string
    amountIn: string
    amountOut: string
    rate: string
    priceImpact: string
    fee: string
    liquidity: string
    timestamp: number
    expiresAt: number
    provider: string
    poolAddress?: string
    vaultAddress?: string
    tradeFee?: string
    route?: string
    poolReady?: boolean
    vaultReady?: boolean
  }
  validation: {
    valid: boolean
    warnings: string[]
    errors: string[]
  }
  slippage: {
    minAmountOut: string
    maxAmountOut: string
    expectedAmountOut: string
    slippagePct: number
  }
  fees: {
    networkFee: string
    dexFee: string
    totalFee: string
  }
}

export interface BatchEstimate {
  walletId: string
  amountIn: string
  estimatedOut: string
  minOut: string
  fee: string
  valid: boolean
  warnings: string[]
}

export async function getQuote(req: QuoteRequest): Promise<QuoteResult> {
  if (!api) throw new Error('Backend not available')
  return api.getQuote(req) as Promise<QuoteResult>
}

export async function estimateBatch(
  req: QuoteRequest,
  wallets: { walletId: string; amountIn: string }[]
): Promise<BatchEstimate[]> {
  if (!api) throw new Error('Backend not available')
  return api.estimateBatch(req, wallets) as Promise<BatchEstimate[]>
}

export async function invalidateQuote(req: QuoteRequest): Promise<boolean> {
  if (!api) return false
  return api.invalidateQuote(req)
}

export async function clearQuotes(): Promise<void> {
  if (!api) return
  await api.clearQuotes()
}

export async function getQuoteStats(): Promise<{ size: number; hits: number; misses: number; hitRate: number }> {
  if (!api) return { size: 0, hits: 0, misses: 0, hitRate: 0 }
  return api.getQuoteStats()
}
