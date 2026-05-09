import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Server, Activity, Clock, CheckCircle, XCircle } from 'lucide-react'
import {
  getProviderConfig,
  setProviderConfig,
  testConnection,
} from '@/lib/backend-service'
import type { ProviderConfig } from '@/backend/types'
import { useToast } from '@/lib/toast'


export function Settings() {
  const toast = useToast()
  const [config, setConfigState] = useState<ProviderConfig>({ provider: 'tonapi', apiKey: '', testnet: false })
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; latencyMs: number; error?: string } | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    getProviderConfig().then((cfg) => {
      setConfigState({ ...cfg, provider: 'tonapi' })
    })
  }, [])

  async function handleTest() {
    setTesting(true)
    setTestResult(null)
    try {
      const result = await testConnection()
      setTestResult(result)
      if (result.success) {
        toast.success('Connection OK', `Latency: ${result.latencyMs}ms`)
      } else {
        toast.error('Connection Failed', result.error)
      }
    } catch (err) {
      setTestResult({ success: false, latencyMs: 0, error: String(err) })
      toast.error('Test Error', String(err))
    } finally {
      setTesting(false)
    }
  }

  async function handleSave() {
    await setProviderConfig({ ...config, provider: 'tonapi' })
    setSaved(true)
    toast.success('Settings Saved', 'Provider configuration updated. Testing connection...')
    setTimeout(() => setSaved(false), 2000)
    // Auto-test connection after save
    setTimeout(() => handleTest(), 500)
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-foreground">Settings</h1>
        <p className="text-xs text-muted-foreground">Global configuration</p>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between py-3 px-4 pb-0">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-muted-foreground" />
            <CardTitle className="text-sm">RPC / Provider Settings</CardTitle>
          </div>
          <Badge variant="outline" className="text-[10px] h-5">TonAPI</Badge>
        </CardHeader>
        <CardContent className="px-4 py-4">
          <div className="grid gap-4 max-w-lg">
            {/* Provider info */}
            <div className="space-y-1">
              <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Provider</label>
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted/20 px-3 py-2">
                <span className="text-xs font-medium text-foreground">TonAPI</span>
                <span className="text-[10px] text-muted-foreground">— tonconsole.com</span>
              </div>
            </div>

            {/* API Key */}
            <div className="space-y-1">
              <label className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">API Key</label>
              <Input
                type="password"
                placeholder="Enter TonAPI key from tonconsole.com"
                className="h-7 text-xs font-mono"
                value={config.apiKey}
                onChange={(e) => setConfigState((c) => ({ ...c, apiKey: e.target.value }))}
              />
              <p className="text-[10px] text-muted-foreground">Get your key at tonconsole.com → API Keys</p>
            </div>

            {/* Testnet */}
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <div>
                <p className="text-xs font-medium text-foreground">Testnet</p>
                <p className="text-[10px] text-muted-foreground">Use testnet.tonapi.io endpoints</p>
              </div>
              <button
                onClick={() => setConfigState((c) => ({ ...c, testnet: !c.testnet }))}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  config.testnet ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    config.testnet ? 'translate-x-4' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Test connection result */}
            {testResult && (
              <div className={`flex items-center gap-2 rounded-md border px-3 py-2 text-[10px] ${
                testResult.success
                  ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-400'
                  : 'border-red-500/20 bg-red-500/5 text-red-400'
              }`}>
                {testResult.success ? (
                  <>
                    <CheckCircle className="h-3 w-3 shrink-0" />
                    <span>Connected in {testResult.latencyMs}ms</span>
                  </>
                ) : (
                  <>
                    <XCircle className="h-3 w-3 shrink-0" />
                    <span>{testResult.error || 'Connection failed'}</span>
                  </>
                )}
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={handleTest}
                disabled={testing}
              >
                {testing ? (
                  <Activity className="h-3 w-3 animate-pulse" />
                ) : (
                  <Activity className="h-3 w-3" />
                )}
                Test Connection
              </Button>
              <Button
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={handleSave}
              >
                {saved ? 'Saved' : 'Save'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Status card */}
      <Card className="bg-muted/20">
        <CardContent className="px-4 py-3">
          <div className="flex flex-wrap items-center gap-6 text-xs">
            <div className="flex items-center gap-1.5">
              {testResult?.success ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <span className="text-emerald-400">Online</span>
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-red-400" />
                  <span className="text-red-400">Offline</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Clock className="h-3 w-3" />
              <span>Latency: {testResult ? `${testResult.latencyMs}ms` : '—'}</span>
            </div>
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <Activity className="h-3 w-3" />
              <span>Last success: {testResult?.success ? 'Just now' : 'Never'}</span>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
