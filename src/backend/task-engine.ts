/* ─────────────────────────────────────────────────────────────
   TaskEngine
   - Creates and manages task lifecycle
   - Start / pause / cancel tasks
   - Assigns execution jobs to wallets
   - Tracks per-task progress
   - Emits updates for IPC → frontend
   - Persists tasks to JSON file for restart survival
   ───────────────────────────────────────────────────────────── */

import * as fs from 'fs'
import * as path from 'path'
import type { Task, TaskPayload, Job, JobResult, WalletRef } from './types'
import { ExecutionQueue } from './execution-queue'
import type { BroadcastLayer } from './broadcast-layer'
import { ConfirmationMonitor } from './confirmation-monitor'
import type { CacheManager } from './cache-manager'

export type TaskUpdateCallback = (task: Task) => void

function makeId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export class TaskEngine {
  private tasks = new Map<string, Task>()
  private queue: ExecutionQueue
  private confirm: ConfirmationMonitor
  private listeners = new Set<TaskUpdateCallback>()
  private storagePath: string | null = null
  private taskPasswords = new Map<string, string>()
  private taskLastProgressTime = new Map<string, number>() // Track last progress update per task

  constructor(
    queue: ExecutionQueue,
    _broadcast: BroadcastLayer,
    confirm: ConfirmationMonitor,
    _cache: CacheManager,
    storagePath?: string
  ) {
    this.queue = queue
    this.confirm = confirm
    if (storagePath) {
      this.storagePath = path.join(storagePath, 'tasks.json')
      this.loadFromDisk()
    }
    // Auto-cleanup old tasks every 5 minutes
    setInterval(() => this.cleanupOldTasks(), 5 * 60 * 1000)
    // Auto-cancel stuck tasks every 2 minutes
    setInterval(() => this.cancelStuckTasks(), 2 * 60 * 1000)
  }

  private cancelStuckTasks(): void {
    const now = Date.now()
    const stuckTimeout = 30 * 60 * 1000 // 30 minutes
    for (const [id, task] of this.tasks.entries()) {
      if (task.status === 'running') {
        const lastProgress = this.taskLastProgressTime.get(id) ?? task.startedAt ?? task.createdAt
        if (now - lastProgress > stuckTimeout) {
          console.log(`[TaskEngine] Auto-cancelling stuck task ${id} (no progress for 30 minutes)`)
          this.cancelTask(id)
        }
      }
    }
  }

  private cleanupOldTasks(): void {
    const now = Date.now()
    const maxAge = 7 * 24 * 60 * 60 * 1000 // 7 days
    let cleaned = false
    for (const [id, task] of this.tasks.entries()) {
      // Delete completed/failed tasks older than 7 days
      if ((task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') && now - task.createdAt > maxAge) {
        this.tasks.delete(id)
        cleaned = true
      }
    }
    if (cleaned) this.saveToDisk()
  }

  private loadFromDisk(): void {
    if (!this.storagePath || !fs.existsSync(this.storagePath)) return
    try {
      const raw = fs.readFileSync(this.storagePath, 'utf-8')
      const arr: Task[] = JSON.parse(raw)
      for (const t of arr) this.tasks.set(t.id, t)
    } catch { /* ignore corrupt file */ }
  }

  private saveToDisk(): void {
    if (!this.storagePath) return
    try {
      const dir = path.dirname(this.storagePath)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(this.storagePath, JSON.stringify(this.getAllTasks(), null, 2))
    } catch { /* ignore */ }
  }

  /* ── Event subscription ── */

  onUpdate(cb: TaskUpdateCallback): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private emit(task: Task): void {
    for (const cb of this.listeners) cb(task)
  }

  /* ── Task CRUD ── */

  createTask(payload: TaskPayload): Task {
    const task: Task = {
      id: payload.id,
      payload,
      status: 'pending',
      createdAt: Date.now(),
      progress: { done: 0, total: payload.wallets.length },
      errors: [],
      results: [],
    }
    this.tasks.set(task.id, task)
    this.saveToDisk()
    return task
  }

  getTask(id: string): Task | undefined {
    return this.tasks.get(id)
  }

  getAllTasks(): Task[] {
    return Array.from(this.tasks.values()).sort((a, b) => b.createdAt - a.createdAt)
  }

  deleteTask(id: string): boolean {
    const task = this.tasks.get(id)
    if (!task) return false
    if (task.status === 'running') this.cancelTask(id)
    const result = this.tasks.delete(id)
    if (result) this.saveToDisk()
    return result
  }

  /* ── Task lifecycle ── */

  getVaultPassword(taskId: string): string | undefined {
    return this.taskPasswords.get(taskId)
  }

  clearVaultPassword(taskId: string): void {
    this.taskPasswords.delete(taskId)
  }

  async startTask(taskId: string, vaultPassword?: string): Promise<boolean> {
    const task = this.tasks.get(taskId)
    if (!task || task.status === 'running') return false

    if (vaultPassword) {
      this.taskPasswords.set(taskId, vaultPassword)
    }

    task.status = 'running'
    task.startedAt = Date.now()
    task.progress.done = 0
    task.errors = []
    task.results = []
    this.taskLastProgressTime.set(taskId, Date.now())
    this.emit(task)
    this.saveToDisk()

    const jobs = this.buildJobs(task)
    task.progress.total = jobs.length

    for (const job of jobs) {
      this.queue
        .submit(job)
        .then((result) => this.onJobComplete(task, result))
        .catch((err) => this.onJobError(task, err))
    }

    return true
  }

  pauseTask(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task || task.status !== 'running') return false
    task.status = 'paused'
    this.emit(task)
    this.saveToDisk()
    return true
  }

  cancelTask(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task || task.status === 'cancelled' || task.status === 'completed') return false

    this.clearVaultPassword(taskId)
    const cancelledCount = this.queue.cancelAllForTask(taskId)
    task.status = 'cancelled'
    task.completedAt = Date.now()
    this.emit(task)
    this.saveToDisk()
    return cancelledCount > 0 || true
  }

  /* ── Job building ── */

  private buildJobs(task: Task): Job[] {
    return task.payload.wallets.map((wallet) => ({
      id: makeId(),
      taskId: task.id,
      wallet,
      status: 'queued',
      payload: this.buildJobPayload(task.payload, wallet),
      attempt: 0,
      maxAttempts: 2,
      createdAt: Date.now(),
    }))
  }

  private buildJobPayload(taskPayload: TaskPayload, _wallet: WalletRef): unknown {
    // Full payload for the executor including timing for simulation
    return {
      type: taskPayload.type,
      tokenAddress: taskPayload.tokenAddress,
      dex: taskPayload.dex,
      slippage: taskPayload.slippage,
      amountMode: taskPayload.amountMode,
      fixedAmount: taskPayload.fixedAmount,
      randomMin: taskPayload.randomMin,
      randomMax: taskPayload.randomMax,
      totalAmount: taskPayload.totalAmount,
      keepMinimumTon: taskPayload.keepMinimumTon,
      sourceWallet: taskPayload.sourceWallet,
      timing: taskPayload.timing,
      staggerDelayMin: taskPayload.staggerDelayMin,
      staggerDelayMax: taskPayload.staggerDelayMax,
      walletAmounts: taskPayload.walletAmounts,
    }
  }

  /* ── Job result handling ── */

  private onJobComplete(task: Task, result: JobResult): void {
    if (task.status === 'cancelled') return
    task.results.push(result)
    task.progress.done++
    this.taskLastProgressTime.set(task.id, Date.now())

    if (result.txHash && result.walletAddress) {
      const monitorAddress =
        task.payload.type === 'distribute' && task.payload.sourceWallet
          ? task.payload.sourceWallet.address
          : result.walletAddress

      this.confirm.track(result.txHash, result.walletId, monitorAddress, result.jobId, task.id, (confirm) => {
        if (confirm.confirmed) {
          this.emit(task)
        }
      })
    }

    if (task.progress.done >= task.progress.total) {
      const allSuccess = task.results.every((r) => r.status === 'success')
      task.status = allSuccess ? 'completed' : 'failed'
      task.completedAt = Date.now()
      this.clearVaultPassword(task.id)
    }
    this.emit(task)
    this.saveToDisk()
  }

  private onJobError(task: Task, err: Error): void {
    if (task.status === 'cancelled') return
    task.errors.push(err.message)
    task.progress.done++
    this.taskLastProgressTime.set(task.id, Date.now())
    if (task.progress.done >= task.progress.total) {
      task.status = 'failed'
      task.completedAt = Date.now()
      this.clearVaultPassword(task.id)
    }
    this.emit(task)
    this.saveToDisk()
  }

  /* ── Stats ── */

  getStats(): { total: number; running: number; pending: number; completed: number; failed: number } {
    const all = this.getAllTasks()
    return {
      total: all.length,
      running: all.filter((t) => t.status === 'running').length,
      pending: all.filter((t) => t.status === 'pending').length,
      completed: all.filter((t) => t.status === 'completed').length,
      failed: all.filter((t) => t.status === 'failed').length,
    }
  }
}
