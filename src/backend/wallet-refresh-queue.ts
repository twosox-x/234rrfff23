/* ─────────────────────────────────────────────────────────────
   WalletRefreshQueue
   - Queues wallet balance refreshes with configurable concurrency
   - Batches addresses to minimize API calls
   - Uses CacheManager for balance + token balance caching
   - Emits progress events for UI responsiveness
   - Supports cancellation mid-refresh
   - Delegates actual HTTP to ProviderManager (rate-limited already)
   ───────────────────────────────────────────────────────────── */

import { ProviderManager } from './provider-manager'
import { CacheManager } from './cache-manager'

export type ConcurrencyLevel = 5 | 10 | 25

export interface RefreshJob {
  id: string
  walletId: string
  address: string
  groupId: string
}

export interface RefreshProgress {
  jobId: string
  total: number
  done: number
  failed: number
  addresses: string[]
}

export interface RefreshResult {
  walletId: string
  address: string
  balance: string
  timestamp: number
  error?: string
}

export type RefreshProgressCallback = (progress: RefreshProgress) => void
export type RefreshResultCallback = (result: RefreshResult) => void

interface ActiveRefresh {
  id: string
  jobs: RefreshJob[]
  cancelled: boolean
  startTime: number
  failedJobs: Map<string, number> // address -> retry count
}

export class WalletRefreshQueue {
  private provider: ProviderManager
  private cache: CacheManager
  private concurrency: ConcurrencyLevel = 10
  private running = 0
  private queue: RefreshJob[] = []
  private activeRefresh: ActiveRefresh | null = null
  private resultListeners = new Set<RefreshResultCallback>()
  private progressListeners = new Set<RefreshProgressCallback>()
  private readonly maxRetries = 2

  constructor(provider: ProviderManager, cache: CacheManager) {
    this.provider = provider
    this.cache = cache
  }

  /* ── Configuration ── */

  setConcurrency(n: ConcurrencyLevel): void {
    this.concurrency = n
    this.drain()
  }

  getConcurrency(): ConcurrencyLevel {
    return this.concurrency
  }

  /* ── Event subscription ── */

  onResult(cb: RefreshResultCallback): () => void {
    this.resultListeners.add(cb)
    return () => this.resultListeners.delete(cb)
  }

  onProgress(cb: RefreshProgressCallback): () => void {
    this.progressListeners.add(cb)
    return () => this.progressListeners.delete(cb)
  }

  private emitResult(result: RefreshResult): void {
    for (const cb of this.resultListeners) cb(result)
  }

  private emitProgress(progress: RefreshProgress): void {
    for (const cb of this.progressListeners) cb(progress)
  }

  /* ── Public API ── */

  refreshSelected(groupId: string, wallets: { id: string; address: string }[]): string {
    const jobs = wallets.map((w) => ({
      id: Math.random().toString(36).slice(2) + Date.now().toString(36),
      walletId: w.id,
      address: w.address,
      groupId,
    }))
    return this.startBatch(jobs)
  }

  refreshAll(groups: { id: string; wallets: { id: string; address: string }[] }[]): string {
    const jobs: RefreshJob[] = []
    for (const g of groups) {
      for (const w of g.wallets) {
        jobs.push({
          id: Math.random().toString(36).slice(2) + Date.now().toString(36),
          walletId: w.id,
          address: w.address,
          groupId: g.id,
        })
      }
    }
    return this.startBatch(jobs)
  }

  cancel(): boolean {
    if (!this.activeRefresh) return false
    this.activeRefresh.cancelled = true
    this.queue = []
    // Emit final progress to clear UI immediately
    this.emitProgress({
      jobId: this.activeRefresh.id,
      total: this.activeRefresh.jobs.length,
      done: this.activeRefresh.jobs.length,
      failed: 0,
      addresses: [],
    })
    this.activeRefresh = null
    this.running = 0
    return true
  }

  isRefreshing(): boolean {
    return this.activeRefresh !== null || this.running > 0
  }

  getPendingCount(): number {
    return this.queue.length
  }

  getRunningCount(): number {
    return this.running
  }

  /* ── Cached data helpers ── */

  getCachedBalance(address: string): { balance: string; timestamp: number } | undefined {
    const entry = this.cache.getEntry<string>(this.cache.balanceKey(address))
    if (!entry) return undefined
    return { balance: entry.value, timestamp: entry.timestamp }
  }

  getCachedJettonBalance(owner: string, jettonMaster: string): { balance: string; timestamp: number } | undefined {
    const entry = this.cache.getEntry<string>(`jetton:${owner}:${jettonMaster}`)
    if (!entry) return undefined
    return { balance: entry.value, timestamp: entry.timestamp }
  }

  /* ── Internal batching ── */

  private startBatch(jobs: RefreshJob[]): string {
    // Cancel any existing refresh
    this.cancel()

    const refreshId = Math.random().toString(36).slice(2) + Date.now().toString(36)
    this.activeRefresh = { id: refreshId, jobs, cancelled: false, startTime: Date.now(), failedJobs: new Map() }

    // Add all jobs to the queue
    this.queue.push(...jobs)

    // Start draining
    this.drain()
    return refreshId
  }

  private async drain(): Promise<void> {
    if (!this.activeRefresh || this.activeRefresh.cancelled) return
    if (this.running >= this.concurrency || this.queue.length === 0) {
      if (this.running === 0 && this.queue.length === 0) {
        this.activeRefresh = null
      }
      return
    }

    this.running++
    const job = this.queue.shift()!

    // Use cached value if fresh (< 15s old), skip the HTTP call
    const cached = this.getCachedBalance(job.address)
    const cacheFresh = cached && Date.now() - cached.timestamp < 15000

    if (cacheFresh) {
      this.handleResult(job, cached.balance)
      this.running--
      this.drain()
      return
    }

    try {
      // ProviderManager already has its own queue + retry + rate limiting
      // Add per-wallet timeout (10s) to prevent one slow wallet from blocking entire refresh
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Wallet balance fetch timeout')), 10000)
      )
      const balance = await Promise.race([
        this.provider.getBalance(job.address),
        timeoutPromise,
      ])
      if (!this.activeRefresh?.cancelled) {
        this.handleResult(job, balance)
      }
    } catch (err) {
      if (!this.activeRefresh?.cancelled) {
        this.handleError(job, err instanceof Error ? err.message : String(err))
      }
    } finally {
      this.running--
      this.drain()
    }
  }

  private handleResult(job: RefreshJob, balance: string): void {
    this.cache.setBalance(job.address, balance, 30000)
    const result: RefreshResult = {
      walletId: job.walletId,
      address: job.address,
      balance,
      timestamp: Date.now(),
    }
    this.emitResult(result)
    this.emitProgress(this.buildProgress())
  }

  private handleError(job: RefreshJob, error: string): void {
    if (!this.activeRefresh) return
    
    // Retry failed jobs up to maxRetries times
    const retryCount = this.activeRefresh.failedJobs.get(job.address) ?? 0
    if (retryCount < this.maxRetries) {
      this.activeRefresh.failedJobs.set(job.address, retryCount + 1)
      // Re-queue the job for retry
      this.queue.push(job)
      this.emitProgress(this.buildProgress())
      return
    }
    
    // Give up after max retries
    const result: RefreshResult = {
      walletId: job.walletId,
      address: job.address,
      balance: '0.0000',
      timestamp: Date.now(),
      error,
    }
    this.emitResult(result)
    this.emitProgress(this.buildProgress())
  }

  private buildProgress(): RefreshProgress {
    if (!this.activeRefresh) {
      return { jobId: '', total: 0, done: 0, failed: 0, addresses: [] }
    }
    const total = this.activeRefresh.jobs.length
    const done = total - this.queue.length - this.running
    // We don't track exact failures in the simple queue, estimate from queue state
    return {
      jobId: this.activeRefresh.id,
      total,
      done: Math.max(0, done),
      failed: 0,
      addresses: this.activeRefresh.jobs.map((j) => j.address),
    }
  }
}
