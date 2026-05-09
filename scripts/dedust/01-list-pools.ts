/* ─────────────────────────────────────────────────────────────
   01-list-pools.ts
   
   PURPOSE:
   Use the official DeDust HTTP API (via DeDustClient from @dedust/sdk)
   to list all pools, filter for TON/native pools, and display pool details.
   
   ASSUMPTIONS (from @dedust/sdk docs):
   - DeDustClient.getPools() calls GET https://api.dedust.io/v2/pools
   - Returns PoolData[] with: address, type, tradeFee, assets, reserves, stats
   - TON is represented as AssetRef with type: 'native'
   - Jettons are represented as AssetRef with type: 'jetton' + address field
   
   DOCS REF: @dedust/sdk/dist/api/DeDustClient.d.ts
   ───────────────────────────────────────────────────────────── */

import { DeDustClient, MAINNET_API_URL } from '@dedust/sdk'

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗')
  console.log('║  01-list-pools.ts — DeDust Pool Listing via SDK              ║')
  console.log('╚══════════════════════════════════════════════════════════════╝')
  console.log(`  API Endpoint: ${MAINNET_API_URL}`)
  console.log()

  const client = new DeDustClient({ endpointUrl: MAINNET_API_URL })

  try {
    console.log('Fetching pools from DeDust API...')
    const pools = await client.getPools()
    console.log(`✅ Fetched ${pools.length} total pools\n`)

    // Filter pools that contain TON (native asset)
    const tonPools = pools.filter((pool) =>
      pool.assets.some((asset) => asset.type === 'native')
    )

    console.log(`Found ${tonPools.length} pools containing TON/native asset:`)
    console.log('─'.repeat(80))

    // Show first 10 TON pools with full details
    for (const pool of tonPools.slice(0, 10)) {
      const tonAsset = pool.assets.find((a) => a.type === 'native')
      const otherAsset = pool.assets.find((a) => a.type !== 'native')

      console.log(`\nPool Address: ${pool.address}`)
      console.log(`  Type:        ${pool.type}`)
      console.log(`  Trade Fee:   ${pool.tradeFee}%`)
      console.log(`  Total Supply: ${pool.totalSupply}`)
      console.log(`  Last Price:  ${pool.lastPrice ?? 'N/A'}`)
      console.log(`  Reserves:    [${pool.reserves.join(', ')}]`)
      console.log(`  Assets:`)
      for (let i = 0; i < 2; i++) {
        const asset = pool.assets[i]
        const addr = asset.type === 'jetton' ? ` — ${asset.address}` : ''
        console.log(`    [${i}] ${asset.type}${addr}`)
        console.log(`         Metadata: ${asset.metadata ? JSON.stringify(asset.metadata) : 'null'}`)
      }
      console.log(`  Stats:`)
      console.log(`    Fees:   [${pool.stats.fees.join(', ')}]`)
      console.log(`    Volume: [${pool.stats.volume.join(', ')}]`)
    }

    if (tonPools.length > 10) {
      console.log(`\n... and ${tonPools.length - 10} more TON pools`)
    }

    // Find one specific well-known pool for later tests
    console.log('\n' + '─'.repeat(80))
    console.log('Looking for a specific pool with known metadata...')

    const knownPool = tonPools.find(
      (p) => p.assets.some((a) => a.metadata?.symbol && a.type === 'jetton')
    )

    if (knownPool) {
      const jettonAsset = knownPool.assets.find((a) => a.type === 'jetton')
      console.log(`✅ Found pool with known token:`)
      console.log(`   Pool:    ${knownPool.address}`)
      console.log(`   Token:   ${jettonAsset?.metadata?.symbol} (${jettonAsset?.address})`)
      console.log(`   Reserves: [${knownPool.reserves.join(', ')}]`)
    } else {
      console.log('⚠️  No pool with metadata found in first batch')
    }

    console.log('\n✅ Script completed successfully')
  } catch (err) {
    console.log('\n❌ FAILED')
    console.log(`Error: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

main()
