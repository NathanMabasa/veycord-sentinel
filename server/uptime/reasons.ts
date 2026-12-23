/** Why a check did not succeed. The page and the emails share these words. */
export const CHECK_REASONS = {
  dns_not_found: 'the domain name does not exist',
  dns_failed: 'the domain name could not be looked up',
  timeout: 'it did not answer within 10 seconds',
  refused: 'the server refused the connection',
  connection: 'the connection failed',
  certificate: 'its HTTPS certificate is not valid',
  http_error: 'it answered with an error',
  redirects: 'it redirected too many times',
  private_address: 'the address leads to a private or reserved network',
  ipv6_only: 'the website only works over IPv6, which is not supported yet',
  unsupported: 'the address redirected somewhere that cannot be checked',
} as const
export type CheckReason = keyof typeof CHECK_REASONS
export const isCheckReason = (value: unknown): value is CheckReason => typeof value === 'string' && Object.hasOwn(CHECK_REASONS, value)
