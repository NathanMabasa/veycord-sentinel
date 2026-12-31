const SELECTED_WORKSPACE_KEY = 'veycord.workspace.selected.v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export type WorkspaceChoice = { mfa: boolean; role: string | null; workspaceId: string | null; workspaces: { workspaceId: string }[] }
type SessionReply<T> = { response: Response; result: { data?: T | null; error?: { code?: string; message?: string } }; /** Something newer happened meanwhile, such as signing out. This answer must not be shown. */ stale?: boolean }

/**
 * The last session the server confirmed, so moving between the workspace and Account does not start from an empty page.
 * It lives only in this page's memory and only decides what is drawn first: the session is checked again right after,
 * and the server checks every request.
 */
let confirmed: WorkspaceChoice | null = null
export const lastSession = <T extends WorkspaceChoice>() => confirmed as T | null
let turn = 0
let empty: string | null = null
export function forgetSession() { turn++; confirmed = null; empty = null }
/** Whether a workspace had no events yet when it was last opened, so its first page is right from the first frame. */
export const knownEmpty = (workspaceId?: string | null) => Boolean(workspaceId) && empty === workspaceId
export function noteEmpty(workspaceId: string, isEmpty: boolean) { empty = isEmpty ? workspaceId : null }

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
  const mine = ++turn
  const needsAnother = (session?: T | null) => Boolean(session?.mfa && !session.role)
  const preferred = chosen ?? remembered()
  let answer = await request(preferred)
  if (preferred && !chosen && needsAnother(answer.result.data)) answer = await request()
  const workspaces = answer.result.data?.workspaces ?? []
  if (!chosen && needsAnother(answer.result.data) && workspaces.length === 1) answer = await request(workspaces[0].workspaceId)
  const session = answer.result.data
  if (mine !== turn) return { ...answer, stale: true }
  if (session?.role && session.workspaceId) remember(session.workspaceId)
  // While the server is unwell its answer says nothing about the session.
  if (answer.response.status < 500) confirmed = session?.mfa && session.role && session.workspaceId ? session : null
  return answer
}
