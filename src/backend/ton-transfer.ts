/* ─────────────────────────────────────────────────────────────
   Real TON Transfer Builder
   - Builds signed external messages for WalletContractV5R1
   - Returns BOC + pre-computed tx hash for confirmation tracking
   - Supports optional text comment
   ───────────────────────────────────────────────────────────── */

import {
  internal,
  toNano,
  beginCell,
  SendMode,
  Address,
  Cell,
} from '@ton/ton'
import type { LoadedWallet } from './wallet-loader'

export interface TonTransferParams {
  destination: string
  amountTon: string
  comment?: string
  body?: Cell // Optional custom body cell (e.g., DeDust swap message)
  seqno: number
}

export interface TonTransferResult {
  boc: string
  txHash: string
}

export function buildTonTransfer(
  wallet: LoadedWallet,
  params: TonTransferParams
): TonTransferResult {
  const { destination, amountTon, comment, body, seqno } = params

  const toAddress = Address.parse(destination)
  const value = toNano(amountTon)

  let messageBody: Cell | undefined
  if (body) {
    // Use provided custom body (e.g., DeDust swap message)
    messageBody = body
  } else if (comment && comment.length > 0) {
    // Build text comment body
    messageBody = beginCell()
      .storeUint(0, 32) // text-comment opcode
      .storeStringTail(comment)
      .endCell()
  }

  const message = wallet.walletContract.createTransfer({
    seqno,
    secretKey: wallet.secretKey,
    sendMode: SendMode.PAY_GAS_SEPARATELY,
    messages: [
      internal({
        to: toAddress,
        value,
        body: messageBody,
        bounce: false,
      }),
    ],
  })

  const boc = message.toBoc().toString('base64')
  const txHash = message.hash().toString('hex')

  return { boc, txHash }
}

export function parseTonAmount(amountStr: string): string {
  const match = amountStr.match(/([\d.]+)/)
  return match ? match[1] : '0'
}
