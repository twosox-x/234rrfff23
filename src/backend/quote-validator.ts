/* ─────────────────────────────────────────────────────────────
   QuoteValidator
   - Validates quote freshness, slippage bounds, liquidity
   - Provides warnings for risky conditions
   - Estimates outputs with slippage applied locally
   ───────────────────────────────────────────────────────────── */

import type { CachedQuote } from './quote-cache'

export interface ValidationResult {
  valid: boolean
  warnings: string[]
  errors: string[]
}

export interface SlippageEstimate {
  minAmountOut: string
  maxAmountOut: string
  expectedAmountOut: string
  slippagePct: number
}

export interface FeeEstimate {
  networkFee: string
  dexFee: string
  totalFee: string
}

export interface LiquidityWarning {
  severity: 'low' | 'medium' | 'high'
  message: string
}

export class QuoteValidator {
  private readonly maxQuoteAgeMs = 30000
  private readonly minLiquidity = '100000000000' // 100 TON in nano

  validate(quote: CachedQuote): ValidationResult {
    const warnings: string[] = []
    const errors: string[] = []

    // Check expiration
    if (Date.now() > quote.expiresAt) {
      errors.push(`Quote expired ${Date.now() - quote.expiresAt}ms ago`)
    } else if (Date.now() - quote.timestamp > this.maxQuoteAgeMs) {
      warnings.push('Quote is stale (>30s old), price may have shifted')
    }

    // Check price impact
    const impact = parseFloat(quote.priceImpact)
    if (impact > 3.0) {
      errors.push(`Price impact too high: ${impact}%`)
    } else if (impact > 1.0) {
      warnings.push(`High price impact: ${impact}%`)
    }

    // Check liquidity
    const liq = BigInt(quote.liquidity || '0')
    if (liq < BigInt(this.minLiquidity)) {
      warnings.push('Low liquidity pool — slippage may exceed estimate')
    }

    return {
      valid: errors.length === 0,
      warnings,
      errors,
    }
  }

  estimateWithSlippage(quote: CachedQuote, customSlippagePct?: number): SlippageEstimate {
    const slippage = customSlippagePct ?? 0.5
    const amountOut = BigInt(quote.amountOut)
    const slippageBps = BigInt(Math.round(slippage * 100))
    const min = (amountOut * (BigInt(10000) - slippageBps)) / BigInt(10000)
    const max = (amountOut * (BigInt(10000) + slippageBps)) / BigInt(10000)
    return {
      minAmountOut: min.toString(),
      maxAmountOut: max.toString(),
      expectedAmountOut: quote.amountOut,
      slippagePct: slippage,
    }
  }

  estimateFees(quote: CachedQuote): FeeEstimate {
    // TON network fee ~0.005 TON, DEX fee ~0.25%
    const amountIn = BigInt(quote.amountIn)
    const dexFee = amountIn / BigInt(400) // 0.25%
    const networkFee = BigInt('5000000') // 0.005 TON in nano
    return {
      networkFee: networkFee.toString(),
      dexFee: dexFee.toString(),
      totalFee: (dexFee + networkFee).toString(),
    }
  }

  checkLiquidity(quote: CachedQuote): LiquidityWarning | undefined {
    const liq = BigInt(quote.liquidity || '0')
    const amountIn = BigInt(quote.amountIn)
    if (liq === BigInt(0)) {
      return { severity: 'high', message: 'Unknown liquidity — proceed with caution' }
    }
    // If trade > 5% of pool liquidity, flag it
    if (amountIn * BigInt(20) > liq) {
      return { severity: 'high', message: 'Trade size exceeds 5% of pool liquidity' }
    }
    if (amountIn * BigInt(50) > liq) {
      return { severity: 'medium', message: 'Trade size exceeds 2% of pool liquidity' }
    }
    return undefined
  }

  isFresh(quote: CachedQuote, maxAgeMs = 15000): boolean {
    return Date.now() - quote.timestamp <= maxAgeMs
  }
}
