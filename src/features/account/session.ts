const SELECTED_WORKSPACE_KEY = 'veycord.workspace.selected.v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export type WorkspaceChoice = { mfa: boolean; role: string | null; workspaceId: string | null; workspaces: { workspaceId: string }[] }
type SessionReply<T> = { response: Response; result: { data?: T | null; error?: { code?: string; message?: string } } }

function remembered(): string | undefined {
  try {
    const value = sessionStorage.getItem(SELECTED_WORKSPACE_KEY)
    return value && UUID.test(value) ? value : undefined
  } catch { return undefined }
}
function remember(workspaceId: string) {
  // Only this tab's preference. The server checks membership on every request, so changing it grants nothing.
  try { sessionStorage.setItem(SELECTED_WORKSPACE_KEY, workspaceId) } catch { /* Storage can be blocked; the default still works. */ }
}

/**
 * One rule for which workspace opens, shared by the account page and the workspace: an explicit choice, then this
 * tab's last choice, then the installation default, then the person's only workspace.
 */
export async function loadSession<T extends WorkspaceChoice>(signal: AbortSignal, chosen?: string): Promise<SessionReply<T>> {
  const request = async (workspaceId?: string): Promise<SessionReply<T>> => {
    const response = await fetch('/api/session/v1', { cache: 'no-store', credentials: 'same-origin', signal, headers: workspaceId ? { 'x-veycord-workspace-id': workspaceId } : {} })
    return { response, result: await response.json() }
  }
  const needsAnother = (session?: T | null) => Boolean(session?.mfa && !session.role)
  const preferred = chosen ?? remembered()
  let answer = await request(preferred)
  if (preferred && !chosen && needsAnother(answer.result.data)) answer = await request()
  const workspaces = answer.result.data?.workspaces ?? []
  if (!chosen && needsAnother(answer.result.data) && workspaces.length === 1) answer = await request(workspaces[0].workspaceId)
  const session = answer.result.data
  if (session?.role && session.workspaceId) remember(session.workspaceId)
  return answer
}
