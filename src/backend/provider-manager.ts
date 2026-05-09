/* ─────────────────────────────────────────────────────────────
   ProviderManager
   - Provider registration (TonAPI, TON Center, extensible)
   - Request queueing with concurrency limits per provider
   - Retry logic with exponential backoff
   - Timeout handling per request
   - Response caching (request, balance, metadata)
   - Provider status monitoring
   - All blockchain traffic controlled by backend
   ───────────────────────────────────────────────────────────── */

import type { ProviderConfig } from './types'
import { CacheManager } from './cache-manager'

/* ── Types ── */

export interface ProviderCredentials {
  apiKey: string
  testnet: boolean
}

export interface ProviderStatus {
  name: string
  healthy: boolean
  lastError?: string
  lastSuccessAt?: number
  requestCount: number
  failureCount: number
  avgResponseMs: number
}

export interface RequestOptions {
  priority?: number
  timeoutMs?: number
  skipCache?: boolean
  retries?: number
  ttlMs?: number
}

interface QueuedRequest {
  execute: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  priority: number
  timeoutMs: number
}

interface ProviderAdapter {
  name: string
  getBaseUrl(testnet: boolean): string
  buildHeaders(credentials: ProviderCredentials): Record<string, string>
}

/* ── Adapters ── */

const tonCenterAdapter: ProviderAdapter = {
  name: 'toncenter',
  getBaseUrl(testnet) {
    return testnet ? 'https://testnet.toncenter.com/api/v2' : 'https://toncenter.com/api/v2'
  },
  buildHeaders(credentials) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (credentials.apiKey) headers['X-Api-Key'] = credentials.apiKey
    return headers
  },
}

const tonApiAdapter: ProviderAdapter = {
  name: 'tonapi',
  getBaseUrl(testnet) {
    return testnet ? 'https://testnet.tonapi.io/v2' : 'https://tonapi.io/v2'
  },
  buildHeaders(credentials) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (credentials.apiKey) headers['Authorization'] = `Bearer ${credentials.apiKey}`
    return headers
  },
}

/* ── Provider Interface ── */

export interface IProvider {
  getBalance(address: string): Promise<string>
  getJettonBalance(owner: string, jettonMaster: string): Promise<string>
  getTransactions(address: string, limit?: number): Promise<unknown[]>
  sendBoc(boc: string): Promise<{ txHash?: string; error?: string }>
  getSeqno(address: string): Promise<number>
  getQuote(fromToken: string, toToken: string, amount: string): Promise<unknown>
}

/* ── Manager ── */

export class ProviderManager implements IProvider {
  private credentials: ProviderCredentials
  private cache: CacheManager
  private queue: QueuedRequest[] = []
  private running = 0
  private maxConcurrency: number
  private requestDelayMs: number
  private readonly defaultTimeoutMs = 15000
  private readonly maxRetries = 3
  private readonly baseBackoffMs = 500
  private status: ProviderStatus
  private adapter: ProviderAdapter

  constructor(config: ProviderConfig, cache: CacheManager) {
    this.credentials = { apiKey: config.apiKey, testnet: config.testnet }
    this.cache = cache
    this.adapter = config.provider === 'tonapi' ? tonApiAdapter : tonCenterAdapter
    this.maxConcurrency = config.provider === 'tonapi' ? 5 : 3
    this.requestDelayMs = config.provider === 'tonapi' ? 200 : 400
    this.status = {
      name: this.adapter.name,
      healthy: true,
      requestCount: 0,
      failureCount: 0,
      avgResponseMs: 0,
    }
  }

  /* ── Config ── */

  setConfig(config: ProviderConfig) {
    this.credentials = { apiKey: config.apiKey, testnet: config.testnet }
    this.adapter = config.provider === 'tonapi' ? tonApiAdapter : tonCenterAdapter
    this.maxConcurrency = config.provider === 'tonapi' ? 5 : 3
    this.requestDelayMs = config.provider === 'tonapi' ? 200 : 400
    this.status.name = this.adapter.name
  }

  getConfig(): ProviderConfig {
    return {
      provider: this.adapter.name as 'toncenter' | 'tonapi',
      apiKey: this.credentials.apiKey,
      testnet: this.credentials.testnet,
    }
  }

  getStatus(): ProviderStatus {
    return { ...this.status }
  }

  /* ── Caching helpers ── */

  private cacheKey(method: string, params: string): string {
    return `${this.adapter.name}:${method}:${params}`
  }

  private getCached<T>(key: string): T | undefined {
    return this.cache.get<T>(key)
  }

  private setCached<T>(key: string, value: T, ttlMs: number): void {
    this.cache.set(key, value, ttlMs)
  }

  /* ── IProvider implementation ── */

  async getBalance(address: string): Promise<string> {
    const cacheKey = this.cacheKey('balance', `${this.credentials.testnet}:${address}`)
    const cached = this.getCached<string>(cacheKey)
    if (cached) return cached

    const result = await this.enqueue(() => this._getBalance(address), { priority: 1 })
    this.setCached(cacheKey, result, 15000) // 15s TTL
    this.cache.setBalance(address, result) // also store in unified cache
    return result
  }

  async getJettonBalance(owner: string, jettonMaster: string): Promise<string> {
    const cacheKey = this.cacheKey('jetton', `${this.credentials.testnet}:${owner}:${jettonMaster}`)
    const cached = this.getCached<string>(cacheKey)
    if (cached) return cached

    const result = await this.enqueue(() => this._getJettonBalance(owner, jettonMaster), { priority: 1 })
    this.setCached(cacheKey, result, 15000)
    return result
  }

  async getTransactions(address: string, limit = 10): Promise<unknown[]> {
    return this.enqueue(() => this._getTransactions(address, limit), { priority: 2, skipCache: true })
  }

  async sendBoc(boc: string): Promise<{ txHash?: string; error?: string }> {
    return this.enqueue(() => this._sendBoc(boc), { priority: 3, timeoutMs: 30000, skipCache: true })
  }

  async getSeqno(address: string): Promise<number> {
    const cacheKey = this.cacheKey('seqno', `${this.credentials.testnet}:${address}`)
    const cached = this.getCached<number>(cacheKey)
    if (cached !== undefined) return cached
    const result = await this.enqueue(() => this._getSeqno(address), { priority: 1 })
    this.setCached(cacheKey, result, 5000)
    return result
  }

  async getBalances(addresses: string[]): Promise<Map<string, string>> {
    const results = new Map<string, string>()
    const toFetch: string[] = []
    for (const addr of addresses) {
      const cached = this.cache.getBalance(addr)
      if (cached) results.set(addr, cached)
      else toFetch.push(addr)
    }
    if (toFetch.length === 0) return results
    for (const addr of toFetch) {
      const bal = await this.getBalance(addr)
      results.set(addr, bal)
    }
    return results
  }

  async testConnection(): Promise<{ success: boolean; latencyMs: number; error?: string }> {
    const start = Date.now()
    try {
      if (this.adapter.name === 'toncenter') {
        const base = tonCenterAdapter.getBaseUrl(this.credentials.testnet)
        await this.httpPost(`${base}/jsonRPC`, {
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'getMasterchainInfo',
          params: {},
        })
      } else {
        const base = tonApiAdapter.getBaseUrl(this.credentials.testnet)
        await this.httpGet(`${base}/blockchain/masterchain-head`)
      }
      return { success: true, latencyMs: Date.now() - start }
    } catch (err) {
      return {
        success: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async getQuote(fromToken: string, toToken: string, amount: string): Promise<unknown> {
    const cacheKey = this.cacheKey('quote', `${fromToken}:${toToken}:${amount}`)
    const cached = this.getCached<unknown>(cacheKey)
    if (cached) return cached

    const result = await this.enqueue(() => this._getQuote(fromToken, toToken, amount), { priority: 2 })
    this.setCached(cacheKey, result, 10000) // 10s TTL for quotes
    return result
  }

  /* ── Internal RPC implementations ── */

  private async _getBalance(address: string): Promise<string> {
    if (this.adapter.name === 'toncenter') {
      const base = tonCenterAdapter.getBaseUrl(this.credentials.testnet)
      const res = await this.httpPost(`${base}/jsonRPC`, {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'getAddressInformation',
        params: { address },
      }) as { result?: { balance?: string | number } }
      return String(res.result?.balance ?? '0')
    }
    // tonapi
    const base = tonApiAdapter.getBaseUrl(this.credentials.testnet)
    const data = await this.httpGet(`${base}/accounts/${address}`) as { balance?: string | number }
    return String(data.balance ?? 0)
  }

  private async _getJettonBalance(owner: string, jettonMaster: string): Promise<string> {
    if (this.adapter.name === 'toncenter') {
      // TON Center does not have a direct jetton endpoint; return 0 for now
      return '0'
    }
    // tonapi
    const base = tonApiAdapter.getBaseUrl(this.credentials.testnet)
    const data = await this.httpGet(`${base}/accounts/${owner}/jettons/${jettonMaster}`) as { balance?: string | number }
    return String(data.balance ?? 0)
  }

  private async _getTransactions(address: string, limit: number): Promise<unknown[]> {
    if (this.adapter.name === 'toncenter') {
      const base = tonCenterAdapter.getBaseUrl(this.credentials.testnet)
      const res = await this.httpPost(`${base}/jsonRPC`, {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'getTransactions',
        params: { address, limit },
      }) as { result?: unknown[] }
      return res.result ?? []
    }
    // tonapi
    const base = tonApiAdapter.getBaseUrl(this.credentials.testnet)
    const data = await this.httpGet(`${base}/accounts/${address}/transactions?limit=${limit}`) as { transactions?: unknown[] }
    return data.transactions ?? []
  }

  private async _sendBoc(boc: string): Promise<{ txHash?: string; error?: string }> {
    try {
      if (this.adapter.name === 'toncenter') {
        const base = tonCenterAdapter.getBaseUrl(this.credentials.testnet)
        const res = await this.httpPost(`${base}/sendBocReturnHash`, { boc }) as { result?: { hash?: string }; error?: string }
        if (res.error) return { error: res.error }
        return { txHash: res.result?.hash }
      }
      // tonapi
      const base = tonApiAdapter.getBaseUrl(this.credentials.testnet)
      await this.httpPost(`${base}/blockchain/message`, { boc })
      // TonAPI does not return hash synchronously; will need confirmation polling
      return { txHash: undefined, error: 'TonAPI: hash pending confirmation poll' }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }

  private async _getSeqno(address: string): Promise<number> {
    if (this.adapter.name === 'toncenter') {
      const base = tonCenterAdapter.getBaseUrl(this.credentials.testnet)
      const res = await this.httpPost(`${base}/jsonRPC`, {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'getAddressInformation',
        params: { address },
      }) as { result?: { seqno?: number } }
      return res.result?.seqno ?? 0
    }
    // tonapi
    const base = tonApiAdapter.getBaseUrl(this.credentials.testnet)
    const data = await this.httpGet(`${base}/accounts/${address}`) as { seqno?: number }
    return data.seqno ?? 0
  }

  private async _getQuote(_fromToken: string, _toToken: string, _amount: string): Promise<unknown> {
    /*
      REAL DEX QUOTE STUB
      —————
      Integrate with STON.fi / DeDust SDK or API when ready.
    */
    throw new Error('DEX quote not yet implemented')
  }

  /* ── HTTP helpers with retry + timeout ── */

  private async httpGet(url: string): Promise<unknown> {
    return this.retryWithTimeout(() => this.rawHttp(url, 'GET'))
  }

  private async httpPost(url: string, body: unknown): Promise<unknown> {
    return this.retryWithTimeout(() => this.rawHttp(url, 'POST', body))
  }

  private async rawHttp(url: string, method: 'GET' | 'POST', body?: unknown): Promise<unknown> {
    const headers = this.adapter.buildHeaders(this.credentials)
    const start = Date.now()

    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })

    const elapsed = Date.now() - start
    this.recordResponse(elapsed, res.ok)

    if (!res.ok) {
      if (res.status === 429) throw new RateLimitError('Rate limited')
      throw new Error(`HTTP ${res.status}: ${res.statusText}`)
    }

    return res.json()
  }

  private async retryWithTimeout<T>(fn: () => Promise<T>, timeoutMs = this.defaultTimeoutMs, maxRetries = this.maxRetries): Promise<T> {
    let lastErr: Error | undefined
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          return await fn()
        } finally {
          clearTimeout(timer)
        }
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err))
        if (err instanceof RateLimitError || lastErr.message.includes('429')) {
          const backoff = this.baseBackoffMs * Math.pow(2, attempt)
          await this.delay(backoff)
        } else if (lastErr.name === 'AbortError') {
          lastErr = new Error(`Request timed out after ${timeoutMs}ms`)
          if (attempt < maxRetries - 1) await this.delay(this.baseBackoffMs)
        } else if (attempt < maxRetries - 1) {
          await this.delay(this.baseBackoffMs)
        }
      }
    }
    this.status.healthy = false
    this.status.lastError = lastErr?.message ?? 'Unknown error'
    throw lastErr ?? new Error('Request failed after retries')
  }

  private recordResponse(elapsedMs: number, success: boolean): void {
    this.status.requestCount++
    if (!success) this.status.failureCount++
    // Rolling average
    const n = this.status.requestCount
    this.status.avgResponseMs = (this.status.avgResponseMs * (n - 1) + elapsedMs) / n
    if (success) {
      this.status.healthy = true
      this.status.lastSuccessAt = Date.now()
      this.status.lastError = undefined
    }
  }

  /* ── Request queueing ── */

  private async enqueue<T>(execute: () => Promise<T>, options: RequestOptions = {}): Promise<T> {
    const { priority = 0, timeoutMs = this.defaultTimeoutMs } = options
    return new Promise((resolve, reject) => {
      const req: QueuedRequest = {
        execute: async () => execute(),
        resolve: (value) => resolve(value as T),
        reject,
        priority,
        timeoutMs,
      }
      const idx = this.queue.findIndex((r) => r.priority < priority)
      if (idx === -1) this.queue.push(req)
      else this.queue.splice(idx, 0, req)
      this.drain()
    })
  }

  private async drain(): Promise<void> {
    if (this.running >= this.maxConcurrency || this.queue.length === 0) return
    this.running++
    const req = this.queue.shift()!
    try {
      const result = await req.execute()
      req.resolve(result)
    } catch (err) {
      req.reject(err instanceof Error ? err : new Error(String(err)))
    } finally {
      this.running--
      await this.delay(this.requestDelayMs)
      this.drain()
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }
}

class RateLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RateLimitError'
  }
}
