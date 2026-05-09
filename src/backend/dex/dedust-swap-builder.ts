/* ─────────────────────────────────────────────────────────────
   DeDust Swap Builder
   - Builds TON -> Jetton swap payload using verified SDK path
   - Returns: vault address, amount, message body, quote data
   - Mirrors logic from scripts/dedust/04-build-swap-message.ts
   ───────────────────────────────────────────────────────────── */

import { Address, TonClient, beginCell, toNano } from '@ton/ton'
import { Asset, Factory, Pool, PoolType, MAINNET_FACTORY_ADDR } from '@dedust/sdk'

export interface DeDustSwapParams {
  jettonAddress: string
  amountInNano: bigint
  slippagePct: number
}

export interface DeDustSwapResult {
  vaultAddress: string
  amountToSend: bigint // amountIn + gas
  swapAmount: bigint // just the swap amount
  gasAmount: bigint
  messageBody: string // BOC base64
  expectedOut: bigint
  minAmountOut: bigint
  tradeFee: bigint
  poolAddress: string
  vaultNativeAddress: string
  priceImpact: string
}

// VaultNative SWAP op code from @dedust/sdk source
const VAULT_NATIVE_SWAP = 0xea06185d

export async function buildDeDustSwap(params: DeDustSwapParams): Promise<DeDustSwapResult> {
  const { jettonAddress, amountInNano, slippagePct } = params

  const client = new TonClient({
    endpoint: 'https://toncenter.com/api/v2/jsonRPC',
  })

  const factory = Factory.createFromAddress(MAINNET_FACTORY_ADDR)
  const jettonAddr = Address.parse(jettonAddress)
  const tonAsset = Asset.native()
  const jettonAsset = Asset.jetton(jettonAddr)

  // Derive pool address
  const poolAddress = await factory.getPoolAddress(
    client.provider(factory.address),
    { poolType: PoolType.VOLATILE, assets: [tonAsset, jettonAsset] }
  )

  // Create pool from address
  const pool = Pool.createFromAddress(poolAddress)

  // Get quote from SDK
  const estimate = await pool.getEstimatedSwapOut(client.provider(pool.address), {
    assetIn: tonAsset,
    amountIn: amountInNano,
  })

  // Get reserves for price impact calculation
  const reserves = await pool.getReserves(client.provider(pool.address))
  const poolAssets = await pool.getAssets(client.provider(pool.address))

  const tonIdx = poolAssets[0].equals(tonAsset) ? 0 : 1
  const reserveTon = reserves[tonIdx]

  // Calculate price impact
  const priceImpact = (amountInNano * 10000n) / (reserveTon + amountInNano)

  // Calculate minAmountOut with slippage
  const slippageMultiplier = BigInt(Math.round((100 - slippagePct) * 100))
  const minAmountOut = (estimate.amountOut * slippageMultiplier) / 10000n

  // Get native vault address
  const nativeVault = await factory.getNativeVault(client.provider(factory.address))

  // Build swap message body (mirroring VaultNative.sendSwap from SDK)
  const swapParams = beginCell()
    .storeUint(0, 32) // deadline
    .storeAddress(null) // recipient
    .storeAddress(null) // referral
    .storeMaybeRef(null) // fulfillPayload
    .storeMaybeRef(null) // rejectPayload
    .endCell()

  const messageBody = beginCell()
    .storeUint(VAULT_NATIVE_SWAP, 32)
    .storeUint(0, 64) // queryId
    .storeCoins(amountInNano)
    .storeAddress(poolAddress)
    .storeUint(0, 1) // reserved
    .storeCoins(minAmountOut)
    .storeMaybeRef(null) // next step
    .storeRef(swapParams)
    .endCell()

  const gasAmount = toNano('0.2')
  const amountToSend = amountInNano + gasAmount

  return {
    vaultAddress: nativeVault.address.toString(),
    amountToSend,
    swapAmount: amountInNano,
    gasAmount,
    messageBody: messageBody.toBoc().toString('base64'),
    expectedOut: estimate.amountOut,
    minAmountOut,
    tradeFee: estimate.tradeFee,
    poolAddress: poolAddress.toString(),
    vaultNativeAddress: nativeVault.address.toString(),
    priceImpact: (Number(priceImpact) / 100).toFixed(2),
  }
}
