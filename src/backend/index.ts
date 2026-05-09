/* ─────────────────────────────────────────────────────────────
   WORMR Backend Orchestrator
   - Wires all backend modules together
   - Exposes a clean API for the main process IPC handlers
   - All blockchain logic lives here, frontend stays lightweight
   - Persists provider config and tasks to disk
   ───────────────────────────────────────────────────────────── */

import * as fs from 'fs'
import * as path from 'path'
import type { ProviderConfig, TaskPayload, Task, JobResult, WalletRef } from './types'
import { IPC_CHANNELS } from './types'
import { CacheManager } from './cache-manager'
import { ProviderManager } from './provider-manager'
import { BroadcastLayer } from './broadcast-layer'
import { ConfirmationMonitor } from './confirmation-monitor'
import { ExecutionQueue } from './execution-queue'
import { TaskEngine } from './task-engine'
import { WalletRefreshQueue, type ConcurrencyLevel } from './wallet-refresh-queue'
import { QuoteManager } from './quote-manager'
import { loadWalletForExecution, clearWalletSecrets } from './wallet-loader'
import { buildTonTransfer, parseTonAmount } from './ton-transfer'
import { toNano, Cell } from '@ton/ton'
import { buildDeDustSwap } from './dex/dedust-swap-builder'

export type { Task, TaskPayload, JobResult, ProviderConfig }
export { IPC_CHANNELS }

function loadProviderConfig(dataDir: string): ProviderConfig {
  const file = path.join(dataDir, 'provider.json')
  try {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf-8')
      return JSON.parse(raw)
    }
  } catch { /* ignore */ }
  return { provider: 'tonapi', apiKey: '', testnet: false }
}

function saveProviderConfig(dataDir: string, config: ProviderConfig): void {
  try {
    const file = path.join(dataDir, 'provider.json')
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(file, JSON.stringify(config, null, 2))
  } catch { /* ignore */ }
}

/* ── Singleton orchestrator ── */

class BackendOrchestrator {
  cache: CacheManager
  provider: ProviderManager
  broadcast: BroadcastLayer
  confirm: ConfirmationMonitor
  queue: ExecutionQueue
  engine: TaskEngine
  walletRefresh: WalletRefreshQueue
  quotes: QuoteManager
  dataDir: string

  private constructor(dataDir: string) {
    this.dataDir = dataDir
    const config = loadProviderConfig(dataDir)
    this.cache = new CacheManager()
    this.provider = new ProviderManager(config, this.cache)
    this.broadcast = new BroadcastLayer(this.provider)
    this.confirm = new ConfirmationMonitor(this.provider)
    this.walletRefresh = new WalletRefreshQueue(this.provider, this.cache)
    this.quotes = new QuoteManager(this.provider, this.cache)
    this.queue = new ExecutionQueue(async (job) => {
      const payload = job.payload as Record<string, unknown>
      const timing = payload?.timing as string | undefined
      const staggerMin = (payload?.staggerDelayMin as number) ?? 0
      const staggerMax = (payload?.staggerDelayMax as number) ?? 0

      const walletAmounts = payload?.walletAmounts as { walletId: string; amountIn: string; delayMs: number }[] | undefined
      const planned = walletAmounts?.find((w) => w.walletId === job.wallet.id)
      let delayMs = 0
      if (planned && planned.delayMs > 0) {
        delayMs = planned.delayMs
      } else if (timing === 'staggered' && staggerMin > 0) {
        delayMs = staggerMin * 1000
      } else if (timing === 'randomDelay' && staggerMax > 0) {
        const min = staggerMin || 0
        delayMs = Math.floor((min + Math.random() * (staggerMax - min)) * 1000)
      }

      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }

      const type = payload.type as 'buy' | 'sell' | 'distribute'

      const vaultPassword = this.engine.getVaultPassword(job.taskId)
      if (!vaultPassword) {
        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'failed',
          error: 'Vault password not provided — required to sign transactions',
        }
      }

      /* ── BUY execution ── */
      if (type === 'buy') {
        const toToken = payload.tokenAddress as string | undefined
        const slippage = (payload.slippage as number) ?? 1.0

        if (!toToken) {
          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'failed',
            error: 'Jetton address not specified for buy task',
          }
        }

        const walletRef = job.wallet
        if (!walletRef.encryptedMnemonic) {
          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'failed',
            error: 'Wallet encrypted mnemonic not available',
          }
        }

        let loadedWallet: Awaited<ReturnType<typeof loadWalletForExecution>> | undefined
        try {
          loadedWallet = await loadWalletForExecution(walletRef.encryptedMnemonic, vaultPassword)
        } catch (err) {
          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'failed',
            error: `Failed to decrypt wallet: ${err instanceof Error ? err.message : String(err)}`,
          }
        }

        try {
          const amountTon = planned?.amountIn ? parseTonAmount(planned.amountIn) : '0'
          const amountNano = toNano(amountTon)

          // Balance check
          const balanceStr = await this.provider.getBalance(loadedWallet.address)
          const balanceNano = BigInt(balanceStr)

          console.log(`[BUY][job=${job.id}] wallet=${loadedWallet.address} token=${toToken} amount=${amountTon} TON`)

          // Build swap payload
          console.log(`[BUY][job=${job.id}] Building DeDust swap payload...`)
          const swap = await buildDeDustSwap({
            jettonAddress: toToken,
            amountInNano: amountNano,
            slippagePct: slippage,
          })
          console.log(`[BUY][job=${job.id}] Swap payload built`)
          console.log(`[BUY][job=${job.id}]   Pool: ${swap.poolAddress}`)
          console.log(`[BUY][job=${job.id}]   Vault: ${swap.vaultAddress}`)
          console.log(`[BUY][job=${job.id}]   Amount: ${amountTon} TON + gas`)
          console.log(`[BUY][job=${job.id}]   Expected out: ${swap.expectedOut.toString()} jetton units`)
          console.log(`[BUY][job=${job.id}]   Min out: ${swap.minAmountOut.toString()} jetton units`)

          const totalNeeded = swap.amountToSend + toNano('0.05') // gas buffer
          if (balanceNano < totalNeeded) {
            clearWalletSecrets(loadedWallet)
            return {
              jobId: job.id,
              walletId: job.wallet.id,
              walletAddress: job.wallet.address,
              status: 'failed',
              error: `Insufficient balance: ${(Number(balanceStr) / 1e9).toFixed(4)} TON available, need ${(Number(totalNeeded) / 1e9).toFixed(4)} TON (swap + gas)`,
            }
          }

          // Build transfer to native vault with swap body
          const seqno = await this.provider.getSeqno(loadedWallet.address)
          console.log(`[BUY][job=${job.id}] seqno=${seqno}`)

          const body = Cell.fromBase64(swap.messageBody)
          const transfer = buildTonTransfer(loadedWallet, {
            destination: swap.vaultAddress,
            amountTon: (Number(swap.amountToSend) / 1e9).toFixed(9),
            body,
            seqno,
          })

          console.log(`[BUY][job=${job.id}] Transfer built`)
          console.log(`[BUY][job=${job.id}] precomputed txHash=${transfer.txHash}`)

          // Broadcast
          const broadcastResult = await this.broadcast.dispatch({
            boc: transfer.boc,
            walletAddress: loadedWallet.address,
            walletId: walletRef.id,
            txHash: transfer.txHash,
          })

          clearWalletSecrets(loadedWallet)

          if (!broadcastResult.success) {
            return {
              jobId: job.id,
              walletId: job.wallet.id,
              walletAddress: job.wallet.address,
              status: 'failed',
              error: broadcastResult.error || 'Broadcast failed',
            }
          }

          console.log(`[BUY][job=${job.id}] ✅ Broadcasted. Tracking hash=${transfer.txHash}`)

          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'success',
            txHash: transfer.txHash,
          }
        } catch (err) {
          if (loadedWallet) clearWalletSecrets(loadedWallet)
          console.log(`[BUY][job=${job.id}] ❌ Exception:`, err)
          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'failed',
            error: err instanceof Error ? err.message : String(err),
          }
        }
      }

      /* ── SELL / not implemented ── */
      if (type === 'sell') {
        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'failed',
          error: 'SELL execution not implemented yet',
        }
      }

      // Determine if this is Distribute or Collect mode
      const isCollectMode = !!(payload.destinationWallet && !payload.sourceWallet)
      const sourceWalletRef = isCollectMode ? job.wallet : (payload.sourceWallet as WalletRef | undefined)
      const destinationAddress = isCollectMode ? (payload.destinationWallet as WalletRef).address : job.wallet.address

      if (!sourceWalletRef) {
        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'failed',
          error: isCollectMode ? 'Source wallet not specified for collect task' : 'Source wallet not specified for distribute task',
        }
      }
      if (!sourceWalletRef.encryptedMnemonic) {
        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'failed',
          error: `${isCollectMode ? 'Collect' : 'Distribute'} wallet encrypted mnemonic not available`,
        }
      }

      let loadedWallet: Awaited<ReturnType<typeof loadWalletForExecution>> | undefined
      try {
        loadedWallet = await loadWalletForExecution(sourceWalletRef.encryptedMnemonic, vaultPassword)
      } catch (err) {
        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'failed',
          error: `Failed to decrypt ${isCollectMode ? 'source' : 'source'} wallet: ${err instanceof Error ? err.message : String(err)}`,
        }
      }

      try {
        // Balance validation
        const sourceBalanceStr = await this.provider.getBalance(loadedWallet.address)
        const sourceBalanceNano = BigInt(sourceBalanceStr)
        const keepMinimumTon = (payload.keepMinimumTon as string) || '0'
        const keepMinimumNano = toNano(keepMinimumTon)

        const amountTon = planned?.amountIn ? parseTonAmount(planned.amountIn) : '0'
        const amountNano = toNano(amountTon)
        const estimatedFeeNano = toNano('0.01')

        console.log(`[DISTRIBUTE][job=${job.id}] source=${loadedWallet.address} dest=${job.wallet.address}`)
        console.log(`[DISTRIBUTE][job=${job.id}] balance=${(Number(sourceBalanceStr) / 1e9).toFixed(6)} TON  amount=${amountTon} TON  keepMin=${keepMinimumTon} TON`)

        if (sourceBalanceNano < amountNano + estimatedFeeNano + keepMinimumNano) {
          clearWalletSecrets(loadedWallet)
          console.log(`[DISTRIBUTE][job=${job.id}] ❌ Insufficient balance`)
          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'failed',
            error: `Insufficient balance: ${(Number(sourceBalanceStr) / 1e9).toFixed(4)} TON available, need ${amountTon} TON + fees`,
          }
        }

        // Fetch seqno and build transfer
        const seqno = await this.provider.getSeqno(loadedWallet.address)
        console.log(`[DISTRIBUTE][job=${job.id}] seqno=${seqno}`)

        const transfer = buildTonTransfer(loadedWallet, {
          destination: destinationAddress,
          amountTon,
          comment: isCollectMode ? 'WORMR collect' : 'WORMR distribute',
          seqno,
        })

        console.log(`[${isCollectMode ? 'COLLECT' : 'DISTRIBUTE'}][job=${job.id}] source=${loadedWallet.address} dest=${destinationAddress}`)
        console.log(`[${isCollectMode ? 'COLLECT' : 'DISTRIBUTE'}][job=${job.id}] precomputed txHash=${transfer.txHash}`)
        console.log(`[${isCollectMode ? 'COLLECT' : 'DISTRIBUTE'}][job=${job.id}] BOC base64 length=${transfer.boc.length} chars`)

        // Broadcast
        const broadcastResult = await this.broadcast.dispatch({
          boc: transfer.boc,
          walletAddress: loadedWallet.address,
          walletId: sourceWalletRef.id,
          txHash: transfer.txHash,
        })

        console.log(`[DISTRIBUTE][job=${job.id}] broadcast success=${broadcastResult.success} providerTxHash=${broadcastResult.txHash ?? 'none'} error=${broadcastResult.error ?? 'none'}`)

        clearWalletSecrets(loadedWallet)

        if (!broadcastResult.success) {
          return {
            jobId: job.id,
            walletId: job.wallet.id,
            walletAddress: job.wallet.address,
            status: 'failed',
            error: broadcastResult.error || 'Broadcast failed',
          }
        }

        console.log(`[DISTRIBUTE][job=${job.id}] ✅ Broadcasted. Tracking hash=${transfer.txHash} on address=${loadedWallet.address}`)

        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'success',
          txHash: transfer.txHash,
        }
      } catch (err) {
        if (loadedWallet) clearWalletSecrets(loadedWallet)
        console.log(`[DISTRIBUTE][job=${job.id}] ❌ Exception:`, err)
        return {
          jobId: job.id,
          walletId: job.wallet.id,
          walletAddress: job.wallet.address,
          status: 'failed',
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }, { maxConcurrency: 10, timeoutMs: 60000 })
    this.engine = new TaskEngine(this.queue, this.broadcast, this.confirm, this.cache, dataDir)
  }

  private static instance: BackendOrchestrator | null = null

  static getInstance(dataDir?: string): BackendOrchestrator {
    if (!BackendOrchestrator.instance) {
      if (!dataDir) throw new Error('BackendOrchestrator.getInstance requires dataDir on first call')
      BackendOrchestrator.instance = new BackendOrchestrator(dataDir)
    }
    return BackendOrchestrator.instance
  }

  /* ── Provider API ── */

  setProviderConfig(config: ProviderConfig): void {
    this.provider.setConfig(config)
    saveProviderConfig(this.dataDir, config)
  }

  getProviderConfig(): ProviderConfig {
    return this.provider.getConfig()
  }

  async getBalance(address: string): Promise<string> {
    return this.provider.getBalance(address)
  }

  async getBalances(addresses: string[]): Promise<Map<string, string>> {
    return this.provider.getBalances(addresses)
  }

  async testConnection(): Promise<{ success: boolean; latencyMs: number; error?: string }> {
    return this.provider.testConnection()
  }

  /* ── Task API ── */

  createTask(payload: TaskPayload): Task {
    return this.engine.createTask(payload)
  }

  async startTask(taskId: string, vaultPassword?: string): Promise<boolean> {
    return this.engine.startTask(taskId, vaultPassword)
  }

  pauseTask(taskId: string): boolean {
    return this.engine.pauseTask(taskId)
  }

  cancelTask(taskId: string): boolean {
    return this.engine.cancelTask(taskId)
  }

  getTask(id: string): Task | undefined {
    return this.engine.getTask(id)
  }

  getAllTasks(): Task[] {
    return this.engine.getAllTasks()
  }

  deleteTask(id: string): boolean {
    return this.engine.deleteTask(id)
  }

  onTaskUpdate(cb: (task: Task) => void): () => void {
    return this.engine.onUpdate(cb)
  }

  getQueueStats(): { pending: number; running: number; concurrency: number } {
    return {
      pending: this.queue.getPendingCount(),
      running: this.queue.getRunningCount(),
      concurrency: this.queue.getConcurrency(),
    }
  }

  setQueueConcurrency(n: number): void {
    this.queue.setConcurrency(n)
  }

  /* ── Wallet Refresh Queue API ── */

  refreshSelected(groupId: string, wallets: { id: string; address: string }[]): string {
    return this.walletRefresh.refreshSelected(groupId, wallets)
  }

  refreshAll(groups: { id: string; wallets: { id: string; address: string }[] }[]): string {
    return this.walletRefresh.refreshAll(groups)
  }

  cancelRefresh(): boolean {
    return this.walletRefresh.cancel()
  }

  isRefreshing(): boolean {
    return this.walletRefresh.isRefreshing()
  }

  setRefreshConcurrency(n: ConcurrencyLevel): void {
    this.walletRefresh.setConcurrency(n)
  }

  getRefreshConcurrency(): ConcurrencyLevel {
    return this.walletRefresh.getConcurrency()
  }

  getRefreshQueueStats(): { pending: number; running: number; concurrency: number } {
    return {
      pending: this.walletRefresh.getPendingCount(),
      running: this.walletRefresh.getRunningCount(),
      concurrency: this.walletRefresh.getConcurrency(),
    }
  }

  onRefreshResult(cb: Parameters<WalletRefreshQueue['onResult']>[0]): () => void {
    return this.walletRefresh.onResult(cb)
  }

  onRefreshProgress(cb: Parameters<WalletRefreshQueue['onProgress']>[0]): () => void {
    return this.walletRefresh.onProgress(cb)
  }

  /* ── Quote Engine API ── */

  async getQuote(req: Parameters<QuoteManager['getQuote']>[0]): Promise<ReturnType<QuoteManager['getQuote']>> {
    return this.quotes.getQuote(req)
  }

  async estimateBatch(
    req: Parameters<QuoteManager['estimateBatch']>[0],
    wallets: Parameters<QuoteManager['estimateBatch']>[1]
  ): Promise<ReturnType<QuoteManager['estimateBatch']>> {
    return this.quotes.estimateBatch(req, wallets)
  }

  invalidateQuote(req: Parameters<QuoteManager['invalidate']>[0]): boolean {
    return this.quotes.invalidate(req)
  }

  getQuoteCacheStats(): { size: number; hits: number; misses: number; hitRate: number } {
    return this.quotes.getCacheStats()
  }

  clearQuotes(): void {
    this.quotes.clear()
  }

  /* ── Cache API ── */

  getCacheStats(): { size: number; hits: number; misses: number } {
    return this.cache.stats()
  }

  clearCache(): void {
    this.cache.clear()
  }
}

export { BackendOrchestrator }
