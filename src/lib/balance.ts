import { getTonCenterBaseUrl, getTonApiBaseUrl, loadProviderConfig } from './provider-config'

export interface BalanceResult {
  address: string
  balanceNano: string
  balanceTon: string
  error?: string
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchTonCenter(address: string, baseUrl: string, apiKey: string): Promise<BalanceResult> {
  const url = new URL(`${baseUrl}/jsonRPC`)
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getAddressInformation',
    params: { address },
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers['X-Api-Key'] = apiKey

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    if (res.status === 429) throw new Error('Rate limited — slow down or add API key')
    throw new Error(`HTTP ${res.status}`)
  }

  const data = await res.json()
  if (data.error) throw new Error(data.error.message || 'RPC error')

  const balanceNano = data.result?.balance ?? '0'
  return {
    address,
    balanceNano,
    balanceTon: (Number(balanceNano) / 1e9).toFixed(4),
  }
}

async function fetchTonApi(address: string, baseUrl: string, apiKey: string): Promise<BalanceResult> {
  const url = new URL(`${baseUrl}/accounts/${address}`)
  const headers: Record<string, string> = {}
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`

  const res = await fetch(url.toString(), { headers })

  if (!res.ok) {
    if (res.status === 429) throw new Error('Rate limited — slow down or add API key')
    throw new Error(`HTTP ${res.status}`)
  }

  const data = await res.json()
  const balanceNano = String(data.balance ?? 0)
  return {
    address,
    balanceNano,
    balanceTon: (Number(balanceNano) / 1e9).toFixed(4),
  }
}

export async function fetchBalance(address: string): Promise<BalanceResult> {
  const config = loadProviderConfig()

  try {
    if (config.provider === 'toncenter') {
      const baseUrl = getTonCenterBaseUrl(config.testnet)
      return await fetchTonCenter(address, baseUrl, config.apiKey)
    }
    const baseUrl = getTonApiBaseUrl(config.testnet)
    return await fetchTonApi(address, baseUrl, config.apiKey)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return { address, balanceNano: '0', balanceTon: '0.0000', error: msg }
  }
}

export async function fetchBalances(addresses: string[], onProgress?: (done: number, total: number) => void): Promise<BalanceResult[]> {
  const results: BalanceResult[] = []
  const config = loadProviderConfig()
  const batchSize = config.provider === 'tonapi' ? 5 : 3

  for (let i = 0; i < addresses.length; i += batchSize) {
    const chunk = addresses.slice(i, i + batchSize)
    const chunkResults = await Promise.all(chunk.map((addr) => fetchBalance(addr)))
    results.push(...chunkResults)
    onProgress?.(Math.min(i + batchSize, addresses.length), addresses.length)

    // Rate-limit delay between batches
    if (i + batchSize < addresses.length) {
      await delay(config.provider === 'tonapi' ? 400 : 600)
    }
  }

  return results
}
