import { AsyncLocalStorage } from 'node:async_hooks'

const workspaceContext = new AsyncLocalStorage<string>()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Run one already-authorized request in its server-verified workspace context. */
export function runInWorkspace<T>(workspaceId: string, operation: () => Promise<T>): Promise<T> {
  if (!UUID.test(workspaceId)) throw new Error('Workspace context is invalid')
  return workspaceContext.run(workspaceId, operation)
}

export function currentWorkspace(fallback: string): string {
  return workspaceContext.getStore() ?? fallback
}

