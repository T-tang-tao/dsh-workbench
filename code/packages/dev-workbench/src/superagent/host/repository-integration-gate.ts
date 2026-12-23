/** Serialize integrations per authoritative repository, not per Ticket or branch.
 * Waiting calls run their entire authority and PR/source checks after the preceding
 * integration returns. This is a local Host gate, not a distributed lock.
 */
export class RepositoryIntegrationGate {
  private readonly tails = new Map<string, Promise<void>>()

  async run<T>(repository: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(repository) ?? Promise.resolve()
    let release!: () => void
    const tail = new Promise<void>(resolve => { release = resolve })
    this.tails.set(repository, tail)
    await previous
    try { return await operation() }
    finally {
      release()
      if (this.tails.get(repository) === tail) this.tails.delete(repository)
    }
  }
}
