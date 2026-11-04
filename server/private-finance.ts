import { identityError, type createIdentityService } from './identity/service.js'

export type FinanceTransaction = {
  id: string
  account: string
  payee: string
  cents: number
  time: string
  reasons: readonly string[]
}

const fixtures = [
  { id: 'TX-1041', account: 'DEMO-014', payee: 'Demo supplier A', cents: 420000, newPayee: true, time: '09:42' },
  { id: 'TX-1042', account: 'DEMO-027', payee: 'Demo utility', cents: 87000, newPayee: false, time: '09:44' },
  { id: 'TX-1043', account: 'DEMO-014', payee: 'Demo supplier B', cents: 315000, newPayee: true, time: '09:46' },
  { id: 'TX-1044', account: 'DEMO-052', payee: 'Demo retailer', cents: 129900, newPayee: true, time: '09:49' },
]

// Fixed synthetic scenario for the private lab. No persistent financial store.
const transactions: FinanceTransaction[] = fixtures.map(({ newPayee, ...fields }) => ({
  ...fields,
  reasons: newPayee && fields.cents >= 250000
    ? ['First payment to this beneficiary', 'Amount meets the scenario review threshold']
    : [],
}))

type Identity = Awaited<ReturnType<typeof createIdentityService>>

export function financeEntitlements(value: string | undefined): ReadonlySet<string> {
  if (!value) return new Set()
  if (value.length > 4127) throw new Error('Finance entitlement configuration is invalid')
  const ids = value.split(',')
  if (ids.length > 32 || ids.some(id => !/^[a-zA-Z0-9_-]{1,128}$/.test(id))) {
    throw new Error('Finance entitlement configuration is invalid')
  }
  return new Set(ids)
}

export async function financeResponse(
  request: Request,
  members: ReadonlySet<string>,
  getIdentity: () => Promise<Identity>,
): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname !== '/api/finance/v1/transactions') return identityError(404, 'NOT_FOUND', 'Finance route not found')
  if (request.method !== 'GET') return identityError(405, 'METHOD_NOT_ALLOWED', 'Finance accepts read requests only')
  if (url.search) return identityError(400, 'INVALID_REQUEST', 'Use the Finance route without query parameters')
  const origin = request.headers.get('origin')
  if (origin !== null && origin !== url.origin) return identityError(403, 'ORIGIN_FORBIDDEN', 'Finance origin is not allowed')
  if (!members.size) return identityError(503, 'FINANCE_DISABLED', 'Finance access is not configured for this installation')
  try {
    const member = await (await getIdentity()).authorizeMember(request)
    if (member.response) return member.response
    if (!members.has(member.userId) || member.role === 'viewer') {
      return identityError(403, 'FINANCE_ACCESS_REQUIRED', 'Finance access requires an entitled analyst or administrator')
    }
    const budget = await member.consumeBudget('read')
    if (!budget.allowed) {
      const response = identityError(429, 'RATE_LIMITED', 'Wait before refreshing Finance')
      response.headers.set('Retry-After', String(budget.retryAfterSeconds))
      return response
    }
    return Response.json({ data: transactions }, {
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
    })
  } catch {
    return identityError(503, 'FINANCE_UNAVAILABLE', 'Finance is temporarily unavailable')
  }
}
