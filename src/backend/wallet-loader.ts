/* ─────────────────────────────────────────────────────────────
   Wallet Execution Loader
   - Decrypts mnemonic temporarily for signing
   - Never stores decrypted secrets globally
   - Clears sensitive buffers immediately after use
   - Supports generated W5R1 wallets
   ───────────────────────────────────────────────────────────── */

import { mnemonicToWalletKey } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton'
import { decryptSecret } from '../lib/vault'
import type { EncryptedMnemonic } from './types'

export interface LoadedWallet {
  walletContract: WalletContractV5R1
  address: string
  publicKey: string
  secretKey: Buffer /* sensitive — caller must zero when done */
}

export async function loadWalletForExecution(
  encryptedMnemonic: EncryptedMnemonic,
  vaultPassword: string
): Promise<LoadedWallet> {
  let decrypted: Uint8Array | undefined
  let words: string[] = []

  try {
    decrypted = await decryptSecret(encryptedMnemonic, vaultPassword)
    const mnemonic = new TextDecoder().decode(decrypted)
    words = mnemonic.trim().split(/\s+/)

    const keyPair = await mnemonicToWalletKey(words)
    const walletContract = WalletContractV5R1.create({ publicKey: keyPair.publicKey })
    const address = walletContract.address.toString({ urlSafe: true, bounceable: false })
    const publicKey = Buffer.from(keyPair.publicKey).toString('hex')

    return {
      walletContract,
      address,
      publicKey,
      secretKey: Buffer.from(keyPair.secretKey),
    }
  } catch (err) {
    throw new Error(
      `Failed to load wallet for execution: ${err instanceof Error ? err.message : String(err)}`
    )
  } finally {
    // Clear sensitive data from memory
    words.length = 0
    if (decrypted) {
      decrypted.fill(0)
    }
  }
}

export function clearWalletSecrets(wallet: LoadedWallet): void {
  wallet.secretKey.fill(0)
}
