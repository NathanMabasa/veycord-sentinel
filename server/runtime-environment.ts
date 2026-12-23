import type { ServerEnvironment } from './gateway.js'

/** Dedicated application processes must not receive migration or recovery credentials. */
export function assertRuntimeEnvironment(env: ServerEnvironment): void {
  for (const field of ['DATABASE_ADMIN_URL','SENTINEL_APP_PASSWORD','POSTGRES_PASSWORD','RESTORE_DATABASE_ADMIN_URL','SENTINEL_BACKUP_KEY','SENTINEL_AUTH_RUNTIME_PASSWORD','SENTINEL_BOOTSTRAP_FILE','SENTINEL_COLLECTOR_FILE','SENTINEL_COLLECTOR_OUTPUT','SENTINEL_COLLECTOR_CREDENTIAL','SENTINEL_ENDPOINT_DB_PASSWORD']) {
    if (env[field]) throw new Error('Administrative configuration must be kept outside the application runtime')
  }
  if (Boolean(env.SENTINEL_TLS_CERT_FILE) !== Boolean(env.SENTINEL_TLS_KEY_FILE)) throw new Error('TLS certificate and key must be configured together')
}
