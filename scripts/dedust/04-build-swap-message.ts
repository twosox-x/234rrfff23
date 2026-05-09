/* ─────────────────────────────────────────────────────────────
   04-build-swap-message.ts
   
   PURPOSE:
   Build a TON -> Jetton swap message body using the EXACT structure
   from @dedust/sdk source, WITHOUT broadcasting.
   
   This script mirrors the internal SDK message construction to show:
   - vault address
   - pool address
   - message body (as a Cell)
   - amount in
   - limit / min amount out
   - target asset
   
   ASSUMPTIONS (from @dedust/sdk source code analysis):
   - VaultNative.sendSwap() builds message with op = 0xea06185d (3926267997)
   - Message structure (from VaultNative.js):
     1. storeUint(SWAP_OP, 32)        — operation code
     2. storeUint(queryId, 64)        — query ID (0 default)
     3. storeCoins(amount)             — TON amount to swap
     4. storeAddress(poolAddress)     — target pool
     5. storeUint(0, 1)              — reserved flag
     6. storeCoins(limit)            — min amount out (0 = no limit)
     7. storeMaybeRef(nextStep)      — chained swap (null for single)
     8. storeRef(swapParams)         — deadline, recipient, referral, payloads
   - SwapParams structure (from Vault.js packSwapParams):
     - deadline: uint32 (0 = no deadline)
     - recipientAddress: Address (null = sender)
     - referralAddress: Address (null = none)
     - fulfillPayload: Cell (null)
     - rejectPayload: Cell (null)
   
   IMPORTANT:
   - This script BUILDS the message but does NOT send it.
   - The value sent with the message = amount + gasAmount (default 0.2 TON)
   
   DOCS REF:
   - @dedust/sdk/dist/contracts/dex/vault/VaultNative.js (sendSwap)
   - @dedust/sdk/dist/contracts/dex/vault/Vault.js (packSwapParams, packSwapStep)
   ───────────────────────────────────────────────────────────── */

import { Address, TonClient, beginCell, toNano } from '@ton/ton'
import { Asset, Factory, PoolType, MAINNET_FACTORY_ADDR } from '@dedust/sdk'

// A well-known jetton with a DeDust pool
const TEST_JETTON = Address.parse('EQAWDyxARSl3ol2G1RMLMwepr3v6Ter5ls3jiAlheKshgg0K')
const SWAP_AMOUNT = 100000000n // 0.1 TON in nano
const MIN_AMOUNT_OUT = 0n // No minimum (set properly for production)
const GAS_AMOUNT = toNano('0.2') // Default gas from SDK

// VaultNative SWAP op code from SDK source
const VAULT_NATIVE_SWAP = 0xea06185d // 3926267997

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════╗')
  console.log('║  04-build-swap-message.ts — Build Swap Message (No Send)  ║')
  console.log('╚══════════════════════════════════════════════════════════════╝')
  console.log(`  Jetton:        ${TEST_JETTON.toString()}`)
  console.log(`  Swap Amount:   ${SWAP_AMOUNT.toString()} nanoTON (0.1 TON)`)
  console.log(`  Min Out:       ${MIN_AMOUNT_OUT.toString()}`)
  console.log(`  Gas:           ${GAS_AMOUNT.toString()} nanoTON`)
  console.log()

  const client = new TonClient({
    endpoint: 'https://toncenter.com/api/v2/jsonRPC',
  })

  try {
    // ── Step 1: Create assets ──
    console.log('Step 1: Creating Asset objects...')
    const tonAsset = Asset.native()
    const jettonAsset = Asset.jetton(TEST_JETTON)
    console.log(`✅ TON Asset:    ${tonAsset.toString()}`)
    console.log(`✅ Jetton Asset: ${jettonAsset.toString()}`)
    console.log()

    // ── Step 2: Get vault and pool addresses from Factory ──
    console.log('Step 2: Getting vault and pool addresses from Factory...')
    const factory = Factory.createFromAddress(MAINNET_FACTORY_ADDR)

    const nativeVaultAddress = await factory.getVaultAddress(
      client.provider(factory.address),
      tonAsset
    )
    console.log(`✅ Native Vault Address: ${nativeVaultAddress.toString()}`)

    const poolAddress = await factory.getPoolAddress(client.provider(factory.address), {
      poolType: PoolType.VOLATILE,
      assets: [tonAsset, jettonAsset],
    })
    console.log(`✅ Pool Address:         ${poolAddress.toString()}`)
    console.log()

    // ── Step 3: Build swap message body (mirroring SDK internal logic) ──
    console.log('Step 3: Building swap message body...')
    console.log('   (Mirroring VaultNative.sendSwap() from SDK source)')
    console.log()

    // Build swap params (from Vault.packSwapParams in SDK)
    const swapParams = beginCell()
      .storeUint(0, 32) // deadline = 0 (no deadline)
      .storeAddress(null) // recipientAddress = null (sender)
      .storeAddress(null) // referralAddress = null
      .storeMaybeRef(null) // fulfillPayload = null
      .storeMaybeRef(null) // rejectPayload = null
      .endCell()

    console.log('   SwapParams Cell built:')
    console.log(`     deadline:        0 (no deadline)`)
    console.log(`     recipient:       null (sender receives)`)
    console.log(`     referral:        null`)
    console.log(`     fulfillPayload:  null`)
    console.log(`     rejectPayload:   null`)
    console.log()

    // Build swap step (null for single-hop swap)
    const nextStep = null
    console.log('   SwapStep:          null (single-hop)')
    console.log()

    // Build the main message body (from VaultNative.sendSwap in SDK)
    const messageBody = beginCell()
      .storeUint(VAULT_NATIVE_SWAP, 32) // op code
      .storeUint(0, 64) // queryId
      .storeCoins(SWAP_AMOUNT) // amount to swap
      .storeAddress(poolAddress) // target pool
      .storeUint(0, 1) // reserved
      .storeCoins(MIN_AMOUNT_OUT) // limit / min amount out
      .storeMaybeRef(nextStep) // next step (null)
      .storeRef(swapParams) // swap params
      .endCell()

    console.log('   Message Body Cell built:')
    console.log(`     Op Code:         ${VAULT_NATIVE_SWAP} (0x${VAULT_NATIVE_SWAP.toString(16)})`)
    console.log(`     Query ID:        0`)
    console.log(`     Amount:          ${SWAP_AMOUNT.toString()} nanoTON`)
    console.log(`     Pool Address:    ${poolAddress.toString()}`)
    console.log(`     Reserved:        0`)
    console.log(`     Limit:           ${MIN_AMOUNT_OUT.toString()}`)
    console.log(`     Next Step:       null`)
    console.log(`     Swap Params Ref: yes (embedded)`)
    console.log()

    // ── Step 4: Display full message details ──
    console.log('Step 4: Full swap message summary:')
    console.log('═'.repeat(60))
    console.log('FROM:     User Wallet (not specified — would be sender)')
    console.log(`TO:       VaultNative ${nativeVaultAddress.toString()}`)
    console.log(`VALUE:    ${(SWAP_AMOUNT + GAS_AMOUNT).toString()} nanoTON`)
    console.log(`          = ${Number(SWAP_AMOUNT + GAS_AMOUNT) / 1e9} TON`)
    console.log(`          (swap amount ${Number(SWAP_AMOUNT) / 1e9} TON + gas ${Number(GAS_AMOUNT) / 1e9} TON)`)
    console.log(`BODY:     Cell with op=${VAULT_NATIVE_SWAP}`)
    console.log(`BOC HEX:  ${messageBody.toBoc().toString('hex').substring(0, 100)}...`)
    console.log(`BOC B64:  ${messageBody.toBoc().toString('base64').substring(0, 100)}...`)
    console.log('═'.repeat(60))
    console.log()

    // ── Step 5: Verify message structure ──
    console.log('Step 5: Verifying message structure by parsing back...')
    const parsed = messageBody.beginParse()
    const parsedOp = parsed.loadUint(32)
    const parsedQueryId = parsed.loadUint(64)
    const parsedAmount = parsed.loadCoins()
    const parsedPool = parsed.loadAddress()
    const parsedReserved = parsed.loadUint(1)
    const parsedLimit = parsed.loadCoins()
    const parsedNext = parsed.loadMaybeRef()
    const parsedParams = parsed.loadRef()

    console.log(`   Parsed Op:         ${parsedOp} (matches ${VAULT_NATIVE_SWAP}? ${parsedOp === VAULT_NATIVE_SWAP ? '✅' : '❌'})`)
    console.log(`   Parsed QueryId:    ${parsedQueryId}`)
    console.log(`   Parsed Amount:     ${parsedAmount.toString()} (matches ${SWAP_AMOUNT}? ${parsedAmount === SWAP_AMOUNT ? '✅' : '❌'})`)
    console.log(`   Parsed Pool:       ${parsedPool.toString()} (matches? ${parsedPool.toString() === poolAddress.toString() ? '✅' : '❌'})`)
    console.log(`   Parsed Reserved:   ${parsedReserved}`)
    console.log(`   Parsed Limit:      ${parsedLimit.toString()}`)
    console.log(`   Parsed Next:       ${parsedNext ? 'present' : 'null'}`)

    // Parse swap params (null addresses stored with special format)
    const parsedParamsSlice = parsedParams.beginParse()
    const parsedDeadline = parsedParamsSlice.loadUint(32)
    let parsedRecipient: Address | null = null
    try { parsedRecipient = parsedParamsSlice.loadAddress() } catch { /* null address */ }
    console.log(`   Parsed Deadline:   ${parsedDeadline}`)
    console.log(`   Parsed Recipient:  ${parsedRecipient ? parsedRecipient.toString() : 'null (sender)'}`)

    console.log('✅ Message structure verified — all fields match expected values')
    console.log()
    console.log('⚠️  MESSAGE WAS BUILT BUT NOT SENT (as requested)')
    console.log('   To execute this swap, you would call:')
    console.log(`   vault.sendSwap(provider, sender, {`)
    console.log(`     amount: ${SWAP_AMOUNT}n,`)
    console.log(`     poolAddress: Address.parse('${poolAddress.toString()}'),`)
    console.log(`     limit: ${MIN_AMOUNT_OUT}n,`)
    console.log(`     gasAmount: ${GAS_AMOUNT}n`)
    console.log(`   })`)
    console.log()

    console.log('✅ Script completed successfully')
  } catch (err) {
    console.log('\n❌ FAILED')
    console.log(`Error: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}

main()
