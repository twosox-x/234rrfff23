export type ProviderType = 'toncenter' | 'tonapi'

export interface ProviderConfig {
  provider: ProviderType
  apiKey: string
  testnet: boolean
}

const STORAGE_KEY = 'wormr:providerConfig'

export const DEFAULT_CONFIG: ProviderConfig = {
  provider: 'toncenter',
  apiKey: '',
  testnet: false,
}

export function loadProviderConfig(): ProviderConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as ProviderConfig
  } catch { /* ignore */ }
  return { ...DEFAULT_CONFIG }
}

export function saveProviderConfig(config: ProviderConfig) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
}

export function getTonCenterBaseUrl(testnet: boolean): string {
  return testnet
    ? 'https://testnet.toncenter.com/api/v2'
    : 'https://toncenter.com/api/v2'
}

export function getTonApiBaseUrl(testnet: boolean): string {
  return testnet
    ? 'https://testnet.tonapi.io/v2'
    : 'https://tonapi.io/v2'
}
