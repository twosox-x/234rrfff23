/* ─────────────────────────────────────────────────────────────
   ConfirmationMonitor
   - Polls TON network for transaction confirmation status
   - Updates task / job statuses when txs land
   - Configurable confirmation depth (default 1 = included)
   - Retry with backoff for transient RPC failures
   - For now: structure ready, full polling not yet wired
   ───────────────────────────────────────────────────────────── */

import type { ConfirmationResult } from './types'
import { ProviderManager } from './provider-manager'

type ConfirmationCallback = (result: ConfirmationResult) => void

interface TrackedTx {
  txHash: string
  walletId: string
  walletAddress: string
  jobId: string
  taskId: string
  addedAt: number
  checks: number
  confirmed: boolean
  callbacks: ConfirmationCallback[]
}

export class ConfirmationMonitor {
  private tracked = new Map<string, TrackedTx>() // key = txHash
  private intervalMs: number
  private maxChecks: number
  private timer: NodeJS.Timeout | null = null

  constructor(private provider: ProviderManager, intervalMs = 8000, maxChecks = 60) {
    this.intervalMs = intervalMs
    this.maxChecks = maxChecks
  }

  /* ── Public API ── */

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), this.intervalMs)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  track(txHash: string, walletId: string, walletAddress: string, jobId: string, taskId: string, cb?: ConfirmationCallback): void {
    const existing = this.tracked.get(txHash)
    if (existing) {
      if (cb) existing.callbacks.push(cb)
      return
    }
    this.tracked.set(txHash, {
      txHash,
      walletId,
      walletAddress,
      jobId,
      taskId,
      addedAt: Date.now(),
      checks: 0,
      confirmed: false,
      callbacks: cb ? [cb] : [],
    })
    if (!this.timer) this.start()
  }

  untrack(txHash: string): boolean {
    return this.tracked.delete(txHash)
  }

  getStatus(txHash: string): { confirmed: boolean; checks: number } | undefined {
    const t = this.tracked.get(txHash)
    if (!t) return undefined
    return { confirmed: t.confirmed, checks: t.checks }
  }

  getPendingCount(): number {
    let count = 0
    for (const t of this.tracked.values()) {
      if (!t.confirmed) count++
    }
    return count
  }

  /* ── Internal polling ── */

  private async tick(): Promise<void> {
    const pending: TrackedTx[] = []
    for (const t of this.tracked.values()) {
      if (!t.confirmed && t.checks < this.maxChecks) pending.push(t)
    }

    if (pending.length === 0) {
      if (this.tracked.size === 0) this.stop()
      return
    }

    for (const tx of pending) {
      tx.checks++
      try {
        const confirmed = await this.checkConfirmation(tx.txHash, tx.walletAddress)
        if (confirmed) {
          tx.confirmed = true
          const result: ConfirmationResult = { confirmed: true, txHash: tx.txHash, confirmations: 1 }
          for (const cb of tx.callbacks) cb(result)
          tx.callbacks = []
        } else if (tx.checks >= this.maxChecks) {
          const result: ConfirmationResult = { confirmed: false, txHash: tx.txHash, error: 'Max confirmation checks exceeded' }
          for (const cb of tx.callbacks) cb(result)
          tx.callbacks = []
        }
      } catch (err) {
        // Transient error — will retry on next tick
        if (tx.checks >= this.maxChecks) {
          const error = err instanceof Error ? err.message : String(err)
          const result: ConfirmationResult = { confirmed: false, txHash: tx.txHash, error }
          for (const cb of tx.callbacks) cb(result)
          tx.callbacks = []
        }
      }
    }
  }

  /* ── Hash normalization ── */

  private normalizeHash(h: unknown): string | null {
    if (typeof h !== 'string' || h.length === 0) return null
    // Strip 0x prefix
    const stripped = h.startsWith('0x') || h.startsWith('0X') ? h.slice(2) : h
    // Already valid hex (64 chars)
    if (/^[0-9a-fA-F]{64}$/.test(stripped)) return stripped.toLowerCase()
    // Try base64url → hex (TonAPI v2 sometimes returns base64url)
    try {
      const b64 = stripped.replace(/-/g, '+').replace(/_/g, '/')
      const padded = b64 + '=='.slice(0, (4 - b64.length % 4) % 4)
      const buf = Buffer.from(padded, 'base64')
      if (buf.length === 32) return buf.toString('hex')
    } catch { /* ignore */ }
    return null
  }

  /* ── Check a single tx hash ── */

  private async checkConfirmation(txHash: string, walletAddress: string): Promise<boolean> {
    const targetHex = this.normalizeHash(txHash) ?? txHash.toLowerCase()
    const txs = await this.provider.getTransactions(walletAddress, 20)

    const allSeenHashes: string[] = []

    for (const tx of txs) {
      const record = tx as Record<string, unknown>
      const inMsg = record.in_msg as Record<string, unknown> | undefined
      const txId = record.transaction_id as Record<string, unknown> | undefined

      const candidates: unknown[] = [
        record.hash,
        record.tx_hash,
        txId?.hash,
        inMsg?.hash,          // TonAPI v2: external message hash lives here
        inMsg?.body_hash,     // fallback body hash
      ]

      const normalized = candidates
        .map((c) => this.normalizeHash(c))
        .filter((h): h is string => h !== null)

      allSeenHashes.push(...normalized)

      for (const h of normalized) {
        if (h === targetHex) {
          console.log(`[ConfirmMonitor] ✅ MATCH  target=${targetHex}  field matched`)
          return true
        }
      }
    }

    console.log(
      `[ConfirmMonitor] No match yet.  target=${targetHex}  txCount=${txs.length}  seenHashes=[${allSeenHashes.slice(0, 8).join(', ')}${allSeenHashes.length > 8 ? '...' : ''}]`
    )
    return false
  }
}
