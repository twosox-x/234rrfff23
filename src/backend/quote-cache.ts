/* ─────────────────────────────────────────────────────────────
   QuoteCache
   - Dedicated cache for DEX swap quotes
   - Keyed by (pair, amount, slippage) for deduplication
   - TTL-based expiration with configurable durations
   - Tracks quote age and staleness
   ───────────────────────────────────────────────────────────── */

export interface CachedQuote {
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
  ttlMs: number
  provider: string
  // Optional DeDust metadata (populated by DeDustAdapter)
  poolAddress?: string
  vaultAddress?: string
  tradeFee?: string
  route?: string
  poolReady?: boolean
  vaultReady?: boolean
  tokenSymbol?: string
  tokenDecimals?: number
}

export interface QuoteKey {
  fromToken: string
  toToken: string
  amountIn: string
  slippage: number
  provider: string
}

function makeKey(key: QuoteKey): string {
  return `${key.provider}:${key.fromToken}:${key.toToken}:${key.amountIn}:${key.slippage}`
}

export class QuoteCache {
  private store = new Map<string, CachedQuote>()
  private hitCount = 0
  private missCount = 0
  private readonly defaultTtlMs: number

  constructor(defaultTtlMs = 10000) {
    this.defaultTtlMs = defaultTtlMs
  }

  get(key: QuoteKey): CachedQuote | undefined {
    const k = makeKey(key)
    const quote = this.store.get(k)
    if (!quote) {
      this.missCount++
      return undefined
    }
    if (Date.now() > quote.expiresAt) {
      this.store.delete(k)
      this.missCount++
      return undefined
    }
    this.hitCount++
    return quote
  }

  set(key: QuoteKey, quote: Omit<CachedQuote, 'timestamp' | 'expiresAt' | 'ttlMs'> & Partial<Pick<CachedQuote, 'ttlMs'>>): void {
    const ttlMs = quote.ttlMs ?? this.defaultTtlMs
    const now = Date.now()
    const cached: CachedQuote = {
      ...quote,
      ttlMs,
      timestamp: now,
      expiresAt: now + ttlMs,
    }
    this.store.set(makeKey(key), cached)
  }

  has(key: QuoteKey): boolean {
    return this.get(key) !== undefined
  }

  delete(key: QuoteKey): boolean {
    return this.store.delete(makeKey(key))
  }

  clear(): void {
    this.store.clear()
    this.hitCount = 0
    this.missCount = 0
  }

  all(): CachedQuote[] {
    const now = Date.now()
    const alive: CachedQuote[] = []
    for (const quote of this.store.values()) {
      if (now <= quote.expiresAt) alive.push(quote)
    }
    return alive
  }

  stats(): { size: number; hits: number; misses: number; hitRate: number } {
    const total = this.hitCount + this.missCount
    return {
      size: this.store.size,
      hits: this.hitCount,
      misses: this.missCount,
      hitRate: total === 0 ? 0 : this.hitCount / total,
    }
  }

  getAgeMs(key: QuoteKey): number | undefined {
    const quote = this.get(key)
    if (!quote) return undefined
    return Date.now() - quote.timestamp
  }

  getRemainingMs(key: QuoteKey): number | undefined {
    const quote = this.get(key)
    if (!quote) return undefined
    return Math.max(0, quote.expiresAt - Date.now())
  }
}
