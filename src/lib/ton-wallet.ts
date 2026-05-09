import { mnemonicNew, mnemonicToWalletKey } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton'

function toHex(buf: Uint8Array): string {
  return Array.from(buf).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface TonWallet {
  address: string
  publicKey: string // hex, safe to display
  mnemonic: string // 24 words — importable into TonKeeper / any TON wallet
  format: 'W5R1'
}

export async function generateTonWallet(): Promise<TonWallet> {
  const words = await mnemonicNew()
  const keyPair = await mnemonicToWalletKey(words)
  const wallet = WalletContractV5R1.create({ publicKey: keyPair.publicKey })
  const address = wallet.address.toString({ urlSafe: true, bounceable: false })

  return {
    address,
    publicKey: toHex(keyPair.publicKey),
    mnemonic: words.join(' '),
    format: 'W5R1',
  }
}
