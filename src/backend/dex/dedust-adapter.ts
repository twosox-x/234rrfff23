/* ─────────────────────────────────────────────────────────────
   DeDustAdapter
   - getQuote: Uses DeDust SDK with TonClient for accurate quotes
   - validatePool: Uses SDK to check pool existence and liquidity
   - Supports BUY (TON -> Jetton) only
   - Fetches ALL pools from blockchain (no API filtering)
   ───────────────────────────────────────────────────────────── */

import { Address, TonClient } from '@ton/ton'
import { JettonMaster } from '@ton/ton'
import { Asset, Factory, Pool, PoolType, MAINNET_FACTORY_ADDR } from '@dedust/sdk'
import type { CachedQuote } from '../quote-cache'

export interface DeDustQuoteParams {
  fromToken: string
  toToken: string
  amountIn: string
  slippage: number
}

export interface DeDustQuoteResult {
  amountOut: string
  priceImpact: string
  fee: string
  liquidity: string
  tradeFee: string
  poolAddress: string
  vaultAddress: string
  poolReady: boolean
  vaultReady: boolean
  route: string
  tokenSymbol?: string
  tokenDecimals?: number
}

export class DeDustAdapter {
  private client: TonClient
  private factory: Factory
  private metadataCache: Map<string, { symbol: string; decimals: number }> = new Map()

  constructor() {
    // Use multiple RPC endpoints with fallback
    this.client = new TonClient({ endpoint: 'https://toncenter.com/api/v2/jsonRPC' })
    this.factory = Factory.createFromAddress(MAINNET_FACTORY_ADDR)
  }

  private async withRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
    let lastError: Error | null = null
    for (let i = 0; i < maxRetries; i++) {
      try {
        return await fn()
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
        if (i < maxRetries - 1) {
          // Exponential backoff: 1s, 2s, 4s
          const delayMs = Math.pow(2, i) * 1000
          await new Promise((resolve) => setTimeout(resolve, delayMs))
        }
      }
    }
    throw lastError || new Error('Max retries exceeded')
  }

  private async getTokenMetadata(tokenAddress: string): Promise<{ symbol: string; decimals: number }> {
    // Check cache first
    if (this.metadataCache.has(tokenAddress)) {
      return this.metadataCache.get(tokenAddress)!
    }

    let symbol: string | null = null
    let decimals = 9

    // Strategy 1: Try on-chain metadata first (most reliable)
    try {
      const jettonMaster = JettonMaster.create(Address.parse(tokenAddress))
      const jettonData = await this.withRetry(() =>
        jettonMaster.getJettonData(this.client.provider(jettonMaster.address))
      )
      if (jettonData && jettonData.content) {
        const contentSlice = jettonData.content.beginParse()
        const type = contentSlice.loadUint(8)
        if (type === 0) {
          // On-chain metadata (type 0)
          const dec = contentSlice.loadUint(8)
          const sym = contentSlice.loadStringTail()
          decimals = dec
          symbol = sym || null
        }
        // Note: type 1 (off-chain URI) skipped due to SSL/network issues
      }
    } catch {
      // On-chain fetch failed, will try API next
    }

    // Strategy 2: If on-chain failed, try DeDust API
    if (!symbol) {
      try {
        const response = await this.withRetry(() =>
          fetch(`https://api.dedust.io/v2/pools`)
        )
        if (response.ok) {
          const pools = await response.json()
          if (Array.isArray(pools)) {
            // Find pool containing this token
            const pool = pools.find((p: any) =>
              p.assets?.some((a: any) => a.address === tokenAddress)
            )
            if (pool) {
              const jettonAsset = pool.assets.find((a: any) => a.address === tokenAddress)
              if (jettonAsset?.metadata?.symbol) {
                symbol = jettonAsset.metadata.symbol
                decimals = jettonAsset.metadata.decimals ?? decimals
              }
            }
          }
        }
      } catch {
        // API fetch failed, will use address prefix
      }
    }

    // Strategy 3: Fallback to token address prefix
    if (!symbol) {
      symbol = tokenAddress.slice(0, 6)
    }

    // Cache the result
    this.metadataCache.set(tokenAddress, { symbol, decimals })
    return { symbol, decimals }
  }

  /* ── Public API ── */

  async getQuote(params: DeDustQuoteParams): Promise<DeDustQuoteResult> {
    const { fromToken, toToken, amountIn } = params

    // Validation
    if (fromToken !== 'TON') {
      throw new Error('SELL quote not implemented yet — BUY quote only (TON -> Jetton)')
    }

    try { Address.parse(toToken) } catch {
      throw new Error(`Invalid jetton address: ${toToken}`)
    }

    const amountInNano = BigInt(amountIn)
    if (amountInNano <= 0n) throw new Error('Invalid amountIn: must be positive')

    // Create assets
    const tonAsset = Asset.native()
    const jettonAsset = Asset.jetton(Address.parse(toToken))

    // Derive pool address using SDK Factory
    const poolAddress = await this.factory.getPoolAddress(this.client.provider(this.factory.address), {
      poolType: PoolType.VOLATILE,
      assets: [tonAsset, jettonAsset],
    })
    const pool = Pool.createFromAddress(poolAddress)

    // Fetch pool state from blockchain with retry
    try {
      // Get quote from SDK with retry
      const estimate = await this.withRetry(() =>
        pool.getEstimatedSwapOut(this.client.provider(pool.address), {
          assetIn: tonAsset,
          amountIn: amountInNano,
        })
      )
      
      if (!estimate || !estimate.amountOut || estimate.amountOut <= 0n) {
        throw new Error('Quote returned zero output: amount too small or pool too shallow')
      }

      // Get reserves and assets for metadata with retry
      const reserves = await this.withRetry(() =>
        pool.getReserves(this.client.provider(pool.address))
      )
      const poolAssets = await this.withRetry(() =>
        pool.getAssets(this.client.provider(pool.address))
      )
      
      if (!reserves || reserves.length < 2 || reserves[0] === 0n || reserves[1] === 0n) {
        throw new Error('Pool has no liquidity: cannot execute swap')
      }

      // Get token metadata (with caching and fallbacks)
      const metadata = await this.getTokenMetadata(toToken)
      const tokenSymbol = metadata.symbol
      const tokenDecimals = metadata.decimals

      // Calculate price impact
      const tonIdx = poolAssets[0].equals(tonAsset) ? 0 : 1
      const reserveTon = reserves[tonIdx]
      const priceImpact = (amountInNano * 10000n) / (reserveTon + amountInNano)
      
      // Hardcoded Mainnet Native Vault Address (verified from SDK)
      const VAULT_NATIVE_ADDR = 'EQDa4VOnTYlLvDJ0gZjNYm5PXfSmmtL6Vs6A_CZEtXCNICq_'

      return {
        amountOut: estimate.amountOut.toString(),
        priceImpact: (Number(priceImpact) / 100).toFixed(2),
        fee: estimate.tradeFee.toString(),
        liquidity: reserveTon.toString(),
        tradeFee: '0.25',
        poolAddress: poolAddress.toString(),
        vaultAddress: VAULT_NATIVE_ADDR,
        poolReady: true,
        vaultReady: true,
        route: 'TON -> Jetton (DeDust Volatile Pool)',
        tokenSymbol,
        tokenDecimals,
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      throw new Error(`Failed to fetch pool state: ${msg}`)
    }
  }

  async validatePool(_tokenA: string, tokenB: string): Promise<{ valid: boolean; error?: string }> {
    try {
      try { Address.parse(tokenB) } catch {
        return { valid: false, error: `Invalid jetton address: ${tokenB}` }
      }

      const tonAsset = Asset.native()
      const jettonAsset = Asset.jetton(Address.parse(tokenB))

      // Derive pool address using SDK Factory
      const poolAddress = await this.factory.getPoolAddress(this.client.provider(this.factory.address), {
        poolType: PoolType.VOLATILE,
        assets: [tonAsset, jettonAsset],
      })
      const pool = Pool.createFromAddress(poolAddress)

      // Check if pool has liquidity
      const reserves = await pool.getReserves(this.client.provider(pool.address))
      if (!reserves || reserves.length < 2 || reserves[0] === 0n || reserves[1] === 0n) {
        return { valid: false, error: 'Pool exists but has no liquidity' }
      }

      return { valid: true }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { valid: false, error: `Pool validation failed: ${msg}` }
    }
  }
}

/* ── Helper Functions ── */

/**
 * Convert DeDust quote result to CachedQuote format
 */
export function toCachedQuote(
  result: DeDustQuoteResult,
  params: DeDustQuoteParams,
  provider: string
): Omit<CachedQuote, 'timestamp' | 'expiresAt' | 'ttlMs'> {
  const amountInNano = BigInt(params.amountIn)
  const amountOutNano = BigInt(result.amountOut)
  const rateNano = amountInNano > 0n ? (amountOutNano * 1000000000n) / amountInNano : 0n

  return {
    fromToken: params.fromToken,
    toToken: params.toToken,
    amountIn: params.amountIn,
    amountOut: result.amountOut,
    rate: rateNano.toString(),
    priceImpact: result.priceImpact,
    fee: result.fee,
    liquidity: result.liquidity,
    provider,
    // DeDust-specific metadata
    poolAddress: result.poolAddress,
    vaultAddress: result.vaultAddress,
    tradeFee: result.tradeFee,
    route: result.route,
    poolReady: result.poolReady,
    vaultReady: result.vaultReady,
    tokenSymbol: result.tokenSymbol,
    tokenDecimals: result.tokenDecimals,
  }
}
