/* ─────────────────────────────────────────────────────────────
   QuoteManager
   - Fetches quotes once, reuses for multiple wallets
   - Deduplicates in-flight requests (one fetch per key)
   - Calculates estimated outputs locally for batch tasks
   - Integrates QuoteCache + QuoteValidator
   - Delegates provider calls to ProviderManager
   - Uses DeDustAdapter for TON -> Jetton quotes
   ───────────────────────────────────────────────────────────── */

import { ProviderManager } from './provider-manager'
import { CacheManager } from './cache-manager'
import { QuoteCache, type QuoteKey, type CachedQuote } from './quote-cache'
import { QuoteValidator, type ValidationResult, type SlippageEstimate, type FeeEstimate } from './quote-validator'
import { DeDustAdapter, toCachedQuote } from './dex/dedust-adapter'

export interface QuoteRequest {
  fromToken: string
  toToken: string
  amountIn: string
  slippage: number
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

export interface QuoteResult {
  quote: CachedQuote
  validation: ValidationResult
  slippage: SlippageEstimate
  fees: FeeEstimate
}

interface InFlight {
  key: QuoteKey
  promise: Promise<CachedQuote>
}

export class QuoteManager {
  private provider: ProviderManager
  private cache: QuoteCache
  private validator: QuoteValidator
  private dedustAdapter: DeDustAdapter
  private inFlight = new Map<string, InFlight>()
  private defaultTtlMs = 10000

  constructor(provider: ProviderManager, _cache: CacheManager) {
    this.provider = provider
    this.cache = new QuoteCache(this.defaultTtlMs)
    this.validator = new QuoteValidator()
    this.dedustAdapter = new DeDustAdapter()
  }

  /* ── Public API ── */

  async getQuote(req: QuoteRequest): Promise<QuoteResult> {
    const key: QuoteKey = {
      fromToken: req.fromToken,
      toToken: req.toToken,
      amountIn: req.amountIn,
      slippage: req.slippage,
      provider: this.provider.getConfig().provider,
    }

    // 1. Check cache
    const cached = this.cache.get(key)
    if (cached) {
      return this.buildResult(cached, req.slippage)
    }

    // 2. Deduplicate in-flight requests
    const keyStr = `${key.provider}:${key.fromToken}:${key.toToken}:${key.amountIn}:${key.slippage}`
    const existing = this.inFlight.get(keyStr)
    if (existing) {
      const quote = await existing.promise
      return this.buildResult(quote, req.slippage)
    }

    // 3. Fetch new quote
    const promise = this.fetchQuote(req)
    this.inFlight.set(keyStr, { key, promise })

    try {
      const quote = await promise
      this.cache.set(key, { ...quote, ttlMs: this.defaultTtlMs })
      return this.buildResult(quote, req.slippage)
    } finally {
      this.inFlight.delete(keyStr)
    }
  }

  /*
   * Batch estimation: fetches ONE quote and reuses it for all wallets.
   * This is critical for 100-wallet operations — avoids 100 API calls.
   */
  async estimateBatch(
    req: QuoteRequest,
    wallets: { walletId: string; amountIn: string }[]
  ): Promise<BatchEstimate[]> {
    // Fetch base quote once
    const baseResult = await this.getQuote(req)
    const baseQuote = baseResult.quote
    const baseRate = parseFloat(baseQuote.rate)

    if (baseRate === 0 || !baseResult.validation.valid) {
      // Return all invalid if base quote failed
      return wallets.map((w) => ({
        walletId: w.walletId,
        amountIn: w.amountIn,
        estimatedOut: '0',
        minOut: '0',
        fee: '0',
        valid: false,
        warnings: baseResult.validation.errors,
      }))
    }

    // Compute per-wallet estimates locally using the shared rate
    return wallets.map((w) => {
      const amountIn = BigInt(w.amountIn)
      const estimatedOut = (amountIn * BigInt(Math.round(baseRate * 1e9))) / BigInt(1e9)
      const slippage = this.validator.estimateWithSlippage(baseQuote, req.slippage)
      const fees = this.validator.estimateFees(baseQuote)
      const scaledMin = (amountIn * BigInt(slippage.minAmountOut)) / BigInt(req.amountIn || '1')

      return {
        walletId: w.walletId,
        amountIn: w.amountIn,
        estimatedOut: estimatedOut.toString(),
        minOut: scaledMin.toString(),
        fee: fees.totalFee,
        valid: baseResult.validation.valid,
        warnings: baseResult.validation.warnings,
      }
    })
  }

  /*
   * Invalidate a specific quote (e.g., after a swap executes)
   */
  invalidate(req: QuoteRequest): boolean {
    const key: QuoteKey = {
      fromToken: req.fromToken,
      toToken: req.toToken,
      amountIn: req.amountIn,
      slippage: req.slippage,
      provider: this.provider.getConfig().provider,
    }
    return this.cache.delete(key)
  }

  clear(): void {
    this.cache.clear()
    this.inFlight.clear()
  }

  getCacheStats(): { size: number; hits: number; misses: number; hitRate: number } {
    return this.cache.stats()
  }

  /* ── Internal fetchers ── */

  private async fetchQuote(req: QuoteRequest): Promise<CachedQuote> {
    const { fromToken, toToken, amountIn, slippage } = req

    // Phase 1: Only support TON -> Jetton via DeDust
    if (fromToken === 'TON') {
      try {
        const result = await this.dedustAdapter.getQuote({
          fromToken,
          toToken,
          amountIn,
          slippage,
        })

        const provider = this.provider.getConfig().provider
        const partialQuote = toCachedQuote(result, { fromToken, toToken, amountIn, slippage }, provider)
        
        // Add timestamp fields to make it a full CachedQuote
        const now = Date.now()
        const fullQuote: CachedQuote = {
          ...partialQuote,
          timestamp: now,
          expiresAt: now + this.defaultTtlMs,
          ttlMs: this.defaultTtlMs,
        }
        
        return fullQuote
      } catch (err) {
        throw new Error(`DeDust quote failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // For other cases, throw an error (not yet implemented)
    throw new Error('Quote fetching not implemented for this token pair. Currently only TON -> Jetton via DeDust is supported.')
  }

  private buildResult(quote: CachedQuote, slippagePct: number): QuoteResult {
    const validation = this.validator.validate(quote)
    const slippage = this.validator.estimateWithSlippage(quote, slippagePct)
    const fees = this.validator.estimateFees(quote)
    return { quote, validation, slippage, fees }
  }
}
