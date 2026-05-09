/* ─────────────────────────────────────────────────────────────
   BroadcastLayer
   - Dispatches signed TON transactions
   - Tracks dispatch status per job
   - Collects tx hashes for confirmation monitoring
   - Handles failed broadcasts with structured errors
   - For now: structure ready, tx signing not yet implemented
   ───────────────────────────────────────────────────────────── */

import type { BroadcastResult } from './types'
import { ProviderManager } from './provider-manager'

export interface SignedTxPayload {
  boc: string // base64-encoded serialized transaction cell
  walletAddress: string
  walletId: string
  txHash?: string // precomputed hash for confirmation tracking
}

export class BroadcastLayer {
  private dispatchLog = new Map<string, BroadcastResult>()

  constructor(private provider: ProviderManager) {}

  /* ── Public API ── */

  async dispatch(payload: SignedTxPayload): Promise<BroadcastResult> {
    try {
      const result = await this.sendToNetwork(payload)
      this.dispatchLog.set(payload.walletId, result)
      return result
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      const failed: BroadcastResult = { success: false, error }
      this.dispatchLog.set(payload.walletId, failed)
      return failed
    }
  }

  async dispatchBatch(payloads: SignedTxPayload[]): Promise<BroadcastResult[]> {
    return Promise.all(payloads.map((p) => this.dispatch(p)))
  }

  getDispatchLog(walletId: string): BroadcastResult | undefined {
    return this.dispatchLog.get(walletId)
  }

  getAllDispatchLogs(): Map<string, BroadcastResult> {
    return new Map(this.dispatchLog)
  }

  clearLog(): void {
    this.dispatchLog.clear()
  }

  /* ── Internal: send to TON network ── */

  private async sendToNetwork(payload: SignedTxPayload): Promise<BroadcastResult> {
    const result = await this.provider.sendBoc(payload.boc)
    if (result.error) {
      return { success: false, error: result.error }
    }
    return { success: true, txHash: payload.txHash ?? result.txHash }
  }
}
