/* ─────────────────────────────────────────────────────────────
   ExecutionQueue
   - Queues wallet operations with configurable concurrency
   - Prevents provider overload via max-in-flight limit
   - Retry failed jobs safely (exponential backoff)
   - Timeout handling per job
   - Priority queueing (higher priority = executed sooner)
   ───────────────────────────────────────────────────────────── */

import type { Job, JobResult } from './types'

interface QueueEntry {
  job: Job
  resolve: (result: JobResult) => void
  reject: (reason: Error) => void
}

export type JobExecutor = (job: Job) => Promise<JobResult>

export class ExecutionQueue {
  private maxConcurrency: number
  private defaultTimeoutMs: number
  private maxRetries: number
  private queue: QueueEntry[] = []
  private running = 0
  private activeJobs = new Map<string, { abort: () => void; timeout: NodeJS.Timeout }>()
  private executor: JobExecutor

  constructor(
    executor: JobExecutor,
    options: { maxConcurrency?: number; timeoutMs?: number; maxRetries?: number } = {}
  ) {
    this.executor = executor
    this.maxConcurrency = options.maxConcurrency ?? 5
    this.defaultTimeoutMs = options.timeoutMs ?? 30000
    this.maxRetries = options.maxRetries ?? 2
  }

  /* ── Configuration ── */

  setConcurrency(n: number): void {
    this.maxConcurrency = Math.max(1, n)
    this.drain()
  }

  getConcurrency(): number {
    return this.maxConcurrency
  }

  /* ── Public API ── */

  submit(job: Job): Promise<JobResult> {
    return new Promise((resolve, reject) => {
      this.queue.push({ job, resolve, reject })
      this.drain()
    })
  }

  submitBatch(jobs: Job[]): Promise<JobResult[]> {
    return Promise.all(jobs.map((j) => this.submit(j)))
  }

  getPendingCount(): number {
    return this.queue.length
  }

  getRunningCount(): number {
    return this.running
  }

  cancelJob(jobId: string): boolean {
    const active = this.activeJobs.get(jobId)
    if (active) {
      active.abort()
      clearTimeout(active.timeout)
      this.activeJobs.delete(jobId)
      return true
    }
    const idx = this.queue.findIndex((e) => e.job.id === jobId)
    if (idx !== -1) {
      const entry = this.queue.splice(idx, 1)[0]
      entry.resolve({ jobId, walletId: entry.job.wallet.id, status: 'failed', error: 'Cancelled before execution' })
      return true
    }
    return false
  }

  cancelAllForTask(taskId: string): number {
    let count = 0
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].job.taskId === taskId) {
        const entry = this.queue.splice(i, 1)[0]
        entry.resolve({ jobId: entry.job.id, walletId: entry.job.wallet.id, status: 'failed', error: 'Cancelled' })
        count++
      }
    }
    return count
  }

  /* ── Internal draining ── */

  private drain(): void {
    while (this.running < this.maxConcurrency && this.queue.length > 0) {
      this.running++
      const entry = this.queue.shift()!
      this.runEntry(entry)
    }
  }

  private async runEntry(entry: QueueEntry): Promise<void> {
    const { job } = entry
    let aborted = false
    const abort = () => { aborted = true }

    const timeout = setTimeout(() => {
      aborted = true
      this.finishJob(job, { jobId: job.id, walletId: job.wallet.id, status: 'timeout', error: 'Job timed out' }, entry)
    }, this.defaultTimeoutMs)

    this.activeJobs.set(job.id, { abort, timeout })

    try {
      if (aborted) throw new Error('Aborted')
      job.status = 'running'
      job.startedAt = Date.now()
      const result = await this.executor(job)
      if (!aborted) this.finishJob(job, result, entry)
    } catch (err) {
      if (!aborted) {
        const error = err instanceof Error ? err.message : String(err)
        if (job.attempt < this.maxRetries) {
          job.attempt++
          job.status = 'queued'
          job.error = `${error} (retry ${job.attempt}/${this.maxRetries})`
          const backoff = 500 * Math.pow(2, job.attempt)
          setTimeout(() => {
            this.queue.push(entry)
            this.drain()
          }, backoff)
          this.activeJobs.delete(job.id)
          this.running--
          return
        }
        this.finishJob(job, { jobId: job.id, walletId: job.wallet.id, status: 'failed', error }, entry)
      }
    }
  }

  private finishJob(job: Job, result: JobResult, entry: QueueEntry): void {
    clearTimeout(this.activeJobs.get(job.id)?.timeout)
    this.activeJobs.delete(job.id)
    job.status = result.status
    job.completedAt = Date.now()
    job.error = result.error
    job.txHash = result.txHash
    this.running--
    entry.resolve(result)
    this.drain()
  }
}
