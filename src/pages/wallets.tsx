import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Copy,
  Download,
  Eye,
  FolderPlus,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { generateTonWallet } from '@/lib/ton-wallet'
import { encryptSecret, decryptSecret, hashPassword, verifyPassword, type EncryptedBlob } from '@/lib/vault'
import { refreshSelected, refreshAll, cancelRefresh } from '@/lib/backend-service'
import { useAppStore } from '@/lib/app-store'
import { useToast } from '@/lib/toast'

const STORAGE_KEY = 'wormr:wallets'
const STORAGE_SELECTED = 'wormr:selectedGroup'
const STORAGE_VAULT_HASH = 'wormr:vaultHash'

/* ─── Types ─── */
interface WalletItem {
  id: string
  name: string
  address: string
  publicKey: string
  encryptedMnemonic: EncryptedBlob | null
  format?: 'W5R1'
  balance: string
  tokenCount: number
  status: 'Active' | 'Inactive'
}

interface WalletGroup {
  id: string
  name: string
  wallets: WalletItem[]
}

/* ─── Helpers ─── */
function makeId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function padNum(n: number, len: number): string {
  return String(n).padStart(len, '0')
}

/* ─── Initial data ─── */
const initialGroups: WalletGroup[] = [
  {
    id: 'g1',
    name: 'Alpha Traders',
    wallets: [
      { id: 'w1', name: 'Wallet 001', address: 'EQAaH15KNl9iP4B1H9E4z...', publicKey: 'a1b2c3...', encryptedMnemonic: null, balance: '0.00', tokenCount: 0, status: 'Active' },
      { id: 'w2', name: 'Wallet 002', address: 'EQBbI26LOm2jQ5C2F0A5a...', publicKey: 'd4e5f6...', encryptedMnemonic: null, balance: '0.00', tokenCount: 0, status: 'Active' },
    ],
  },
  {
    id: 'g2',
    name: 'Beta Holders',
    wallets: [
      { id: 'w3', name: 'Wallet 003', address: 'EQCcJ37MPn3kR6D3G1B6b...', publicKey: 'g7h8i9...', encryptedMnemonic: null, balance: '0.00', tokenCount: 0, status: 'Active' },
    ],
  },
  {
    id: 'g3',
    name: 'Gamma Snipers',
    wallets: [],
  },
]

function loadGroups(): WalletGroup[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return JSON.parse(raw) as WalletGroup[]
  } catch {
    /* ignore corrupt storage */
  }
  return initialGroups
}

function loadSelected(): string {
  try {
    const raw = localStorage.getItem(STORAGE_SELECTED)
    if (raw) return raw
  } catch {
    /* ignore */
  }
  return 'g1'
}

/* ─── Component ─── */
export function Wallets() {
  const toast = useToast()
  const [groups, setGroups] = useState<WalletGroup[]>(loadGroups)
  const [selectedGroupId, setSelectedGroupId] = useState<string>(loadSelected)
  const [search, setSearch] = useState('')

  /* ─── Persist to localStorage ─── */
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(groups))
  }, [groups])

  useEffect(() => {
    localStorage.setItem(STORAGE_SELECTED, selectedGroupId)
  }, [selectedGroupId])

  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')

  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [editGroupName, setEditGroupName] = useState('')

  const [showAddWallet, setShowAddWallet] = useState(false)
  const [newWalletName, setNewWalletName] = useState('')
  const [newWalletAddress, setNewWalletAddress] = useState('')

  const [showGenerate, setShowGenerate] = useState(false)
  const [generateCount, setGenerateCount] = useState(1)
  const [generating, setGenerating] = useState(false)

  /* ─── Vault state ─── */
  const [vaultPassword, setVaultPassword] = useState(() => {
    try { return sessionStorage.getItem('wormr:vaultPassword') || '' } catch { return '' }
  })
  const [showVaultSetup, setShowVaultSetup] = useState(false)
  const [vaultInput, setVaultInput] = useState('')
  const [vaultConfirm, setVaultConfirm] = useState('')
  const [vaultError, setVaultError] = useState('')
  const [vaultLoading, setVaultLoading] = useState(false)
  const [vaultExists, setVaultExists] = useState(() => {
    try { return !!localStorage.getItem(STORAGE_VAULT_HASH) } catch { return false }
  })

  useEffect(() => {
    const storedPassword = sessionStorage.getItem('wormr:vaultPassword')
    if (storedPassword) {
      setVaultPassword(storedPassword)
    }
  }, [])

  useEffect(() => {
    if (vaultPassword) {
      try { sessionStorage.setItem('wormr:vaultPassword', vaultPassword) } catch { /* ignore */ }
    }
  }, [])

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'wormr:vaultPassword' && e.newValue) {
        setVaultPassword(e.newValue)
      }
    }
    window.addEventListener('storage', handleStorageChange)
    return () => window.removeEventListener('storage', handleStorageChange)
  }, [])

  const [backupDismissed, setBackupDismissed] = useState(false)

  /* ─── Export phrases state ─── */
  const [showExportPhrases, setShowExportPhrases] = useState(false)
  const [exportPhraseInput, setExportPhraseInput] = useState('')
  const [exportPhraseError, setExportPhraseError] = useState('')

  /* ─── Balance refresh state from global store ─── */
  const { state } = useAppStore()
  const refreshing = state.refresh?.isRefreshing ?? false
  const [refreshError, setRefreshError] = useState('')

  const selectedGroup = groups.find((g) => g.id === selectedGroupId)

  const hasSecrets = groups.some((g) => g.wallets.some((w) => w.encryptedMnemonic !== null))

  const groupTotal = selectedGroup
    ? selectedGroup.wallets.reduce((sum, w) => sum + (parseFloat(w.balance) || 0), 0).toFixed(4)
    : '0.0000'

  const filteredWallets =
    selectedGroup?.wallets.filter((w) => {
      const q = search.toLowerCase()
      return w.name.toLowerCase().includes(q) || w.address.toLowerCase().includes(q)
    }) ?? []

  /* ─── Actions ─── */
  function createGroup() {
    const name = newGroupName.trim()
    if (!name) return
    setGroups((prev) => [...prev, { id: makeId(), name, wallets: [] }])
    setNewGroupName('')
    setCreatingGroup(false)
  }

  function renameGroup(id: string) {
    const name = editGroupName.trim()
    if (!name) return
    setGroups((prev) => prev.map((g) => (g.id === id ? { ...g, name } : g)))
    setEditingGroupId(null)
  }

  function deleteGroup(id: string) {
    setGroups((prev) => {
      const next = prev.filter((g) => g.id !== id)
      if (selectedGroupId === id) {
        setSelectedGroupId(next[0]?.id ?? '')
      }
      return next
    })
  }

  function addWallet() {
    if (!selectedGroup || !newWalletName.trim() || !newWalletAddress.trim()) return
    const wallet: WalletItem = {
      id: makeId(),
      name: newWalletName.trim(),
      address: newWalletAddress.trim(),
      publicKey: '',
      encryptedMnemonic: null,
      balance: '0.00',
      tokenCount: 0,
      status: 'Active',
    }
    setGroups((prev) =>
      prev.map((g) => (g.id === selectedGroup.id ? { ...g, wallets: [...g.wallets, wallet] } : g))
    )
    setNewWalletName('')
    setNewWalletAddress('')
    setShowAddWallet(false)
  }

  async function generateWallets() {
    if (!selectedGroup || !vaultPassword) {
      setVaultInput('')
      setVaultConfirm('')
      setVaultError('')
      setShowVaultSetup(true)
      return
    }
    const count = Math.max(1, Math.min(100, generateCount))
    setGenerating(true)
    const startIndex = selectedGroup.wallets.length + 1
    const newWallets: WalletItem[] = []

    for (let i = 0; i < count; i++) {
      const tonWallet = await generateTonWallet()
      const encrypted = await encryptSecret(new TextEncoder().encode(tonWallet.mnemonic), vaultPassword)
      newWallets.push({
        id: makeId(),
        name: `Wallet ${padNum(startIndex + i, 3)}`,
        address: tonWallet.address,
        publicKey: tonWallet.publicKey,
        encryptedMnemonic: encrypted,
        format: tonWallet.format,
        balance: '0.00',
        tokenCount: 0,
        status: 'Active',
      })
    }

    setGroups((prev) =>
      prev.map((g) => (g.id === selectedGroup.id ? { ...g, wallets: [...g.wallets, ...newWallets] } : g))
    )
    setGenerating(false)
    setShowGenerate(false)
    setGenerateCount(1)
    toast.success(`Generated ${count} Wallet${count > 1 ? 's' : ''}`, `Added to ${selectedGroup.name}. Mnemonics are encrypted with your vault password.`)
  }

  async function setupVault() {
    if (!vaultInput.trim()) {
      setVaultError('Password is required')
      return
    }
    if (vaultInput.length < 8) {
      setVaultError('Min 8 characters')
      return
    }
    if (vaultInput !== vaultConfirm) {
      setVaultError('Passwords do not match')
      return
    }
    setVaultLoading(true)
    setVaultError('')
    try {
      const hash = await hashPassword(vaultInput)
      localStorage.setItem(STORAGE_VAULT_HASH, hash)
      try { sessionStorage.setItem('wormr:vaultPassword', vaultInput) } catch { /* ignore */ }
      setVaultExists(true)
      setVaultPassword(vaultInput)
      setVaultInput('')
      setVaultConfirm('')
      setShowVaultSetup(false)
      toast.success('Vault Created', 'Your vault password is now active. You can generate encrypted wallets.')
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to create vault')
      toast.error('Vault Error', err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setVaultLoading(false)
    }
  }

  async function unlockVault() {
    if (!vaultInput.trim()) {
      setVaultError('Password is required')
      return
    }
    const stored = localStorage.getItem(STORAGE_VAULT_HASH)
    if (!stored) {
      setVaultError('No vault found')
      return
    }
    setVaultLoading(true)
    setVaultError('')
    try {
      const ok = await verifyPassword(vaultInput, stored)
      if (!ok) {
        setVaultError('Wrong password')
        toast.error('Unlock Failed', 'The password you entered is incorrect')
        return
      }
      try { sessionStorage.setItem('wormr:vaultPassword', vaultInput) } catch { /* ignore */ }
      setVaultPassword(vaultInput)
      setVaultInput('')
      setShowVaultSetup(false)
      toast.success('Vault Unlocked', 'You can now generate and manage encrypted wallets.')
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Failed to unlock vault')
      toast.error('Unlock Error', err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setVaultLoading(false)
    }
  }

  function removeWallet(walletId: string) {
    if (!selectedGroup) return
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup.id ? { ...g, wallets: g.wallets.filter((w) => w.id !== walletId) } : g
      )
    )
  }

  async function copyAddress(addr: string) {
    try {
      await navigator.clipboard.writeText(addr)
    } catch {
      /* noop */
    }
  }

  async function refreshSelectedBalances() {
    if (!selectedGroup || selectedGroup.wallets.length === 0) return
    setRefreshError('')
    await refreshSelected(
      selectedGroup.id,
      selectedGroup.wallets.map((w) => ({ id: w.id, address: w.address }))
    )
  }

  async function refreshAllBalances() {
    setRefreshError('')
    if (groups.length === 0) return
    await refreshAll(
      groups.map((g) => ({
        id: g.id,
        wallets: g.wallets.map((w) => ({ id: w.id, address: w.address })),
      }))
    )
  }

  async function handleCancelRefresh() {
    await cancelRefresh()
    setRefreshError('')
    toast.info('Refresh Cancelled', 'Balance refresh has been stopped')
  }

  async function exportPlainPhrases() {
    if (!selectedGroup) return
    const password = vaultPassword || exportPhraseInput
    if (!password) {
      setShowExportPhrases(true)
      return
    }
    const entries: { name: string; address: string; mnemonic: string; format?: 'W5R1' }[] = []
    for (const w of selectedGroup.wallets) {
      if (!w.encryptedMnemonic) continue
      try {
        const decrypted = await decryptSecret(w.encryptedMnemonic, password)
        const mnemonic = new TextDecoder().decode(decrypted)
        entries.push({ name: w.name, address: w.address, mnemonic, format: w.format })
      } catch {
        setExportPhraseError('Wrong vault password')
        return
      }
    }
    if (entries.length === 0) {
      setExportPhraseError('No encrypted wallets in this group')
      return
    }
    const lines = entries.map((e) => {
      const fmt = e.format === 'W5R1' ? 'Format: TON W5 (Wallet V5 R1)' : 'Format: TON V4 (Legacy)'
      return `${e.name}\n${fmt}\nAddress: ${e.address}\nMnemonic: ${e.mnemonic}\n`
    })
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `wormr-phrases-${selectedGroup.name}-${new Date().toISOString().slice(0, 10)}.txt`
    a.click()
    URL.revokeObjectURL(url)
    setExportPhraseInput('')
    setExportPhraseError('')
    setShowExportPhrases(false)
  }

  function exportEncryptedBackup() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        wallets: g.wallets.map((w) => ({
          id: w.id,
          name: w.name,
          address: w.address,
          publicKey: w.publicKey,
          encryptedMnemonic: w.encryptedMnemonic,
        })),
      })),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `wormr-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    setBackupDismissed(true)
  }

  /* ─── Render ─── */
  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-foreground">Wallets</h1>
          <p className="text-xs text-muted-foreground">Manage groups and keys</p>
        </div>
        {creatingGroup ? (
          <div className="flex items-center gap-2">
            <Input
              autoFocus
              placeholder="Group name"
              className="h-7 w-40 text-xs"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') createGroup()
                if (e.key === 'Escape') {
                  setCreatingGroup(false)
                  setNewGroupName('')
                }
              }}
            />
            <Button size="sm" className="h-7 px-2 text-xs" onClick={createGroup}>
              <Plus className="h-3 w-3" />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { setCreatingGroup(false); setNewGroupName('') }}>
              <X className="h-3 w-3" />
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setCreatingGroup(true)}>
            <FolderPlus className="h-3 w-3" />Group
          </Button>
        )}
      </div>

      {/* Backup warning */}
      {hasSecrets && !backupDismissed && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="flex-1">
              <p className="text-xs font-medium text-amber-300">Back up your wallet secrets</p>
              <p className="text-[10px] text-amber-300/70">Private keys are encrypted in-app. Export an encrypted backup now — there is no recovery if this device is lost.</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button size="sm" className="h-6 gap-1 text-[10px] bg-amber-500/20 text-amber-300 hover:bg-amber-500/30" onClick={exportEncryptedBackup}>
                <Download className="h-3 w-3" />Export
              </Button>
              <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-amber-300/70 hover:text-amber-300" onClick={() => setBackupDismissed(true)}>
                <X className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Group selector */}
      <div className="flex flex-wrap items-center gap-1.5">
        {groups.map((group) => {
          const isSelected = group.id === selectedGroupId
          const isEditing = editingGroupId === group.id
          return (
            <div key={group.id} className="flex items-center">
              {isEditing ? (
                <div className="flex items-center gap-1">
                  <Input autoFocus className="h-6 w-28 text-xs px-2 py-0" value={editGroupName} onChange={(e) => setEditGroupName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') renameGroup(group.id); if (e.key === 'Escape') setEditingGroupId(null) }} />
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0" onClick={() => renameGroup(group.id)}><Plus className="h-3 w-3" /></Button>
                </div>
              ) : (
                <button onClick={() => setSelectedGroupId(group.id)} className={`relative flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${isSelected ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'}`}>
                  <span>{group.name}</span>
                  <Badge variant="outline" className="text-[10px] h-4 px-1">{group.wallets.length}</Badge>
                </button>
              )}
              {isSelected && !isEditing && (
                <div className="ml-0.5 flex items-center">
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground" onClick={() => { setEditGroupName(group.name); setEditingGroupId(group.id) }}><Pencil className="h-3 w-3" /></Button>
                  <Button size="sm" variant="ghost" className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive" onClick={() => deleteGroup(group.id)}><Trash2 className="h-3 w-3" /></Button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Refresh error */}
      {refreshError && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[10px] text-red-300">
          {refreshError}
        </div>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search wallets..." className="h-7 pl-7 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex items-center gap-2">
          {refreshing ? (
            <Button size="sm" variant="outline" className="h-7 gap-1 text-xs border-red-500/30 text-red-300 hover:bg-red-500/10" onClick={handleCancelRefresh}>
              <X className="h-3 w-3" />Cancel
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={refreshSelectedBalances}>
                <RefreshCw className="h-3 w-3" />Refresh
              </Button>
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={refreshAllBalances}>
                <RefreshCw className="h-3 w-3" />All
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setShowGenerate((s) => !s)}>
            <Wand2 className="h-3 w-3" />Generate
          </Button>
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setShowAddWallet((s) => !s)}>
            <Plus className="h-3 w-3" />Add
          </Button>
          {hasSecrets && (
            <>
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={exportEncryptedBackup}>
                <Download className="h-3 w-3" />Backup
              </Button>
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={exportPlainPhrases}>
                <Eye className="h-3 w-3" />Phrases
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Generate panel */}
      {showGenerate && selectedGroup && (
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
            <CardTitle className="text-xs">Generate Wallets</CardTitle>
            <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => setShowGenerate(false)}><X className="h-3 w-3" /></Button>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3 px-3 py-2">
            {!vaultPassword ? (
              <div className="flex items-center gap-2 text-xs text-amber-400">
                <Lock className="h-3 w-3" />
                <span>A vault password is required before generating wallets.</span>
                <Button size="sm" className="h-6 text-[10px] px-2" onClick={() => { setVaultInput(''); setVaultConfirm(''); setVaultError(''); setShowVaultSetup(true) }}>
                  {vaultExists ? 'Unlock Vault' : 'Set Password'}
                </Button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Count</span>
                  <Input type="number" min={1} max={100} className="h-6 w-16 text-xs" value={generateCount} onChange={(e) => setGenerateCount(Number(e.target.value))} />
                </div>
                <span className="text-[10px] text-muted-foreground">into {selectedGroup.name}</span>
                <Button size="sm" className="h-6 text-[10px] px-2 ml-auto" onClick={generateWallets} disabled={generating}>
                  {generating ? 'Generating...' : 'Generate'}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Add wallet panel */}
      {showAddWallet && selectedGroup && (
        <Card className="overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
            <CardTitle className="text-xs">Add Wallet</CardTitle>
            <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => setShowAddWallet(false)}><X className="h-3 w-3" /></Button>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2 px-3 py-2">
            <Input placeholder="Name" className="h-6 w-32 text-xs" value={newWalletName} onChange={(e) => setNewWalletName(e.target.value)} />
            <Input placeholder="TON address" className="h-6 flex-1 min-w-[200px] text-xs" value={newWalletAddress} onChange={(e) => setNewWalletAddress(e.target.value)} />
            <Button size="sm" className="h-6 text-[10px] px-2" onClick={addWallet}>Add</Button>
          </CardContent>
        </Card>
      )}

      {/* Vault setup / unlock modal */}
      {showVaultSetup && (
        <Card className="overflow-hidden border border-amber-500/30">
          <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-400" />
              <CardTitle className="text-sm">{vaultExists ? 'Unlock Vault' : 'Vault Password'}</CardTitle>
            </div>
            <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => { setShowVaultSetup(false); setVaultError('') }}><X className="h-3 w-3" /></Button>
          </CardHeader>
          <CardContent className="px-3 py-3 space-y-2">
            {vaultExists ? (
              <>
                <p className="text-[10px] text-muted-foreground">Your vault is locked. Enter your password to continue.</p>
                <Input type="password" placeholder="Vault password" className="h-7 text-xs" value={vaultInput} onChange={(e) => setVaultInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !vaultLoading) unlockVault() }} disabled={vaultLoading} />
                {vaultError && <p className="text-[10px] text-red-400">{vaultError}</p>}
                <Button size="sm" className="h-7 text-xs w-full" onClick={unlockVault} disabled={vaultLoading}>
                  {vaultLoading ? 'Verifying...' : 'Unlock Vault'}
                </Button>
              </>
            ) : (
              <>
                <p className="text-[10px] text-muted-foreground">This password encrypts all wallet private keys. It is never stored on disk — keep it safe.</p>
                <Input type="password" placeholder="Password (min 8 chars)" className="h-7 text-xs" value={vaultInput} onChange={(e) => setVaultInput(e.target.value)} disabled={vaultLoading} />
                <Input type="password" placeholder="Confirm password" className="h-7 text-xs" value={vaultConfirm} onChange={(e) => setVaultConfirm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !vaultLoading) setupVault() }} disabled={vaultLoading} />
                {vaultError && <p className="text-[10px] text-red-400">{vaultError}</p>}
                <Button size="sm" className="h-7 text-xs w-full" onClick={setupVault} disabled={vaultLoading}>
                  {vaultLoading ? 'Creating vault...' : 'Create Vault'}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Export phrases modal */}
      {showExportPhrases && selectedGroup && (
        <Card className="overflow-hidden border border-red-500/30">
          <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-red-400" />
              <CardTitle className="text-sm">Export Plain Phrases</CardTitle>
            </div>
            <Button variant="ghost" size="sm" className="h-5 w-5 p-0" onClick={() => { setShowExportPhrases(false); setExportPhraseError(''); setExportPhraseInput('') }}><X className="h-3 w-3" /></Button>
          </CardHeader>
          <CardContent className="px-3 py-3 space-y-2">
            <div className="rounded bg-red-500/10 px-2 py-1.5 text-[10px] text-red-300">
              Warning: this exports unencrypted 24-word phrases. Store this file securely and delete it after use.
            </div>
            {!vaultPassword && (
              <Input type="password" placeholder="Vault password" className="h-7 text-xs" value={exportPhraseInput} onChange={(e) => setExportPhraseInput(e.target.value)} />
            )}
            {exportPhraseError && <p className="text-[10px] text-red-400">{exportPhraseError}</p>}
            <Button size="sm" className="h-7 text-xs w-full" onClick={exportPlainPhrases}>Download Phrases</Button>
          </CardContent>
        </Card>
      )}

      {/* Wallet table */}
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-row items-center justify-between py-2 px-3 pb-0">
          <CardTitle className="text-sm">{selectedGroup ? selectedGroup.name : 'No group'}</CardTitle>
          <div className="flex items-center gap-2">
            <span className="text-[10px] tabular-nums text-muted-foreground">{groupTotal} TON</span>
            <Badge variant="outline" className="text-[10px] h-5">{filteredWallets.length} wallets</Badge>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0 pt-1">
          {filteredWallets.length === 0 ? (
            <div className="flex h-32 flex-col items-center justify-center text-center">
              <p className="text-xs text-muted-foreground">No wallets</p>
              <p className="text-[10px] text-muted-foreground/60">Generate or add a wallet to begin</p>
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/20">
                  <th className="px-3 py-1.5 text-left font-medium text-muted-foreground">Name</th>
                  <th className="px-3 py-1.5 text-left font-medium text-muted-foreground">Address</th>
                  <th className="px-3 py-1.5 text-right font-medium text-muted-foreground hidden sm:table-cell">Balance</th>
                  <th className="px-3 py-1.5 text-right font-medium text-muted-foreground hidden md:table-cell">Tokens</th>
                  <th className="px-3 py-1.5 text-right font-medium text-muted-foreground hidden lg:table-cell">Key</th>
                  <th className="px-3 py-1.5 text-right font-medium text-muted-foreground">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredWallets.map((wallet) => (
                  <tr key={wallet.id} className="border-b border-border/40 last:border-b-0">
                    <td className="px-3 py-2 font-medium text-foreground">{wallet.name}</td>
                    <td className="px-3 py-2">
                      <span className="font-mono text-muted-foreground" title={wallet.address}>
                        {wallet.address.slice(0, 6)}...{wallet.address.slice(-6)}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-foreground hidden sm:table-cell">{wallet.balance} TON</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground hidden md:table-cell">{wallet.tokenCount}</td>
                    <td className="px-3 py-2 text-right hidden lg:table-cell">
                      {wallet.encryptedMnemonic ? (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-400">
                          <Lock className="h-2.5 w-2.5" />Encrypted
                        </span>
                      ) : (
                        <span className="text-[10px] text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="sm" className="h-5 w-5 p-0 text-muted-foreground hover:text-foreground" onClick={() => copyAddress(wallet.address)} title="Copy address"><Copy className="h-3 w-3" /></Button>
                        <Button variant="ghost" size="sm" className="h-5 w-5 p-0 text-muted-foreground hover:text-destructive" onClick={() => removeWallet(wallet.id)} title="Remove"><Trash2 className="h-3 w-3" /></Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
