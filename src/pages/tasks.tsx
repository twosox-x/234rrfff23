import { useState, useEffect, useCallback } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Beaker, Play, Square, List,
  Zap, X, Loader2, ChevronDown
} from 'lucide-react'
import {
  createTask, startTask, cancelTask,
  estimateBatch, getQuote, refreshSelected,
  type TaskPayload
} from '@/lib/backend-service'
import { useAppStore, type FrontendTask } from '@/lib/app-store'
import { useToast } from '@/lib/toast'

const STORAGE_TAB = 'wormr:tasksTab'
const STORAGE_BUY_FORM = 'wormr:buyForm'
const STORAGE_SELL_FORM = 'wormr:sellForm'
const STORAGE_DIST_FORM = 'wormr:distForm'
const STORAGE_COLLECT_FORM = 'wormr:collectForm'

/* ─── Wallet groups (real data) ─── */
interface WalletItem {
  id: string
  name: string
  address: string
  balance?: string
  publicKey?: string
  encryptedMnemonic?: { ciphertext: string; iv: string; salt: string }
}

interface WalletGroup {
  id: string
  name: string
  wallets: WalletItem[]
}

function loadWalletGroups(): WalletGroup[] {
  try {
    const raw = localStorage.getItem('wormr:wallets')
    if (raw) return JSON.parse(raw) as WalletGroup[]
  } catch { /* ignore */ }
  return []
}

function allWallets(groups: WalletGroup[]): WalletItem[] {
  return groups.flatMap((g) => g.wallets)
}

/* ─── Types ─── */
type TaskMode = 'buy' | 'sell' | 'distribute' | 'collect'
type AmountMode = 'fixed' | 'random' | 'splitTotal'
type TimingMode = 'immediate' | 'staggered' | 'randomDelay'
type SellMode = 'all' | 'fixedPercent' | 'fixedAmount' | 'random'
interface PreviewRow {
  walletId: string
  walletName: string
  address: string
  amountIn: string
  amountOut?: string
  minOut?: string
  fee?: string
  delay: string
  status: 'pending' | 'running' | 'success' | 'failed'
  warning?: string
  _amountOutNum?: number
}

interface QuoteMeta {
  dex: string
  route: string
  tokenAddress?: string
  tokenSymbol?: string
  tokenDecimals?: number
  poolAddress?: string
  vaultAddress?: string
  tradeFee?: string
  priceImpact?: string
  liquidity?: string
  poolReady?: boolean
  vaultReady?: boolean
  _livePrice?: number
}

interface LogEntry {
  timestamp: number
  walletId: string
  walletName: string
  message: string
  status: 'info' | 'success' | 'error' | 'warning'
}

interface BuyFormState {
  taskName: string
  groupId: string
  token: string
  dex: string
  amountMode: AmountMode
  fixedAmount: string
  randomMin: string
  randomMax: string
  timing: TimingMode
  stagger: string
  delayMin: string
  delayMax: string
  slippage: string
  maxSpend: string
}

interface SellFormState {
  taskName: string
  groupId: string
  token: string
  dex: string
  mode: SellMode
  fixedPercent: string
  fixedAmount: string
  randomMin: string
  randomMax: string
  timing: TimingMode
  stagger: string
  delayMin: string
  delayMax: string
  slippage: string
  minReceive: string
}

interface DistFormState {
  taskName: string
  sourceWalletId: string
  destGroupId: string
  mode: AmountMode
  fixedAmount: string
  randomMin: string
  randomMax: string
  totalAmount: string
  keepMinimum: string
  timing: TimingMode
  stagger: string
  delayMin: string
  delayMax: string
}

interface CollectFormState {
  taskName: string
  sourceGroupId: string
  destWalletId: string
  mode: AmountMode
  fixedAmount: string
  randomMin: string
  randomMax: string
  totalAmount: string
  keepMinimum: string
  timing: TimingMode
  stagger: string
  delayMin: string
  delayMax: string
}

function loadBuyForm(): BuyFormState {
  try {
    const raw = localStorage.getItem(STORAGE_BUY_FORM)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return {
    taskName: '', groupId: '', token: '', dex: 'DeDust',
    amountMode: 'fixed', fixedAmount: '', randomMin: '', randomMax: '',
    timing: 'immediate', stagger: '', delayMin: '', delayMax: '',
    slippage: '1.0', maxSpend: '',
  }
}

function loadSellForm(): SellFormState {
  try {
    const raw = localStorage.getItem(STORAGE_SELL_FORM)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return {
    taskName: '', groupId: '', token: '', dex: '', mode: 'all',
    fixedPercent: '', fixedAmount: '', randomMin: '', randomMax: '',
    timing: 'immediate', stagger: '', delayMin: '', delayMax: '',
    slippage: '1.0', minReceive: '',
  }
}

function loadDistForm(): DistFormState {
  try {
    const raw = localStorage.getItem(STORAGE_DIST_FORM)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return {
    taskName: '', sourceWalletId: '', destGroupId: '',
    mode: 'fixed', fixedAmount: '', randomMin: '', randomMax: '',
    totalAmount: '', keepMinimum: '0.1',
    timing: 'immediate', stagger: '', delayMin: '', delayMax: '',
  }
}

function loadCollectForm(): CollectFormState {
  try {
    const raw = localStorage.getItem(STORAGE_COLLECT_FORM)
    if (raw) return JSON.parse(raw)
  } catch { /* ignore */ }
  return {
    taskName: '', sourceGroupId: '', destWalletId: '',
    mode: 'fixed', fixedAmount: '', randomMin: '', randomMax: '',
    totalAmount: '', keepMinimum: '0.1',
    timing: 'immediate', stagger: '', delayMin: '', delayMax: '',
  }
}

function makeId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function now(ts?: number): string {
  const d = ts ? new Date(ts) : new Date()
  return d.toISOString().slice(0, 19).replace('T', ' ')
}

function tonToNano(ton: string): string {
  const val = parseFloat(ton)
  if (isNaN(val)) return '0'
  return BigInt(Math.round(val * 1e9)).toString()
}

function nanoToTon(nano: string): string {
  try {
    return (Number(nano) / 1e9).toFixed(4)
  } catch {
    return '0.0000'
  }
}

function computeDelay(timing: TimingMode, stagger: string, dmin: string, dmax: string, i: number): { delaySec: string; delayMs: number } {
  if (timing === 'staggered' && stagger) {
    const sec = Number(stagger) * i
    return { delaySec: `${sec}s`, delayMs: sec * 1000 }
  }
  if (timing === 'randomDelay' && dmin && dmax) {
    const sec = Math.floor(Number(dmin) + Math.random() * (Number(dmax) - Number(dmin)))
    return { delaySec: `${sec}s`, delayMs: sec * 1000 }
  }
  return { delaySec: '0s', delayMs: 0 }
}

const dexProviders = ['DeDust']

type Tab = 'new' | 'history'

export function Tasks() {
  const toast = useToast()
  const { state } = useAppStore()
  const [tab, setTab] = useState<Tab>('new')
  const [groups] = useState<WalletGroup[]>(loadWalletGroups)
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewRow[]>([])
  const [previewMode, setPreviewMode] = useState<TaskMode>('buy')
  const [quoteMeta, setQuoteMeta] = useState<QuoteMeta | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)

  const [buyForm, setBuyForm] = useState<BuyFormState>(loadBuyForm)
  const [sellForm, setSellForm] = useState<SellFormState>(loadSellForm)
  const [distForm, setDistForm] = useState<DistFormState>(loadDistForm)
  const [collectForm, setCollectForm] = useState<CollectFormState>(loadCollectForm)
  const [vaultPassword, setVaultPassword] = useState(() => {
    try { return sessionStorage.getItem('wormr:vaultPassword') || '' } catch { return '' }
  })
  const [completedTasks, setCompletedTasks] = useState<Map<string, boolean>>(new Map()) // taskId -> isExpanded
  const [sessionTasks, setSessionTasks] = useState<FrontendTask[]>([]) // tasks created in this session
  const [buyConfirmOpen, setBuyConfirmOpen] = useState(false)
  const [buyConfirmText, setBuyConfirmText] = useState('')
  const [pendingBuyPayload, setPendingBuyPayload] = useState<TaskPayload | null>(null)
  const [previewRefreshTimer, setPreviewRefreshTimer] = useState<number | null>(null)
  const [previewLastMode, setPreviewLastMode] = useState<TaskMode | null>(null)
  const [previewCountdown, setPreviewCountdown] = useState(3)

  const tasks = state.tasks
  const selectedTask: FrontendTask | undefined = tasks.find((t) => t.id === selectedTaskId)

  /* --- Persist forms --- */
  useEffect(() => { localStorage.setItem(STORAGE_TAB, tab) }, [tab])
  useEffect(() => { localStorage.setItem(STORAGE_BUY_FORM, JSON.stringify(buyForm)) }, [buyForm])
  useEffect(() => { localStorage.setItem(STORAGE_SELL_FORM, JSON.stringify(sellForm)) }, [sellForm])
  useEffect(() => { localStorage.setItem(STORAGE_DIST_FORM, JSON.stringify(distForm)) }, [distForm])
  useEffect(() => { localStorage.setItem(STORAGE_COLLECT_FORM, JSON.stringify(collectForm)) }, [collectForm])

  /* --- Stop refresh when token changes --- */
  useEffect(() => {
    if (previewRefreshTimer && previewLastMode === 'buy') {
      // Stop refresh if token address changed
      setPreviewRefreshTimer(null)
      setPreviewCountdown(3)
    }
  }, [buyForm.token])

  /* --- Countdown timer display --- */
  useEffect(() => {
    if (!previewRefreshTimer || !previewLastMode) {
      setPreviewCountdown(3)
      return
    }
    
    // Start countdown at 3
    setPreviewCountdown(3)
    let countdown = 3
    
    // Countdown every second
    const countdownInterval = setInterval(() => {
      countdown--
      if (countdown > 0) {
        setPreviewCountdown(countdown)
      } else {
        // Reset countdown
        countdown = 3
        setPreviewCountdown(3)
      }
    }, 1000)
    
    return () => clearInterval(countdownInterval)
  }, [previewRefreshTimer, previewLastMode])
  useEffect(() => {
    try { sessionStorage.setItem('wormr:vaultPassword', vaultPassword) } catch { /* ignore */ }
  }, [vaultPassword])

  /* Auto-sync vault password between tabs/windows */
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'wormr:vaultPassword' && e.newValue) {
        setVaultPassword(e.newValue)
      }
    }
    window.addEventListener('storage', handleStorageChange)
    return () => window.removeEventListener('storage', handleStorageChange)
  }, [])

  /* Track task completion and clear preview */
  useEffect(() => {
    if (runningTaskId) {
      const task = tasks.find((t) => t.id === runningTaskId)
      if (task && (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled')) {
        // Task is done, clear preview and add to completed tasks
        setPreview([])
        setQuoteMeta(null)
        setLogs([])
        setRunningTaskId(null)
        // Add to session tasks (appears above previous ones)
        setSessionTasks((prev) => [task, ...prev])
        // Mark as collapsed by default
        setCompletedTasks((prev) => new Map(prev).set(task.id, false))
      }
    }
  }, [tasks, runningTaskId])

  /* --- Helpers --- */
  function selectedWallets(groupId: string): WalletItem[] {
    const group = groups.find((g) => g.id === groupId)
    return group ? group.wallets : []
  }

  /* --- Preview --- */
  const handlePreview = useCallback(async (taskMode: TaskMode) => {
    console.log('[Preview] Starting for mode:', taskMode)
    setPreviewLoading(true)
    setPreviewMode(taskMode)
    setPreviewLastMode(taskMode)
    setPreviewRefreshTimer(Date.now())
    try {
      // For distribute, refresh source wallet balance first
      if (taskMode === 'distribute' && distForm.sourceWalletId) {
        const source = allWallets(groups).find((w) => w.id === distForm.sourceWalletId)
        if (source) {
          await refreshSelected('', [{ id: source.id, address: source.address }])
          // Wait a moment for balance to update in store
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
      }
      if (taskMode === 'buy') {
        console.log('[Preview] BUY mode - groupId:', buyForm.groupId, 'token:', buyForm.token)
        const wallets = selectedWallets(buyForm.groupId)
        console.log('[Preview] Selected wallets:', wallets.length)
        if (wallets.length === 0) { 
          console.log('[Preview] No wallets selected')
          setPreviewLoading(false)
          return 
        }
        const walletsWithAmount = wallets.map((w, i) => {
          let amount = '0.00'
          if (buyForm.amountMode === 'fixed' && buyForm.fixedAmount) amount = Number(buyForm.fixedAmount).toFixed(2)
          else if (buyForm.amountMode === 'random' && buyForm.randomMin && buyForm.randomMax) {
            amount = (Number(buyForm.randomMin) + Math.random() * (Number(buyForm.randomMax) - Number(buyForm.randomMin))).toFixed(2)
          }
          const { delaySec, delayMs } = computeDelay(buyForm.timing, buyForm.stagger, buyForm.delayMin, buyForm.delayMax, i)
          return { wallet: w, amount, delaySec, delayMs }
        })

        if (buyForm.token) {
          const firstAmount = walletsWithAmount[0].amount
          const slippage = parseFloat(buyForm.slippage) || 1.0
          let result: Awaited<ReturnType<typeof estimateBatch>> = []
          let quoteError = ''
          try {
            result = await estimateBatch(
              { fromToken: 'TON', toToken: buyForm.token, amountIn: tonToNano(firstAmount), slippage },
              walletsWithAmount.map((w) => ({ walletId: w.wallet.id, amountIn: tonToNano(w.amount) }))
            )
          } catch (err) {
            quoteError = err instanceof Error ? err.message : String(err)
            console.warn('estimateBatch failed, showing basic preview:', quoteError)
          }
          // Try to fetch quote metadata — don't block preview if this fails
          let tokenDecimals = 9 // default
          if (!quoteError) {
            try {
              const baseQuote = await getQuote({ fromToken: 'TON', toToken: buyForm.token, amountIn: tonToNano(firstAmount), slippage })
              const tokenSymbol = (baseQuote.quote as any).tokenSymbol || 'Token'
              tokenDecimals = (baseQuote.quote as any).tokenDecimals ?? 9
              // Calculate live price: amountOut / amountIn (in human-readable units)
              const amountOutScaled = Number(baseQuote.quote.amountOut) / Math.pow(10, tokenDecimals)
              const livePrice = amountOutScaled / parseFloat(firstAmount)
              setQuoteMeta({
                dex: 'DeDust',
                route: baseQuote.quote.route || 'TON -> Jetton',
                tokenAddress: buyForm.token,
                tokenSymbol,
                tokenDecimals,
                poolAddress: baseQuote.quote.poolAddress,
                vaultAddress: baseQuote.quote.vaultAddress,
                tradeFee: baseQuote.quote.tradeFee,
                priceImpact: baseQuote.quote.priceImpact,
                liquidity: baseQuote.quote.liquidity,
                poolReady: baseQuote.quote.poolReady,
                vaultReady: baseQuote.quote.vaultReady,
                _livePrice: livePrice,
              })
            } catch (metaErr) {
              console.warn('Quote metadata fetch failed (preview still works):', metaErr)
              setQuoteMeta({ dex: 'DeDust', route: 'TON -> Jetton', tokenAddress: buyForm.token })
            }
          } else {
            setQuoteMeta(null)
          }
          
          setPreview(walletsWithAmount.map((w, i) => {
            const est = result[i]
            const amountOutScaled = est ? Number(est.estimatedOut) / Math.pow(10, tokenDecimals) : 0
            const minOutScaled = est ? Number(est.minOut) / Math.pow(10, tokenDecimals) : 0
            return {
              walletId: w.wallet.id, walletName: w.wallet.name, address: w.wallet.address,
              amountIn: `${w.amount} TON`, amountOut: est ? `${amountOutScaled.toFixed(4)}` : undefined,
              minOut: est ? `${minOutScaled.toFixed(4)}` : undefined,
              fee: est ? `${nanoToTon(est.fee)} TON` : undefined,
              delay: w.delaySec, status: est?.valid ? 'pending' : 'failed',
              warning: quoteError || est?.warnings?.[0],
              _amountOutNum: amountOutScaled
            }
          }))
        } else {
          setPreview(walletsWithAmount.map((w) => ({
            walletId: w.wallet.id, walletName: w.wallet.name, address: w.wallet.address,
            amountIn: `${w.amount} TON`, delay: w.delaySec, status: 'pending' as const
          })))
        }
      } else if (taskMode === 'sell') {
        const wallets = selectedWallets(sellForm.groupId)
        if (wallets.length === 0) { setPreviewLoading(false); return }
        const previewRows = wallets.map((w, i) => {
          let amount = ''
          if (sellForm.mode === 'all') amount = '100%'
          else if (sellForm.mode === 'fixedPercent' && sellForm.fixedPercent) amount = `${sellForm.fixedPercent}%`
          else if (sellForm.mode === 'fixedAmount' && sellForm.fixedAmount) amount = `${sellForm.fixedAmount} tokens`
          else if (sellForm.mode === 'random' && sellForm.randomMin && sellForm.randomMax) {
            amount = `${(Number(sellForm.randomMin) + Math.random() * (Number(sellForm.randomMax) - Number(sellForm.randomMin))).toFixed(0)} tokens`
          }
          const { delaySec } = computeDelay(sellForm.timing, sellForm.stagger, sellForm.delayMin, sellForm.delayMax, i)
          const hasBalance = parseFloat(w.balance || '0') > 0
          return {
            walletId: w.id, walletName: w.name, address: w.address,
            amountIn: amount, delay: delaySec, status: 'pending' as const,
            warning: hasBalance ? undefined : 'Balance unavailable'
          }
        })
        setPreview(previewRows)
      } else if (taskMode === 'distribute') {
        const source = allWallets(groups).find((w) => w.id === distForm.sourceWalletId)
        const destGroup = groups.find((g) => g.id === distForm.destGroupId)
        if (!source) { 
          toast.warning('No Source', 'Please select a source wallet')
          setPreviewLoading(false)
          return 
        }
        if (!destGroup || destGroup.wallets.length === 0) { 
          toast.warning('No Destinations', 'Please select a destination group with wallets')
          setPreviewLoading(false)
          return 
        }

        const destWallets = destGroup.wallets
        const perWallet = distForm.mode === 'splitTotal' && distForm.totalAmount
          ? (Number(distForm.totalAmount) / destWallets.length).toFixed(4)
          : distForm.fixedAmount || '0'

        const previewRows: PreviewRow[] = destWallets.map((w, i) => {
          let amount = perWallet
          if (distForm.mode === 'random' && distForm.randomMin && distForm.randomMax) {
            amount = (Number(distForm.randomMin) + Math.random() * (Number(distForm.randomMax) - Number(distForm.randomMin))).toFixed(4)
          }
          const { delaySec } = computeDelay(distForm.timing, distForm.stagger, distForm.delayMin, distForm.delayMax, i)
          return {
            walletId: w.id, walletName: w.name, address: w.address,
            amountIn: `${amount} TON`, delay: delaySec, status: 'pending'
          }
        })

        const total = previewRows.reduce((s, r) => s + (parseFloat(r.amountIn) || 0), 0)
        const sourceBalance = parseFloat(source?.balance || '0')
        const keepMin = parseFloat(distForm.keepMinimum || '0')
        const totalNeeded = total + keepMin
        
        if (sourceBalance < totalNeeded) {
          const shortfall = (totalNeeded - sourceBalance).toFixed(4)
          previewRows.forEach((r) => { 
            r.warning = `Source balance ${sourceBalance.toFixed(4)} TON is insufficient. Need ${totalNeeded.toFixed(4)} TON (short ${shortfall} TON)`
          })
        }
        setPreview(previewRows)
      } else if (taskMode === 'collect') {
        // Collect: send from group of wallets to main wallet
        const sourceGroup = groups.find((g) => g.id === collectForm.sourceGroupId)
        const dest = allWallets(groups).find((w) => w.id === collectForm.destWalletId)
        if (!sourceGroup || sourceGroup.wallets.length === 0) { 
          toast.warning('No Sources', 'Please select a source group with wallets')
          setPreviewLoading(false)
          return 
        }
        if (!dest) { 
          toast.warning('No Destination', 'Please select a destination wallet')
          setPreviewLoading(false)
          return 
        }

        const sourceWallets = sourceGroup.wallets
        const perWallet = collectForm.mode === 'splitTotal' && collectForm.totalAmount
          ? (Number(collectForm.totalAmount) / sourceWallets.length).toFixed(4)
          : collectForm.fixedAmount || '0'

        const previewRows: PreviewRow[] = sourceWallets.map((w, i) => {
          let amount = perWallet
          if (collectForm.mode === 'random' && collectForm.randomMin && collectForm.randomMax) {
            amount = (Number(collectForm.randomMin) + Math.random() * (Number(collectForm.randomMax) - Number(collectForm.randomMin))).toFixed(4)
          }
          const { delaySec } = computeDelay(collectForm.timing, collectForm.stagger, collectForm.delayMin, collectForm.delayMax, i)
          const walletBalance = parseFloat(w.balance || '0')
          const keepMin = parseFloat(collectForm.keepMinimum || '0')
          const amountNum = parseFloat(amount)
          const hasEnough = walletBalance >= (amountNum + keepMin)
          return {
            walletId: w.id, walletName: w.name, address: w.address,
            amountIn: `${amount} TON`, delay: delaySec, status: 'pending',
            warning: !hasEnough ? `Balance ${walletBalance.toFixed(4)} TON < amount ${amountNum.toFixed(4)} TON + keep ${keepMin.toFixed(4)} TON` : undefined
          }
        })

        setPreview(previewRows)
      }
    } catch (err) {
      console.error('Preview error:', err)
      toast.error('Preview Failed', err instanceof Error ? err.message : 'Could not generate preview')
    } finally {
      setPreviewLoading(false)
    }
  }, [buyForm, sellForm, distForm, collectForm, groups, toast])

  /* --- Trigger refresh every 3 seconds --- */
  useEffect(() => {
    if (!previewRefreshTimer || !previewLastMode) return
    
    const refreshInterval = setInterval(() => {
      handlePreview(previewLastMode)
    }, 3000)
    
    return () => clearInterval(refreshInterval)
  }, [previewRefreshTimer, previewLastMode, handlePreview])

  /* --- Execute Simulation --- */
  async function handleExecute(taskMode: TaskMode) {
    if (preview.length === 0) return
    setPreviewMode(taskMode)
    setLogs([])
    setPreviewRefreshTimer(null) // Stop auto-refresh when executing

    let payload: TaskPayload
    const taskName = taskMode === 'buy' ? buyForm.taskName : taskMode === 'sell' ? sellForm.taskName : taskMode === 'distribute' ? distForm.taskName : collectForm.taskName

    if (taskMode === 'buy') {
      const wallets = selectedWallets(buyForm.groupId)
      // Single-wallet BUY safety
      if (wallets.length !== 1) {
        toast.warning('Single Wallet Only', 'Group BUY execution not enabled yet. Select exactly one wallet.')
        return
      }
      payload = {
        id: makeId(), name: taskName || 'Buy Task', type: 'buy',
        tokenAddress: buyForm.token, dex: buyForm.dex,
        wallets: wallets.map((w) => ({ id: w.id, name: w.name, address: w.address, publicKey: '' })),
        slippage: parseFloat(buyForm.slippage) || 1.0,
        amountMode: buyForm.amountMode as 'fixed' | 'random',
        fixedAmount: buyForm.fixedAmount, randomMin: buyForm.randomMin, randomMax: buyForm.randomMax,
        timing: buyForm.timing as 'immediate' | 'staggered' | 'randomDelay',
        staggerDelayMin: buyForm.delayMin ? Number(buyForm.delayMin) : undefined,
        staggerDelayMax: buyForm.delayMax ? Number(buyForm.delayMax) : undefined,
        walletAmounts: preview.map((p, i) => ({ walletId: p.walletId, amountIn: p.amountIn, delayMs: computeDelay(buyForm.timing, buyForm.stagger, buyForm.delayMin, buyForm.delayMax, i).delayMs })),
      }
      // Open confirmation modal instead of executing immediately
      setPendingBuyPayload(payload)
      setBuyConfirmText('')
      setBuyConfirmOpen(true)
      return
    } else if (taskMode === 'sell') {
      const wallets = selectedWallets(sellForm.groupId)
      payload = {
        id: makeId(), name: taskName || 'Sell Task', type: 'sell',
        tokenAddress: sellForm.token, dex: sellForm.dex,
        wallets: wallets.map((w) => ({ id: w.id, name: w.name, address: w.address, publicKey: '' })),
        slippage: parseFloat(sellForm.slippage) || 1.0,
        amountMode: sellForm.mode === 'all' ? 'fixed' : sellForm.mode === 'fixedPercent' ? 'fixed' : sellForm.mode === 'fixedAmount' ? 'fixed' : 'random',
        fixedAmount: sellForm.fixedAmount, randomMin: sellForm.randomMin, randomMax: sellForm.randomMax,
        timing: sellForm.timing as 'immediate' | 'staggered' | 'randomDelay',
        staggerDelayMin: sellForm.delayMin ? Number(sellForm.delayMin) : undefined,
        staggerDelayMax: sellForm.delayMax ? Number(sellForm.delayMax) : undefined,
        walletAmounts: preview.map((p, i) => ({ walletId: p.walletId, amountIn: p.amountIn, delayMs: computeDelay(sellForm.timing, sellForm.stagger, sellForm.delayMin, sellForm.delayMax, i).delayMs })),
      }
    } else if (taskMode === 'distribute') {
      const destWallets = selectedWallets(distForm.destGroupId)
      const sourceWallet = allWallets(groups).find((w) => w.id === distForm.sourceWalletId)
      payload = {
        id: makeId(), name: taskName || 'Distribute Task', type: 'distribute',
        tokenAddress: '', dex: '',
        wallets: destWallets.map((w) => ({ id: w.id, name: w.name, address: w.address, publicKey: '' })),
        slippage: 0,
        amountMode: distForm.mode,
        fixedAmount: distForm.fixedAmount, randomMin: distForm.randomMin, randomMax: distForm.randomMax,
        totalAmount: distForm.totalAmount, keepMinimumTon: distForm.keepMinimum,
        timing: distForm.timing as 'immediate' | 'staggered' | 'randomDelay',
        staggerDelayMin: distForm.delayMin ? Number(distForm.delayMin) : undefined,
        staggerDelayMax: distForm.delayMax ? Number(distForm.delayMax) : undefined,
        sourceWallet: sourceWallet ? {
          id: sourceWallet.id,
          name: sourceWallet.name,
          address: sourceWallet.address,
          publicKey: sourceWallet.publicKey || '',
          encryptedMnemonic: sourceWallet.encryptedMnemonic,
        } : undefined,
        walletAmounts: preview.map((p, i) => ({ walletId: p.walletId, amountIn: p.amountIn, delayMs: computeDelay(distForm.timing, distForm.stagger, distForm.delayMin, distForm.delayMax, i).delayMs })),
      }
    } else {
      // Collect mode
      const sourceWallets = selectedWallets(collectForm.sourceGroupId)
      const destWallet = allWallets(groups).find((w) => w.id === collectForm.destWalletId)
      payload = {
        id: makeId(), name: taskName || 'Collect Task', type: 'distribute',
        tokenAddress: '', dex: '',
        wallets: sourceWallets.map((w) => ({ id: w.id, name: w.name, address: w.address, publicKey: '' })),
        slippage: 0,
        amountMode: collectForm.mode,
        fixedAmount: collectForm.fixedAmount, randomMin: collectForm.randomMin, randomMax: collectForm.randomMax,
        totalAmount: collectForm.totalAmount, keepMinimumTon: collectForm.keepMinimum,
        timing: collectForm.timing as 'immediate' | 'staggered' | 'randomDelay',
        staggerDelayMin: collectForm.delayMin ? Number(collectForm.delayMin) : undefined,
        staggerDelayMax: collectForm.delayMax ? Number(collectForm.delayMax) : undefined,
        destinationWallet: destWallet ? {
          id: destWallet.id,
          name: destWallet.name,
          address: destWallet.address,
          publicKey: destWallet.publicKey || '',
          encryptedMnemonic: destWallet.encryptedMnemonic,
        } : undefined,
        walletAmounts: preview.map((p, i) => ({ walletId: p.walletId, amountIn: p.amountIn, delayMs: computeDelay(collectForm.timing, collectForm.stagger, collectForm.delayMin, collectForm.delayMax, i).delayMs })),
      }
    }

    try {
      const task = await createTask(payload) as { id: string }
      setRunningTaskId(task.id)
      await startTask(task.id, vaultPassword)
      toast.success('Task Started', `${taskMode.charAt(0).toUpperCase() + taskMode.slice(1)} task is now running`)
    } catch (err) {
      console.error('Execute error:', err)
      toast.error('Task Failed', err instanceof Error ? err.message : 'Unknown error')
    }
  }

  async function handleCancel() {
    if (!runningTaskId) return
    await cancelTask(runningTaskId)
    setRunningTaskId(null)
    toast.info('Task Cancelled', 'The task has been stopped')
  }

  async function executeBuyAfterConfirm() {
    if (!pendingBuyPayload || buyConfirmText !== 'BUY') return
    setBuyConfirmOpen(false)
    try {
      const task = await createTask(pendingBuyPayload) as { id: string }
      setRunningTaskId(task.id)
      await startTask(task.id, vaultPassword)
      toast.success('Task Started', 'Buy task is now running')
    } catch (err) {
      console.error('Execute error:', err)
      toast.error('Task Failed', err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setPendingBuyPayload(null)
      setBuyConfirmText('')
    }
  }

  /* --- Form builders --- */
  function TimingSelector({ timing, setTiming, stagger, setStagger, dmin, setDmin, dmax, setDmax }: {
    timing: TimingMode; setTiming: (v: TimingMode) => void;
    stagger: string; setStagger: (v: string) => void;
    dmin: string; setDmin: (v: string) => void;
    dmax: string; setDmax: (v: string) => void;
  }) {
    return (
      <>
        <div className="grid grid-cols-3 gap-1">
          {(['immediate', 'staggered', 'randomDelay'] as TimingMode[]).map((m) => (
            <button key={m} onClick={() => setTiming(m)}
              className={`rounded-md py-1 text-[10px] font-medium border ${timing === m ? 'bg-primary/10 text-primary border-primary/20' : 'text-muted-foreground border-border hover:text-foreground'}`}>
              {m === 'immediate' ? 'All at once' : m === 'staggered' ? 'Staggered' : 'Random delay'}
            </button>
          ))}
        </div>
        {timing === 'staggered' && (
          <div className="flex items-center gap-2">
            <Input type="number" placeholder="Seconds between wallets" className="h-7 text-xs" value={stagger} onChange={(e) => setStagger(e.target.value)} />
            <span className="text-xs text-muted-foreground">sec</span>
          </div>
        )}
        {timing === 'randomDelay' && (
          <div className="flex items-center gap-2">
            <Input type="number" placeholder="Min" className="h-7 text-xs" value={dmin} onChange={(e) => setDmin(e.target.value)} />
            <span className="text-xs text-muted-foreground">to</span>
            <Input type="number" placeholder="Max" className="h-7 text-xs" value={dmax} onChange={(e) => setDmax(e.target.value)} />
            <span className="text-xs text-muted-foreground">sec</span>
          </div>
        )}
      </>
    )
  }

  function GroupSelector({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-muted-foreground w-16 shrink-0">{label}</span>
        <select className="h-7 flex-1 min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select group...</option>
          {groups.map((g) => (<option key={g.id} value={g.id}>{g.name} ({g.wallets.length})</option>))}
        </select>
      </div>
    )
  }

  function WalletSelector({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
    const wallets = allWallets(groups)
    return (
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-muted-foreground w-16 shrink-0">{label}</span>
        <select className="h-7 flex-1 min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus:ring-1 focus:ring-ring" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Select wallet...</option>
          {wallets.map((w) => (<option key={w.id} value={w.id}>{w.name} - {w.address.slice(0, 6)}...{w.address.slice(-4)}</option>))}
        </select>
      </div>
    )
  }

  /* --- Render --- */
  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-foreground">Tasks</h1>
          <p className="text-xs text-muted-foreground">Execution command center</p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            type="password"
            placeholder="Vault password"
            className="h-7 text-xs w-40"
            value={vaultPassword}
            onChange={(e) => setVaultPassword(e.target.value)}
          />
          <div className="flex items-center gap-1 rounded-md border border-border overflow-hidden">
            <button className={`flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-medium ${tab === 'new' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`} onClick={() => setTab('new')}>
              <Zap className="h-3 w-3" />New
            </button>
            <button className={`flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-medium border-l border-border ${tab === 'history' ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'}`} onClick={() => setTab('history')}>
              <List className="h-3 w-3" />History ({tasks.length})
            </button>
          </div>
        </div>
        </div>

      {tab === 'new' && (
        <>
          {/* Four gradient task cards */}
          <div className="grid grid-cols-4 gap-3">
            {/* Buy Card — Green */}
            <Card className="border-emerald-500/20 overflow-hidden flex flex-col">
              <div className="bg-gradient-to-b from-emerald-500/15 to-transparent px-3 py-2 border-b border-emerald-500/10">
                <h3 className="text-xs font-bold text-emerald-400">Buy</h3>
              </div>
              <CardContent className="px-3 py-3 flex-1 flex flex-col">
                <div className="grid gap-3 flex-1">
                  <Input placeholder="Task name" className="h-7 text-xs" value={buyForm.taskName} onChange={(e) => setBuyForm((f) => ({ ...f, taskName: e.target.value }))} />
                  <GroupSelector label="Target" value={buyForm.groupId} onChange={(v) => setBuyForm((f) => ({ ...f, groupId: v }))} />
                  <div className="flex items-center gap-2">
                    <Input placeholder="Token address (EQ...)" className="h-7 text-xs font-mono flex-1" value={buyForm.token} onChange={(e) => setBuyForm((f) => ({ ...f, token: e.target.value }))} />
                    <select className="h-7 rounded-md border border-border bg-background px-2 text-xs" value={buyForm.dex} onChange={(e) => setBuyForm((f) => ({ ...f, dex: e.target.value }))}>
                      {dexProviders.map((p) => (<option key={p} value={p}>{p}</option>))}
                    </select>
                  </div>
                  <div className="flex rounded-md border border-border overflow-hidden">
                    {(['fixed', 'random'] as AmountMode[]).map((m) => (
                      <button key={m} onClick={() => setBuyForm((f) => ({ ...f, amountMode: m }))} className={`flex-1 py-1 text-[10px] font-medium ${buyForm.amountMode === m ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'} ${m !== 'fixed' ? 'border-l border-border' : ''}`}>
                        {m === 'fixed' ? 'Fixed' : 'Random'}
                      </button>
                    ))}
                  </div>
                  {buyForm.amountMode === 'fixed' ? (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="TON per wallet" className="h-7 text-xs" value={buyForm.fixedAmount} onChange={(e) => setBuyForm((f) => ({ ...f, fixedAmount: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Min" className="h-7 text-xs" value={buyForm.randomMin} onChange={(e) => setBuyForm((f) => ({ ...f, randomMin: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input type="number" placeholder="Max" className="h-7 text-xs" value={buyForm.randomMax} onChange={(e) => setBuyForm((f) => ({ ...f, randomMax: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON</span>
                    </div>
                  )}
                  <TimingSelector timing={buyForm.timing} setTiming={(v) => setBuyForm((f) => ({ ...f, timing: v }))} stagger={buyForm.stagger} setStagger={(v) => setBuyForm((f) => ({ ...f, stagger: v }))} dmin={buyForm.delayMin} setDmin={(v) => setBuyForm((f) => ({ ...f, delayMin: v }))} dmax={buyForm.delayMax} setDmax={(v) => setBuyForm((f) => ({ ...f, delayMax: v }))} />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Slippage %</label>
                      <Input type="number" className="h-7 text-xs" value={buyForm.slippage} onChange={(e) => setBuyForm((f) => ({ ...f, slippage: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Max Spend</label>
                      <Input type="number" placeholder="TON" className="h-7 text-xs" value={buyForm.maxSpend} onChange={(e) => setBuyForm((f) => ({ ...f, maxSpend: e.target.value }))} />
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-3 mt-2 border-t border-border/40">
                  {runningTaskId ? (
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1 border-red-500/30 text-red-300 hover:bg-red-500/10" onClick={handleCancel}>
                      <Square className="h-3 w-3" />Cancel
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => handlePreview('buy')} disabled={previewLoading || previewRefreshTimer !== null}>
                        {previewLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Beaker className="h-3 w-3" />}
                        {previewRefreshTimer !== null ? `Refresh in ${previewCountdown}s` : 'Preview'}
                      </Button>
                      <Button size="sm" className="h-7 text-xs gap-1 bg-emerald-600 hover:bg-emerald-500" onClick={() => handleExecute('buy')} disabled={preview.length === 0}>
                        <Play className="h-3 w-3" />Execute
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Sell Card — Hot Pink */}
            <Card className="border-pink-500/20 overflow-hidden flex flex-col">
              <div className="bg-gradient-to-b from-pink-500/15 to-transparent px-3 py-2 border-b border-pink-500/10">
                <h3 className="text-xs font-bold text-pink-400">Sell</h3>
              </div>
              <CardContent className="px-3 py-3 flex-1 flex flex-col">
                <div className="grid gap-3 flex-1">
                  <Input placeholder="Task name" className="h-7 text-xs" value={sellForm.taskName} onChange={(e) => setSellForm((f) => ({ ...f, taskName: e.target.value }))} />
                  <GroupSelector label="Target" value={sellForm.groupId} onChange={(v) => setSellForm((f) => ({ ...f, groupId: v }))} />
                  <div className="flex items-center gap-2">
                    <Input placeholder="Token address (EQ...)" className="h-7 text-xs font-mono flex-1" value={sellForm.token} onChange={(e) => setSellForm((f) => ({ ...f, token: e.target.value }))} />
                    <select className="h-7 rounded-md border border-border bg-background px-2 text-xs" value={sellForm.dex} onChange={(e) => setSellForm((f) => ({ ...f, dex: e.target.value }))}>
                      {dexProviders.map((p) => (<option key={p} value={p}>{p}</option>))}
                    </select>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(['all', 'fixedPercent', 'fixedAmount', 'random'] as SellMode[]).map((m) => (
                      <button key={m} onClick={() => setSellForm((f) => ({ ...f, mode: m }))} className={`rounded-md py-1 text-[10px] font-medium border ${sellForm.mode === m ? 'bg-primary/10 text-primary border-primary/20' : 'text-muted-foreground border-border hover:text-foreground'}`}>
                        {m === 'all' ? 'All' : m === 'fixedPercent' ? 'Fixed %' : m === 'fixedAmount' ? 'Fixed qty' : 'Random'}
                      </button>
                    ))}
                  </div>
                  {sellForm.mode === 'fixedPercent' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Percent per wallet" className="h-7 text-xs" value={sellForm.fixedPercent} onChange={(e) => setSellForm((f) => ({ ...f, fixedPercent: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">%</span>
                    </div>
                  )}
                  {sellForm.mode === 'fixedAmount' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Token amount per wallet" className="h-7 text-xs" value={sellForm.fixedAmount} onChange={(e) => setSellForm((f) => ({ ...f, fixedAmount: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">tokens</span>
                    </div>
                  )}
                  {sellForm.mode === 'random' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Min" className="h-7 text-xs" value={sellForm.randomMin} onChange={(e) => setSellForm((f) => ({ ...f, randomMin: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input type="number" placeholder="Max" className="h-7 text-xs" value={sellForm.randomMax} onChange={(e) => setSellForm((f) => ({ ...f, randomMax: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">tokens</span>
                    </div>
                  )}
                  <TimingSelector timing={sellForm.timing} setTiming={(v) => setSellForm((f) => ({ ...f, timing: v }))} stagger={sellForm.stagger} setStagger={(v) => setSellForm((f) => ({ ...f, stagger: v }))} dmin={sellForm.delayMin} setDmin={(v) => setSellForm((f) => ({ ...f, delayMin: v }))} dmax={sellForm.delayMax} setDmax={(v) => setSellForm((f) => ({ ...f, delayMax: v }))} />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Slippage %</label>
                      <Input type="number" className="h-7 text-xs" value={sellForm.slippage} onChange={(e) => setSellForm((f) => ({ ...f, slippage: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Min Receive</label>
                      <Input type="number" placeholder="TON" className="h-7 text-xs" value={sellForm.minReceive} onChange={(e) => setSellForm((f) => ({ ...f, minReceive: e.target.value }))} />
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-3 mt-2 border-t border-border/40">
                  {runningTaskId ? (
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1 border-red-500/30 text-red-300 hover:bg-red-500/10" onClick={handleCancel}>
                      <Square className="h-3 w-3" />Cancel
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => handlePreview('sell')} disabled={previewLoading}>
                        {previewLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Beaker className="h-3 w-3" />}Preview
                      </Button>
                      <Button size="sm" className="h-7 text-xs gap-1 bg-pink-600 hover:bg-pink-500" onClick={() => handleExecute('sell')} disabled={preview.length === 0}>
                        <Play className="h-3 w-3" />Execute
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Distribute Card — Light Blue */}
            <Card className="border-sky-400/20 overflow-hidden flex flex-col">
              <div className="bg-gradient-to-b from-sky-400/15 to-transparent px-3 py-2 border-b border-sky-400/10">
                <h3 className="text-xs font-bold text-sky-400">Distribute</h3>
              </div>
              <CardContent className="px-3 py-3 flex-1 flex flex-col">
                <div className="grid gap-3 flex-1">
                  <Input placeholder="Task name" className="h-7 text-xs" value={distForm.taskName} onChange={(e) => setDistForm((f) => ({ ...f, taskName: e.target.value }))} />
                  <WalletSelector label="Source" value={distForm.sourceWalletId} onChange={(v) => setDistForm((f) => ({ ...f, sourceWalletId: v }))} />
                  <GroupSelector label="Dest" value={distForm.destGroupId} onChange={(v) => setDistForm((f) => ({ ...f, destGroupId: v }))} />
                  <div className="flex rounded-md border border-border overflow-hidden">
                    {(['fixed', 'random', 'splitTotal'] as AmountMode[]).map((m) => (
                      <button key={m} onClick={() => setDistForm((f) => ({ ...f, mode: m }))} className={`flex-1 py-1 text-[10px] font-medium ${distForm.mode === m ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'} ${m !== 'fixed' ? 'border-l border-border' : ''}`}>
                        {m === 'fixed' ? 'Fixed' : m === 'random' ? 'Random' : 'Split Total'}
                      </button>
                    ))}
                  </div>
                  {distForm.mode === 'fixed' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="TON per wallet" className="h-7 text-xs" value={distForm.fixedAmount} onChange={(e) => setDistForm((f) => ({ ...f, fixedAmount: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON</span>
                    </div>
                  )}
                  {distForm.mode === 'random' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Min" className="h-7 text-xs" value={distForm.randomMin} onChange={(e) => setDistForm((f) => ({ ...f, randomMin: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input type="number" placeholder="Max" className="h-7 text-xs" value={distForm.randomMax} onChange={(e) => setDistForm((f) => ({ ...f, randomMax: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON</span>
                    </div>
                  )}
                  {distForm.mode === 'splitTotal' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Total TON to split" className="h-7 text-xs" value={distForm.totalAmount} onChange={(e) => setDistForm((f) => ({ ...f, totalAmount: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON total</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-muted-foreground w-24 shrink-0">Keep min in source</span>
                    <Input type="number" className="h-7 text-xs flex-1" value={distForm.keepMinimum} onChange={(e) => setDistForm((f) => ({ ...f, keepMinimum: e.target.value }))} />
                    <span className="text-xs text-muted-foreground">TON</span>
                  </div>
                  <TimingSelector timing={distForm.timing} setTiming={(v) => setDistForm((f) => ({ ...f, timing: v }))} stagger={distForm.stagger} setStagger={(v) => setDistForm((f) => ({ ...f, stagger: v }))} dmin={distForm.delayMin} setDmin={(v) => setDistForm((f) => ({ ...f, delayMin: v }))} dmax={distForm.delayMax} setDmax={(v) => setDistForm((f) => ({ ...f, delayMax: v }))} />
                </div>
                <div className="flex items-center gap-2 pt-3 mt-2 border-t border-border/40">
                  {runningTaskId ? (
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1 border-red-500/30 text-red-300 hover:bg-red-500/10" onClick={handleCancel}>
                      <Square className="h-3 w-3" />Cancel
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => handlePreview('distribute')} disabled={previewLoading}>
                        {previewLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Beaker className="h-3 w-3" />}Preview
                      </Button>
                      <Button size="sm" className="h-7 text-xs gap-1 bg-sky-600 hover:bg-sky-500" onClick={() => handleExecute('distribute')} disabled={preview.length === 0}>
                        <Play className="h-3 w-3" />Execute
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Collect Card — Purple */}
            <Card className="border-purple-400/20 overflow-hidden flex flex-col">
              <div className="bg-gradient-to-b from-purple-400/15 to-transparent px-3 py-2 border-b border-purple-400/10">
                <h3 className="text-xs font-bold text-purple-400">Collect</h3>
              </div>
              <CardContent className="px-3 py-3 flex-1 flex flex-col">
                <div className="grid gap-3 flex-1">
                  <Input placeholder="Task name" className="h-7 text-xs" value={collectForm.taskName} onChange={(e) => setCollectForm((f) => ({ ...f, taskName: e.target.value }))} />
                  <GroupSelector label="Source" value={collectForm.sourceGroupId} onChange={(v) => setCollectForm((f) => ({ ...f, sourceGroupId: v }))} />
                  <WalletSelector label="Dest" value={collectForm.destWalletId} onChange={(v) => setCollectForm((f) => ({ ...f, destWalletId: v }))} />
                  <div className="flex rounded-md border border-border overflow-hidden">
                    {(['fixed', 'random', 'splitTotal'] as AmountMode[]).map((m) => (
                      <button key={m} onClick={() => setCollectForm((f) => ({ ...f, mode: m }))} className={`flex-1 py-1 text-[10px] font-medium ${collectForm.mode === m ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground'} ${m !== 'fixed' ? 'border-l border-border' : ''}`}>
                        {m === 'fixed' ? 'Fixed' : m === 'random' ? 'Random' : 'Split Total'}
                      </button>
                    ))}
                  </div>
                  {collectForm.mode === 'fixed' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="TON per wallet" className="h-7 text-xs" value={collectForm.fixedAmount} onChange={(e) => setCollectForm((f) => ({ ...f, fixedAmount: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON</span>
                    </div>
                  )}
                  {collectForm.mode === 'random' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Min" className="h-7 text-xs" value={collectForm.randomMin} onChange={(e) => setCollectForm((f) => ({ ...f, randomMin: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">to</span>
                      <Input type="number" placeholder="Max" className="h-7 text-xs" value={collectForm.randomMax} onChange={(e) => setCollectForm((f) => ({ ...f, randomMax: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON</span>
                    </div>
                  )}
                  {collectForm.mode === 'splitTotal' && (
                    <div className="flex items-center gap-2">
                      <Input type="number" placeholder="Total TON to collect" className="h-7 text-xs" value={collectForm.totalAmount} onChange={(e) => setCollectForm((f) => ({ ...f, totalAmount: e.target.value }))} />
                      <span className="text-xs text-muted-foreground">TON total</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-muted-foreground w-24 shrink-0">Keep min in each</span>
                    <Input type="number" className="h-7 text-xs flex-1" value={collectForm.keepMinimum} onChange={(e) => setCollectForm((f) => ({ ...f, keepMinimum: e.target.value }))} />
                    <span className="text-xs text-muted-foreground">TON</span>
                  </div>
                  <TimingSelector timing={collectForm.timing} setTiming={(v) => setCollectForm((f) => ({ ...f, timing: v }))} stagger={collectForm.stagger} setStagger={(v) => setCollectForm((f) => ({ ...f, stagger: v }))} dmin={collectForm.delayMin} setDmin={(v) => setCollectForm((f) => ({ ...f, delayMin: v }))} dmax={collectForm.delayMax} setDmax={(v) => setCollectForm((f) => ({ ...f, delayMax: v }))} />
                </div>
                <div className="flex items-center gap-2 pt-3 mt-2 border-t border-border/40">
                  {runningTaskId ? (
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1 border-red-500/30 text-red-300 hover:bg-red-500/10" onClick={handleCancel}>
                      <Square className="h-3 w-3" />Cancel
                    </Button>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => handlePreview('collect')} disabled={previewLoading}>
                        {previewLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Beaker className="h-3 w-3" />}Preview
                      </Button>
                      <Button size="sm" className="h-7 text-xs gap-1 bg-purple-600 hover:bg-purple-500" onClick={() => handleExecute('collect')} disabled={preview.length === 0}>
                        <Play className="h-3 w-3" />Execute
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Preview */}
          {preview.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
                <CardTitle className="text-sm">Preview</CardTitle>
                <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => { setPreview([]); setQuoteMeta(null) }}><X className="h-3 w-3" /></Button>
              </CardHeader>
              <CardContent className="px-0 pb-0 pt-1">
                <table className="w-full text-xs">
                  <thead><tr className="border-b border-border bg-muted/20">
                    <th className="px-3 py-1.5 text-left font-medium text-muted-foreground">Wallet</th>
                    <th className="px-3 py-1.5 text-right font-medium text-muted-foreground">Amount</th>
                    {previewMode === 'buy' && <th className="px-3 py-1.5 text-right font-medium text-muted-foreground">Est. Output {quoteMeta?.tokenSymbol ? `(${quoteMeta.tokenSymbol})` : ''}</th>}
                    <th className="px-3 py-1.5 text-right font-medium text-muted-foreground">Delay</th>
                    <th className="px-3 py-1.5 text-right font-medium text-muted-foreground hidden sm:table-cell">Address</th>
                  </tr></thead>
                  <tbody>
                    {preview.map((row, i) => (
                      <tr key={i} className={`border-b border-border/40 last:border-b-0 ${row.warning ? 'bg-amber-500/5' : ''}`}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-foreground">{row.walletName}</div>
                          {row.warning && <div className="text-[10px] text-amber-400">{row.warning}</div>}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-foreground">{row.amountIn}</td>
                        {previewMode === 'buy' && <td className="px-3 py-2 text-right tabular-nums text-emerald-400">{row.minOut || '—'}</td>}
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{row.delay}</td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground hidden sm:table-cell">{row.address.slice(0, 8)}...{row.address.slice(-4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {previewMode === 'buy' && quoteMeta && (
                  <div className="px-3 py-2 border-t border-border space-y-2">
                    {/* DeDust SDK Quote Info */}
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[10px]">
                      <div className="text-muted-foreground">DEX:</div>
                      <div className="text-foreground font-medium">{quoteMeta.dex}</div>
                      <div className="text-muted-foreground">Route:</div>
                      <div className="text-foreground">{quoteMeta.route}</div>
                      {quoteMeta._livePrice !== undefined && <><div className="text-muted-foreground">Live Price:</div><div className="text-emerald-400 font-medium">1 TON = {quoteMeta._livePrice.toFixed(4)} {quoteMeta.tokenSymbol || 'Token'}</div></>}
                      {quoteMeta.tradeFee && <><div className="text-muted-foreground">Pool Fee:</div><div className="text-foreground">{quoteMeta.tradeFee}%</div></>}
                      {quoteMeta.priceImpact && <><div className="text-muted-foreground">Price Impact:</div><div className="text-foreground">{quoteMeta.priceImpact}%</div></>}
                      {quoteMeta.poolAddress && <><div className="text-muted-foreground">Pool:</div><div className="text-foreground font-mono">{quoteMeta.poolAddress.slice(0, 6)}...{quoteMeta.poolAddress.slice(-4)}</div></>}
                      {quoteMeta.vaultAddress && <><div className="text-muted-foreground">Vault:</div><div className="text-foreground font-mono">{quoteMeta.vaultAddress.slice(0, 6)}...{quoteMeta.vaultAddress.slice(-4)}</div></>}
                      <div className="text-muted-foreground">Pool Ready:</div>
                      <div className={quoteMeta.poolReady ? 'text-emerald-400' : 'text-red-400'}>{quoteMeta.poolReady ? 'Yes' : 'No'}</div>
                      <div className="text-muted-foreground">Vault Ready:</div>
                      <div className={quoteMeta.vaultReady ? 'text-emerald-400' : 'text-red-400'}>{quoteMeta.vaultReady ? 'Yes' : 'No'}</div>
                    </div>
                    {/* Totals */}
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground border-t border-border/40 pt-1">
                      <span>Total spend: <span className="font-medium text-foreground">{preview.reduce((s, p) => s + (parseFloat(p.amountIn) || 0), 0).toFixed(2)} TON</span></span>
                      <span>Total est. output: <span className="font-medium text-foreground">{preview.reduce((s, p) => s + (parseFloat(p.minOut || '0') || 0), 0).toFixed(4)} {quoteMeta?.tokenSymbol || 'tokens'}</span></span>
                    </div>
                    {/* Execution warning */}
                    <div className="text-[10px] text-amber-400 bg-amber-500/10 rounded px-2 py-1">
                      Preview only. Execution not implemented yet.
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* Logs */}
          {logs.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
                <CardTitle className="text-sm">Execution Logs</CardTitle>
                <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => setLogs([])}><X className="h-3 w-3" /></Button>
              </CardHeader>
              <CardContent className="px-0 pb-0 pt-1 max-h-48 overflow-auto">
                <div className="divide-y divide-border/40">
                  {logs.map((log, i) => (
                    <div key={i} className="flex items-center gap-2 px-3 py-1.5 text-[10px]">
                      <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${log.status === 'success' ? 'bg-emerald-400' : log.status === 'error' ? 'bg-red-400' : log.status === 'warning' ? 'bg-amber-400' : 'bg-blue-400'}`} />
                      <span className="text-muted-foreground shrink-0">{new Date(log.timestamp).toLocaleTimeString()}</span>
                      <span className="font-medium text-foreground truncate">{log.walletName}</span>
                      <span className="text-muted-foreground truncate">{log.message}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Completed Tasks in Session */}
          {sessionTasks.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
                <CardTitle className="text-sm">Session Tasks</CardTitle>
                <Badge variant="outline" className="text-[10px] h-5">{sessionTasks.length}</Badge>
              </CardHeader>
              <CardContent className="px-0 pb-0 pt-1">
                <div className="divide-y divide-border/40">
                  {sessionTasks.map((task) => {
                    const isExpanded = completedTasks.get(task.id) ?? false
                    const statusColor = task.status === 'completed' ? 'bg-emerald-500/10 text-emerald-400' : task.status === 'failed' ? 'bg-red-500/10 text-red-400' : 'bg-zinc-500/10 text-zinc-400'
                    return (
                      <div key={task.id} className="px-3 py-2">
                        <button
                          onClick={() => setCompletedTasks((prev) => new Map(prev).set(task.id, !isExpanded))}
                          className="w-full flex items-center justify-between hover:bg-muted/30 rounded p-2 transition-colors"
                        >
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${statusColor}`}>{task.status}</span>
                            <span className="font-medium text-foreground truncate">{task.name}</span>
                            <span className="text-[10px] text-muted-foreground shrink-0">({task.walletCount} wallets)</span>
                          </div>
                          <ChevronDown className={`h-3 w-3 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        </button>
                        {isExpanded && (
                          <div className="mt-2 space-y-1 text-[10px] text-muted-foreground border-t border-border/40 pt-2">
                            <div>Mode: <span className="text-foreground">{task.mode}</span></div>
                            <div>Progress: <span className="text-foreground">{task.progress?.done ?? 0}/{task.progress?.total ?? 0}</span></div>
                            {(task as any).errors?.length > 0 && <div className="text-red-400">Errors: {(task as any).errors.length}</div>}
                            {(task as any).results?.length > 0 && <div className="text-emerald-400">Results: {(task as any).results.length}</div>}
                            <div className="text-[9px] text-muted-foreground">Created: {new Date(task.createdAt).toLocaleString()}</div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* History */}
      {tab === 'history' && (
        <>
          <Card className="overflow-hidden">
            <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
              <CardTitle className="text-sm">Task History</CardTitle>
              <Badge variant="outline" className="text-[10px] h-5">{tasks.length}</Badge>
            </CardHeader>
            <CardContent className="px-0 pb-0 pt-1">
              {tasks.length === 0 ? (
                <div className="flex h-24 items-center justify-center text-center"><p className="text-xs text-muted-foreground">No tasks yet</p></div>
              ) : (
                <table className="w-full text-xs">
                  <thead><tr className="border-b border-border bg-muted/20">
                    <th className="px-3 py-1.5 text-left font-medium text-muted-foreground">Task</th>
                    <th className="px-3 py-1.5 text-left font-medium text-muted-foreground">Mode</th>
                    <th className="px-3 py-1.5 text-right font-medium text-muted-foreground">Wallets</th>
                    <th className="px-3 py-1.5 text-left font-medium text-muted-foreground">Status</th>
                    <th className="px-3 py-1.5 text-right font-medium text-muted-foreground">Created</th>
                  </tr></thead>
                  <tbody>
                    {tasks.map((task) => (
                      <tr key={task.id} className={`border-b border-border/40 last:border-b-0 cursor-pointer hover:bg-muted/30 ${task.id === selectedTaskId ? 'bg-muted/20' : ''}`} onClick={() => setSelectedTaskId(task.id === selectedTaskId ? null : task.id)}>
                        <td className="px-3 py-2 font-medium text-foreground">{task.name}</td>
                        <td className="px-3 py-2"><span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-muted">{task.mode}</span></td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{task.walletCount}</td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            task.status === 'completed' ? 'bg-emerald-500/10 text-emerald-400' :
                            task.status === 'failed' ? 'bg-red-500/10 text-red-400' :
                            task.status === 'running' ? 'bg-amber-500/10 text-amber-400' :
                            task.status === 'cancelled' ? 'bg-gray-500/10 text-gray-400' :
                            'bg-blue-500/10 text-blue-400'
                          }`}>{task.status.replace('_', ' ')}</span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{now(task.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          {/* Confirmation Debug Panel */}
          {selectedTask && (
            <Card className="overflow-hidden border-sky-500/20">
              <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">Confirmation Debug</span>
                  <span className="text-[10px] text-muted-foreground">{selectedTask.name}</span>
                </div>
                <div className="flex items-center gap-2">
                  {selectedTask.progress && (
                    <span className="text-[10px] tabular-nums text-muted-foreground">
                      {selectedTask.progress.done}/{selectedTask.progress.total} jobs
                    </span>
                  )}
                  <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => setSelectedTaskId(null)}>
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="px-3 py-3 space-y-3">

                {/* Job results with tx hashes */}
                {selectedTask.results && selectedTask.results.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Job Results</p>
                    <div className="rounded-md border border-border overflow-hidden">
                      <table className="w-full text-[10px]">
                        <thead>
                          <tr className="border-b border-border bg-muted/20">
                            <th className="px-3 py-1 text-left font-medium text-muted-foreground">Wallet</th>
                            <th className="px-3 py-1 text-left font-medium text-muted-foreground">Status</th>
                            <th className="px-3 py-1 text-left font-medium text-muted-foreground">Expected Hash (precomputed)</th>
                            <th className="px-3 py-1 text-left font-medium text-muted-foreground">Error</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedTask.results.map((r, i) => (
                            <tr key={i} className="border-b border-border/40 last:border-b-0">
                              <td className="px-3 py-1.5 font-mono text-muted-foreground">
                                {r.walletAddress
                                  ? `${r.walletAddress.slice(0, 8)}...${r.walletAddress.slice(-6)}`
                                  : r.walletId.slice(0, 10)}
                              </td>
                              <td className="px-3 py-1.5">
                                <span className={`rounded px-1 py-0.5 font-medium ${
                                  r.status === 'success' ? 'bg-emerald-500/10 text-emerald-400' :
                                  r.status === 'failed' ? 'bg-red-500/10 text-red-400' :
                                  'bg-muted text-muted-foreground'
                                }`}>{r.status}</span>
                              </td>
                              <td className="px-3 py-1.5">
                                {r.txHash ? (
                                  <span className="font-mono text-sky-400 break-all" title={r.txHash}>
                                    {r.txHash.slice(0, 20)}...{r.txHash.slice(-8)}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </td>
                              <td className="px-3 py-1.5 text-red-400 truncate max-w-[200px]" title={r.error}>
                                {r.error || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <p className="text-[10px] text-muted-foreground">No job results yet</p>
                )}

                {/* Log entries */}
                {selectedTask.logs.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Execution Logs</p>
                    <div className="rounded-md border border-border bg-muted/10 max-h-40 overflow-y-auto">
                      {selectedTask.logs.map((log, i) => (
                        <div key={i} className="flex items-start gap-2 px-3 py-1 border-b border-border/30 last:border-b-0 text-[10px]">
                          <span className={`mt-0.5 shrink-0 h-1.5 w-1.5 rounded-full ${
                            log.status === 'success' ? 'bg-emerald-400' :
                            log.status === 'error' ? 'bg-red-400' :
                            log.status === 'warning' ? 'bg-amber-400' : 'bg-blue-400'
                          }`} />
                          <span className="text-muted-foreground shrink-0">{new Date(log.timestamp).toLocaleTimeString()}</span>
                          <span className="text-foreground break-all">{log.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="rounded-md border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[10px] text-sky-400">
                  Full confirmation polling logs (all TonAPI hashes per tick) are printed to the Electron main process terminal / DevTools console with prefix <span className="font-mono">[ConfirmMonitor]</span>
                </div>

              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* BUY Confirmation Modal */}
      {buyConfirmOpen && pendingBuyPayload && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-lg border border-border bg-background p-5 shadow-lg space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">Confirm BUY Execution</h3>
              <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => { setBuyConfirmOpen(false); setPendingBuyPayload(null); setBuyConfirmText('') }}><X className="h-4 w-4" /></Button>
            </div>

            <div className="rounded-md border border-amber-500/20 bg-amber-500/5 p-3 text-[11px] space-y-1">
              <p className="font-medium text-amber-400">This will execute a real DeDust swap on mainnet.</p>
              <p className="text-muted-foreground">TON will be sent from your wallet to the DeDust vault. This action is irreversible.</p>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-muted-foreground">Wallet:</span><span className="font-mono text-foreground">{pendingBuyPayload.wallets[0]?.address.slice(0, 6)}...{pendingBuyPayload.wallets[0]?.address.slice(-4)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Token:</span><span className="font-mono text-foreground">{pendingBuyPayload.tokenAddress.slice(0, 6)}...{pendingBuyPayload.tokenAddress.slice(-4)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Amount:</span><span className="text-foreground">{pendingBuyPayload.walletAmounts?.[0]?.amountIn ?? '0'} TON</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Slippage:</span><span className="text-foreground">{pendingBuyPayload.slippage}%</span></div>
              {quoteMeta && (
                <>
                  <div className="flex justify-between"><span className="text-muted-foreground">Pool:</span><span className="font-mono text-foreground">{quoteMeta.poolAddress?.slice(0, 6)}...{quoteMeta.poolAddress?.slice(-4)}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Vault:</span><span className="font-mono text-foreground">{quoteMeta.vaultAddress?.slice(0, 6)}...{quoteMeta.vaultAddress?.slice(-4)}</span></div>
                </>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-[10px] text-muted-foreground">Type <span className="font-bold text-foreground">BUY</span> to confirm:</label>
              <Input
                value={buyConfirmText}
                onChange={(e) => setBuyConfirmText(e.target.value)}
                placeholder="Type BUY"
                className="h-8 text-xs"
              />
            </div>

            <div className="flex gap-2">
              <Button variant="outline" size="sm" className="flex-1 text-xs" onClick={() => { setBuyConfirmOpen(false); setPendingBuyPayload(null); setBuyConfirmText('') }}>Cancel</Button>
              <Button size="sm" className="flex-1 text-xs bg-emerald-600 hover:bg-emerald-500" disabled={buyConfirmText !== 'BUY'} onClick={executeBuyAfterConfirm}>Execute BUY</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
