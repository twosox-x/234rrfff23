/* ─────────────────────────────────────────────────────────────
   03-sdk-quote-calc.ts
   
   PURPOSE:
   Use official @dedust/sdk Pool contract methods to get a quote estimate.
   - Check if SDK Pool.getEstimatedSwapOut() works
   - Compare SDK-derived output with manual constant-product calculation
   - Clearly label both results
   
   ASSUMPTIONS (from @dedust/sdk docs):
   - Pool.getEstimatedSwapOut(provider, { assetIn, amountIn }) returns:
     { assetOut: Asset, amountOut: bigint, tradeFee: bigint }
   - This is a BLOCKCHAIN READ operation (requires TonClient provider)
   - If the pool is NOT deployed, this will throw an error
   - Manual calculation: amountOut = (reserveOut * amountInAfterFee) / (reserveIn + amountInAfterFee)
   
   IMPORTANT:
   - SDK does NOT have a direct HTTP quote endpoint
   - The only SDK quote method is contract-based (requires blockchain connection)
   - Results are ESTIMATES based on current pool state (may change before execution)
   
   DOCS REF:
   - @dedust/sdk/dist/contracts/dex/pool/Pool.d.ts (getEstimatedSwapOut)
   - @dedust/sdk/dist/contracts/dex/common/Asset.d.ts
   ───────────────────────────────────────────────────────────── */

import { Address, TonClient } from '@ton/ton'
import { Asset, Factory, PoolType, MAINNET_FACTORY_ADDR } from '@dedust/sdk'

// A well-known jetton with a DeDust pool
const TEST_JETTON = Address.parse('EQAWDyxARSl3ol2G1RMLMwepr3v6Ter5ls3jiAlheKshgg0K')
const TEST_AMOUNT = 100000000n // 0.1 TON in nano

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗')
  console.log('║  03-sdk-quote-calc.ts — SDK Quote Estimation               ║')
  console.log('╚══════════════════════════════════════════════════════════════╝')
  console.log(`  Jetton:   ${TEST_JETTON.toString()}`)
  console.log(`  Amount:   ${TEST_AMOUNT.toString()} nanoTON (0.1 TON)`)
  console.log()

  const client = new TonClient({
    endpoint: 'https://toncenter.com/api/v2/jsonRPC',
  })

  try {
    // ── Step 1: Create assets ──
    console.log('Step 1: Creating Asset objects...')
    const tonAsset = Asset.native()
    const jettonAsset = Asset.jetton(TEST_JETTON)
    console.log(`✅ Assets created`)
    console.log(`   TON:     ${tonAsset.toString()}`)
    console.log(`   Jetton:  ${jettonAsset.toString()}`)
    console.log()

    // ── Step 2: Get pool from Factory ──
    console.log('Step 2: Getting pool from Factory...')
    const factory = Factory.createFromAddress(MAINNET_FACTORY_ADDR)
    const pool = await factory.getPool(client.provider(factory.address), PoolType.VOLATILE, [
      tonAsset,
      jettonAsset,
    ])
    console.log(`✅ Pool address: ${pool.address.toString()}`)
    console.log()

    // ── Step 3: Try SDK getEstimatedSwapOut ──
    console.log('Step 3: Calling Pool.getEstimatedSwapOut() via SDK...')
    console.log('   (This reads pool state from blockchain)')
    
    let sdkResult: { amountOut: bigint; tradeFee: bigint } | null = null
    try {
      const estimate = await pool.getEstimatedSwapOut(client.provider(pool.address), {
        assetIn: tonAsset,
        amountIn: TEST_AMOUNT,
      })
      sdkResult = {
        amountOut: estimate.amountOut,
        tradeFee: estimate.tradeFee,
      }
      console.log(`✅ SDK ESTIMATE:`)
      console.log(`   Amount Out:   ${estimate.amountOut.toString()} jetton units`)
      console.log(`   Trade Fee:    ${estimate.tradeFee.toString()} nanoTON`)
      console.log(`   Asset Out:    ${estimate.assetOut.toString()}`)
    } catch (err) {
      console.log(`❌ SDK getEstimatedSwapOut FAILED:`)
      console.log(`   ${err instanceof Error ? err.message : String(err)}`)
      console.log('   (Pool may not be deployed or not ready)')
    }
    console.log()

    // ── Step 4: Manual calculation from pool reserves ──
    console.log('Step 4: Manual calculation from pool reserves...')
    console.log('   (This is an INDEPENDENT ESTIMATE for comparison)')

    let manualResult: { amountOut: bigint; priceImpact: string } | null = null
    try {
      const reserves = await pool.getReserves(client.provider(pool.address))
      const tradeFee = await pool.getTradeFee(client.provider(pool.address))
      
      console.log(`   Pool Reserves: [${reserves[0].toString()}, ${reserves[1].toString()}]`)
      console.log(`   Trade Fee:     ${tradeFee}`)

      // Determine which reserve is TON and which is jetton
      const poolAssets = await pool.getAssets(client.provider(pool.address))
      const tonIdx = poolAssets[0].equals(tonAsset) ? 0 : 1
      const jettonIdx = tonIdx === 0 ? 1 : 0

      const reserveTon = reserves[tonIdx]
      const reserveJetton = reserves[jettonIdx]

      // Apply fee
      const feeMultiplier = 10000n - BigInt(Math.round(tradeFee * 10000))
      const amountInAfterFee = (TEST_AMOUNT * feeMultiplier) / 10000n
      // Constant product formula
      const amountOut = (reserveJetton * amountInAfterFee) / (reserveTon + amountInAfterFee)
      const priceImpact = (amountInAfterFee * 10000n) / (reserveTon + amountInAfterFee)

      manualResult = {
        amountOut,
        priceImpact: (Number(priceImpact) / 100).toFixed(2),
      }

      console.log(`✅ MANUAL ESTIMATE:`)
      console.log(`   Amount Out:    ${amountOut.toString()} jetton units`)
      console.log(`   Price Impact:  ${manualResult.priceImpact}%`)
      console.log(`   TON Reserve:   ${reserveTon.toString()}`)
      console.log(`   Jetton Reserve: ${reserveJetton.toString()}`)
    } catch (err) {
      console.log(`❌ Manual calculation FAILED:`)
      console.log(`   ${err instanceof Error ? err.message : String(err)}`)
    }
    console.log()

    // ── Step 5: Compare results ──
    console.log('Step 5: Comparison:')
    console.log('─'.repeat(60))
    if (sdkResult && manualResult) {
      const diff = sdkResult.amountOut > manualResult.amountOut
        ? sdkResult.amountOut - manualResult.amountOut
        : manualResult.amountOut - sdkResult.amountOut
      console.log(`   SDK Amount Out:     ${sdkResult.amountOut.toString()}`)
      console.log(`   Manual Amount Out:  ${manualResult.amountOut.toString()}`)
      console.log(`   Difference:         ${diff.toString()}`)
      console.log(`   Match:              ${diff === 0n ? '✅ EXACT' : '⚠️  DIFFERS (expected due to rounding)'}`)
    } else if (sdkResult) {
      console.log(`   Only SDK result available`)
    } else if (manualResult) {
      console.log(`   Only manual result available`)
    } else {
      console.log(`   ❌ No results available`)
    }
    console.log('─'.repeat(60))
    console.log()

    console.log('✅ Script completed successfully')
    console.log()
    console.log('NOTE: Both results are ESTIMATES based on current pool state.')
    console.log('      Actual swap output may differ at execution time.')
  } catch (err) {
    console.log('\n❌ FAILED')
    console.log(`Error: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

main()
