type Waiting = { workspace: string; start: () => void }

/**
 * Searches and counts read many rows, and every workspace shares one small set of database connections.
 * This leaves connections free for everyone else, however many searches one workspace starts at once.
 */
export class HeavyReads {
  private readonly held = new Map<string, number>()
  private total = 0
  private readonly waiting: Waiting[] = []

  constructor(private readonly limits: { total: number; perWorkspace: number; waiting: number; waitMs: number }) {}

  async run<T>(workspace: string, work: () => Promise<T>, busy: () => Error): Promise<T> {
    if (this.free(workspace)) this.take(workspace)
    else await this.wait(workspace, busy)
    try { return await work() } finally { this.leave(workspace) }
  }

  private free(workspace: string) { return this.total < this.limits.total && (this.held.get(workspace) ?? 0) < this.limits.perWorkspace }

  private take(workspace: string) {
    this.total++
    this.held.set(workspace, (this.held.get(workspace) ?? 0) + 1)
  }

  private wait(workspace: string, busy: () => Error): Promise<void> {
    // One workspace may fill a quarter of the queue, so it cannot leave the others without a place.
    const own = this.waiting.filter((item) => item.workspace === workspace).length
    if (this.waiting.length >= this.limits.waiting || own >= Math.ceil(this.limits.waiting / 4)) return Promise.reject(busy())
    return new Promise((resolve, reject) => {
      const entry: Waiting = { workspace, start: () => { clearTimeout(timer); this.take(workspace); resolve() } }
      const timer = setTimeout(() => { this.waiting.splice(this.waiting.indexOf(entry), 1); reject(busy()) }, this.limits.waitMs)
      this.waiting.push(entry)
    })
  }

  private leave(workspace: string) {
    this.total--
    const left = (this.held.get(workspace) ?? 1) - 1
    if (left) this.held.set(workspace, left)
    else this.held.delete(workspace)
    const next = this.waiting.findIndex((item) => this.free(item.workspace))
    if (next >= 0) this.waiting.splice(next, 1)[0].start()
  }
}
