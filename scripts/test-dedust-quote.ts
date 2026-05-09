/* ─────────────────────────────────────────────────────────────
   DeDust Quote Endpoint Tester
   - Tests multiple DeDust API endpoints to find the working one
   - Logs full request/response for debugging
   - Reports exact working URL
   ───────────────────────────────────────────────────────────── */

const TEST_JETTON = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2I_sSnc' // USDT on TON
const TEST_AMOUNT = '100000000' // 0.1 TON in nano
const TEST_SLIPPAGE = '0.01'
const DEDUST_ROUTER = 'EQB3ncyBUTjZUA5EnFKR5_EnOMI9V1tTEAAPaiU71gc4TiUt'

interface EndpointTest {
  name: string
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

const endpoints: EndpointTest[] = [
  {
    name: 'Router v2 - router path quote',
    url: `https://api.dedust.io/v2/routers/${DEDUST_ROUTER}/quote`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      offerAsset: { type: 'native' },
      askAsset: { type: 'jetton', address: TEST_JETTON },
      units: TEST_AMOUNT,
      slippageTolerance: TEST_SLIPPAGE,
    },
  },
  {
    name: 'Router v2 - base quote path',
    url: 'https://api.dedust.io/v2/quote',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      offerAsset: { type: 'native' },
      askAsset: { type: 'jetton', address: TEST_JETTON },
      units: TEST_AMOUNT,
      slippageTolerance: TEST_SLIPPAGE,
    },
  },
  {
    name: 'Router v2 - simulate path',
    url: 'https://api.dedust.io/v2/simulate',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      offerAsset: { type: 'native' },
      askAsset: { type: 'jetton', address: TEST_JETTON },
      units: TEST_AMOUNT,
      slippageTolerance: TEST_SLIPPAGE,
    },
  },
  {
    name: 'Router v2 - swap path',
    url: 'https://api.dedust.io/v2/swap',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      offerAsset: { type: 'native' },
      askAsset: { type: 'jetton', address: TEST_JETTON },
      units: TEST_AMOUNT,
      slippageTolerance: TEST_SLIPPAGE,
    },
  },
  {
    name: 'DeDust API v1 - quote',
    url: 'https://api.dedust.io/v1/quote',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      from: 'TON',
      to: TEST_JETTON,
      amount: TEST_AMOUNT,
      slippage: 1,
    },
  },
  {
    name: 'DeDust API v1 - swap',
    url: 'https://api.dedust.io/v1/swap',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      from: 'TON',
      to: TEST_JETTON,
      amount: TEST_AMOUNT,
      slippage: 1,
    },
  },
  {
    name: 'DeDust pools - pools list',
    url: 'https://api.dedust.io/v2/pools',
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: undefined,
  },
  {
    name: 'DeDust pools - specific pool',
    url: `https://api.dedust.io/v2/pools?asset0=ton&asset1=${TEST_JETTON}`,
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: undefined,
  },
]

async function testEndpoint(ep: EndpointTest, index: number): Promise<void> {
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)
  console.log(`  TEST #${index + 1}: ${ep.name}`)
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`)
  console.log(`  URL:    ${ep.method} ${ep.url}`)
  console.log(`  HEADERS: ${JSON.stringify(ep.headers)}`)
  if (ep.body) {
    console.log(`  BODY:   ${JSON.stringify(ep.body, null, 2)}`)
  }

  try {
    const fetchOptions: RequestInit = {
      method: ep.method,
      headers: ep.headers,
    }
    if (ep.body && ep.method === 'POST') {
      fetchOptions.body = JSON.stringify(ep.body)
    }

    const response = await fetch(ep.url, fetchOptions)

    console.log(`  STATUS: ${response.status} ${response.statusText}`)

    const contentType = response.headers.get('content-type') || ''
    let rawBody: string
    try {
      rawBody = await response.text()
    } catch {
      rawBody = '(could not read body)'
    }

    console.log(`  RAW RESPONSE BODY:`)
    console.log(rawBody.substring(0, 2000))
    if (rawBody.length > 2000) {
      console.log(`  ... (${rawBody.length - 2000} more chars)`)
    }

    if (response.ok) {
      try {
        const parsed = JSON.parse(rawBody)
        console.log(`\n  ✅ SUCCESS — Parsed JSON:`)
        console.log(JSON.stringify(parsed, null, 2).substring(0, 3000))
        if (JSON.stringify(parsed).length > 3000) {
          console.log(`  ... (truncated)`)
        }
      } catch {
        console.log(`\n  ⚠️  Response is not JSON: ${rawBody.substring(0, 200)}`)
      }
    } else {
      console.log(`\n  ❌ FAILED — Status ${response.status}`)
      if (response.status === 404) {
        console.log(`     → Endpoint not found (404)`)
      } else if (response.status === 400) {
        console.log(`     → Bad request (400) — check request body format`)
      } else if (response.status === 405) {
        console.log(`     → Method not allowed (405) — try GET/POST`)
      } else if (response.status === 429) {
        console.log(`     → Rate limited (429)`)
      } else if (response.status >= 500) {
        console.log(`     → Server error (${response.status})`)
      }
    }
  } catch (err) {
    console.log(`  ❌ NETWORK ERROR: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function main(): Promise<void> {
  console.log('╔══════════════════════════════════════════════════════════════╗')
  console.log('║     DeDust Router v2 Quote Endpoint Tester                  ║')
  console.log('╚══════════════════════════════════════════════════════════════╝')
  console.log(`  Jetton:  ${TEST_JETTON}`)
  console.log(`  Amount:  ${TEST_AMOUNT} nanoTON (0.1 TON)`)
  console.log(`  Router:  ${DEDUST_ROUTER}`)
  console.log(`  Testing ${endpoints.length} endpoints...`)

  for (let i = 0; i < endpoints.length; i++) {
    await testEndpoint(endpoints[i], i)
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  console.log('  TEST SUMMARY')
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')
  console.log('  Review the results above to identify the working endpoint.')
  console.log('  The working endpoint should return status 200 with JSON data.')
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n')
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})
