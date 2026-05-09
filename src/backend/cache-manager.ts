/* ─────────────────────────────────────────────────────────────
   CacheManager
   - In-memory cache with TTL
   - Used by ProviderManager for balances, metadata, quotes
   - Thread-safe within the single main-process event loop
   ───────────────────────────────────────────────────────────── */

export class CacheManager {
  private store = new Map<string, { value: unknown; timestamp: number; ttlMs: number }>()
  private hitCount = 0
  private missCount = 0

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key)
    if (!entry) {
      this.missCount++
      return undefined
    }
    if (Date.now() - entry.timestamp > entry.ttlMs) {
      this.store.delete(key)
      this.missCount++
      return undefined
    }
    this.hitCount++
    return entry.value as T
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    this.store.set(key, { value, timestamp: Date.now(), ttlMs })
  }

  has(key: string): boolean {
    return this.get(key) !== undefined
  }

  delete(key: string): boolean {
    return this.store.delete(key)
  }

  clear(): void {
    this.store.clear()
    this.hitCount = 0
    this.missCount = 0
  }

  keys(): string[] {
    const now = Date.now()
    const alive: string[] = []
    for (const [k, v] of this.store) {
      if (now - v.timestamp <= v.ttlMs) alive.push(k)
    }
    return alive
  }

  stats(): { size: number; hits: number; misses: number } {
    return { size: this.store.size, hits: this.hitCount, misses: this.missCount }
  }

  getEntry<T>(key: string): { value: T; timestamp: number; ttlMs: number } | undefined {
    const entry = this.store.get(key)
    if (!entry) return undefined
    if (Date.now() - entry.timestamp > entry.ttlMs) {
      this.store.delete(key)
      return undefined
    }
    return { value: entry.value as T, timestamp: entry.timestamp, ttlMs: entry.ttlMs }
  }

  /* ── Convenience wrappers ── */
  balanceKey(address: string): string {
    return `bal:${address}`
  }

  getBalance(address: string): string | undefined {
    return this.get<string>(this.balanceKey(address))
  }

  setBalance(address: string, balanceNano: string, ttlMs = 30000): void {
    this.set(this.balanceKey(address), balanceNano, ttlMs)
  }

  metadataKey(tokenAddress: string): string {
    return `meta:${tokenAddress}`
  }

  getMetadata<T>(tokenAddress: string): T | undefined {
    return this.get<T>(this.metadataKey(tokenAddress))
  }

  setMetadata<T>(tokenAddress: string, meta: T, ttlMs = 300000): void {
    this.set(this.metadataKey(tokenAddress), meta, ttlMs)
  }

  quoteKey(pair: string): string {
    return `quote:${pair}`
  }

  getQuote<T>(pair: string): T | undefined {
    return this.get<T>(this.quoteKey(pair))
  }

  setQuote<T>(pair: string, quote: T, ttlMs = 10000): void {
    this.set(this.quoteKey(pair), quote, ttlMs)
  }
}
