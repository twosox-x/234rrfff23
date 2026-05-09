/* ─────────────────────────────────────────────────────────────
   02-sdk-pool-check.ts
   
   PURPOSE:
   Use official @dedust/sdk Factory contract methods to:
   1. Create Asset objects (native TON + jetton)
   2. Derive pool address from Factory
   3. Check pool readiness status
   4. Check native vault readiness
   5. Print exact addresses and status objects
   
   ASSUMPTIONS (from @dedust/sdk docs):
   - Factory.createFromAddress(MAINNET_FACTORY_ADDR) creates factory contract instance
   - Factory.getPoolAddress(provider, { poolType: PoolType.VOLATILE, assets }) returns pool address
   - Factory.getPool(provider, PoolType.VOLATILE, assets) returns Pool instance
   - Factory.getNativeVault(provider) returns VaultNative instance
   - Pool.getReadinessStatus(provider) returns ReadinessStatus enum
   - VaultNative.getReadinessStatus(provider) returns ReadinessStatus enum
   - Requires TonClient provider connected to mainnet
   
   DOCS REF:
   - @dedust/sdk/dist/contracts/dex/factory/Factory.d.ts
   - @dedust/sdk/dist/contracts/dex/pool/Pool.d.ts
   - @dedust/sdk/dist/contracts/dex/vault/VaultNative.d.ts
   - @dedust/sdk/dist/constants.d.ts
   ───────────────────────────────────────────────────────────── */

import { Address, TonClient } from '@ton/ton'
import { Asset, Factory, Pool, PoolType, ReadinessStatus, MAINNET_FACTORY_ADDR } from '@dedust/sdk'

// A well-known jetton with a DeDust pool (AquaUSD from pool listing)
const TEST_JETTON = Address.parse('EQAWDyxARSl3ol2G1RMLMwepr3v6Ter5ls3jiAlheKshgg0K')

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗')
  console.log('║  02-sdk-pool-check.ts — DeDust SDK Pool & Vault Check       ║')
  console.log('╚══════════════════════════════════════════════════════════════╝')
  console.log(`  Factory:  ${MAINNET_FACTORY_ADDR.toString()}`)
  console.log(`  Jetton:   ${TEST_JETTON.toString()}`)
  console.log()

  // Connect to mainnet via TonCenter (public endpoint)
  const client = new TonClient({
    endpoint: 'https://toncenter.com/api/v2/jsonRPC',
  })

  try {
    // ── Step 1: Create Asset objects ──
    console.log('Step 1: Creating Asset objects via SDK...')
    const tonAsset = Asset.native()
    const jettonAsset = Asset.jetton(TEST_JETTON)

    console.log(`✅ TON Asset:      ${tonAsset.toString()}`)
    console.log(`   Type:           ${tonAsset.type}`)
    console.log(`   Address:        ${tonAsset.address ?? 'N/A (native)'}`)

    console.log(`✅ Jetton Asset:   ${jettonAsset.toString()}`)
    console.log(`   Type:           ${jettonAsset.type}`)
    console.log(`   Address:        ${jettonAsset.address?.toString()}`)
    console.log(`   Equals TON?     ${jettonAsset.equals(tonAsset)}`)
    console.log()

    // ── Step 2: Create Factory contract instance ──
    console.log('Step 2: Creating Factory contract from SDK constants...')
    const factory = Factory.createFromAddress(MAINNET_FACTORY_ADDR)
    console.log(`✅ Factory created`)
    console.log(`   Address: ${factory.address.toString()}`)
    console.log()

    // ── Step 3: Derive pool address ──
    console.log('Step 3: Deriving pool address from Factory...')
    const poolAddress = await factory.getPoolAddress(client.provider(factory.address), {
      poolType: PoolType.VOLATILE,
      assets: [tonAsset, jettonAsset],
    })
    console.log(`✅ Derived Pool Address: ${poolAddress.toString()}`)
    console.log()

    // ── Step 4: Create Pool directly from derived address ──
    console.log('Step 4: Creating Pool directly from derived address...')
    const pool = Pool.createFromAddress(poolAddress)
    console.log(`✅ Pool contract created from address: ${pool.address.toString()}`)

    await delay(2000) // Rate limit protection — TonCenter public endpoint is strict
    const poolStatus = await pool.getReadinessStatus(client.provider(pool.address))
    console.log(`   Readiness Status: ${poolStatus}`)
    console.log(`   Is Ready?         ${poolStatus === ReadinessStatus.READY}`)

    if (poolStatus === ReadinessStatus.READY) {
      console.log('   ✅ Pool is ACTIVE and ready for swaps')
    } else if (poolStatus === ReadinessStatus.NOT_DEPLOYED) {
      console.log('   ⚠️  Pool does NOT EXIST (not deployed)')
    } else if (poolStatus === ReadinessStatus.NOT_READY) {
      console.log('   ⚠️  Pool exists but is NOT READY')
    }
    console.log()

    // ── Step 5: Check Native Vault readiness ──
    console.log('Step 5: Getting Native Vault and checking readiness...')
    await delay(2000)
    const nativeVault = await factory.getNativeVault(client.provider(factory.address))
    console.log(`✅ Native Vault created`)
    console.log(`   Address: ${nativeVault.address.toString()}`)

    await delay(2000)
    const vaultStatus = await nativeVault.getReadinessStatus(client.provider(nativeVault.address))
    console.log(`   Readiness Status: ${vaultStatus}`)
    console.log(`   Is Ready?         ${vaultStatus === ReadinessStatus.READY}`)

    if (vaultStatus === ReadinessStatus.READY) {
      console.log('   ✅ Native Vault is ACTIVE')
    } else {
      console.log('   ⚠️  Native Vault is NOT ready')
    }
    console.log()

    // ── Step 6: Try to get pool reserves (if ready) ──
    if (poolStatus === ReadinessStatus.READY) {
      console.log('Step 6: Fetching pool reserves (pool is ready)...')
      try {
        const reserves = await pool.getReserves(client.provider(pool.address))
        const tradeFee = await pool.getTradeFee(client.provider(pool.address))
        const poolType = await pool.getPoolType(client.provider(pool.address))
        const assets = await pool.getAssets(client.provider(pool.address))

        console.log(`✅ Pool Data:`)
        console.log(`   Reserves:   [${reserves[0].toString()}, ${reserves[1].toString()}]`)
        console.log(`   Trade Fee:  ${tradeFee}`)
        console.log(`   Pool Type:  ${poolType}`)
        console.log(`   Asset 0:    ${assets[0].toString()}`)
        console.log(`   Asset 1:    ${assets[1].toString()}`)
      } catch (err) {
        console.log(`⚠️  Could not fetch pool reserves: ${err instanceof Error ? err.message : String(err)}`)
      }
    } else {
      console.log('Step 6: SKIPPED — Pool is not ready, cannot fetch reserves')
    }

    console.log('\n✅ Script completed successfully')
  } catch (err) {
    console.log('\n❌ FAILED')
    console.log(`Error: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

main()
