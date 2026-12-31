import type { ProcessRow } from './contract.js'

type DeviceRule = { id: string; version: string; name: string; severity: 'high' | 'medium' | 'low'; techniqueId: string; rationale: string; matches: (program: string, command: string) => boolean }
export type DeviceMatch = { event_hash: string; rule_id: string }

/**
 * For each rule and program apart. The database groups by the same two, so ten starts of one program cannot push out
 * another. The rules name 28 programs together, which keeps a batch below the 200 matches that the database accepts.
 */
export const MATCHES_PER_PROGRAM = 6

const SHELL = '(?:sh|bash|zsh|dash|ksh)(?![\\w.-])'
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh'])
const COPIERS = new Set(['cp', 'cat', 'tar', 'zip', 'ditto', 'rsync', 'scp', 'mv'])
const NETCATS = new Set(['nc', 'ncat', 'netcat'])
// Every repeat is bounded, and nothing searches ahead from each place in the text: it comes from software that an attacker may be running.
const DOWNLOADS = /\b(?:curl|wget|base64)\b/
const STARTS_SHELL = new RegExp(`^&?\\s{0,20}(?:sudo\\s{1,5})?(?:[\\w./-]{0,60}/)?(?:env\\s{1,5})?(?:[\\w./-]{0,60}/)?${SHELL}`)
const SUBSTITUTED = /(?:\b(?:sh|bash|zsh|dash|ksh)\s{1,5}(?:-\w{1,5}\s{1,5})?|\b(?:eval|source)\s{1,5})["']?(?:\$\(|`|<\()\s{0,5}(?:curl|wget)\b/
const NETWORK = /\/dev\/(?:tcp|udp)\/(?!localhost\/|127\.|0\.0\.0\.0\/|::1\/)[^\s/]{1,255}\/\d{1,5}/
// A script that only checks whether a port is open does not connect the shell's own input to it.
const CONNECTED_INPUT = /\s-i\b|0[<>]&|<>|<&/
const RUNS_SHELL = (flags: string) => new RegExp(`\\s(?:-[a-z]{0,5}[${flags}]|--exec|--sh-exec)\\s{1,5}["']?(?:[\\w./-]{0,60}/)?${SHELL}`)
const NC_SHELL = RUNS_SHELL('e'), NCAT_SHELL = RUNS_SHELL('ec')
const KEYCHAIN = /login\.keychain|\/Library\/Keychains(?:\/?(?:["'\s]|$))/
const SYSTEM_LOGS = /\s(?:\/private)?\/var\/(?:log(?:\/?(?:\*|\s|$)|\/(?:system\.log|install\.log|asl|DiagnosticMessages))|audit|db\/diagnostics)/
const SHARED_FOLDER = /(?:^|\s)(?:\/private)?\/(?:tmp|var\/tmp|Users\/Shared)\//

function runsDownload(command: string): boolean {
  if (SUBSTITUTED.test(command)) return true
  // "a || sh b" runs b only when a fails, so nothing is handed to that shell.
  return command.split('||').some(part => {
    let downloaded = false
    return part.split('|').some(step => { if (downloaded && STARTS_SHELL.test(step)) return true; downloaded ||= DOWNLOADS.test(step); return false })
  })
}

/**
 * The name, severity, technique and explanation are also in raise_device_findings in db/migrations, which writes them:
 * the receiver may only say which rule matched, so taking it over does not let anyone write findings of their own.
 * Changing them needs a new migration. tests/endpoint-db.test.ts compares the two.
 */
export const deviceRules: readonly DeviceRule[] = [
  { id: 'VC-DEV-001', version: '1.0.0', name: 'Downloaded or hidden code run at once', severity: 'medium', techniqueId: 'T1059.004',
    rationale: 'A shell was told to download or decode something and run it straight away, so nobody could read it first. Some installers also work this way.',
    matches: (program, command) => SHELLS.has(program) && runsDownload(command) },
  { id: 'VC-DEV-002', version: '1.0.0', name: 'Shell connected to another computer', severity: 'high', techniqueId: 'T1059.004',
    rationale: 'A shell was started with its input or output connected to a network address. This is a common way to control a computer from elsewhere.',
    matches: (program, command) => SHELLS.has(program) ? NETWORK.test(command) && CONNECTED_INPUT.test(command) : NETCATS.has(program) && (program === 'nc' ? NC_SHELL : NCAT_SHELL).test(command) },
  { id: 'VC-DEV-003', version: '1.0.0', name: 'Script asked for a password', severity: 'high', techniqueId: 'T1056.002',
    rationale: 'A script showed its own window with a hidden answer field. Software that steals passwords uses this to imitate a macOS prompt.',
    matches: (program, command) => program === 'osascript' && command.includes('hidden answer') },
  { id: 'VC-DEV-004', version: '1.0.0', name: 'Keychain listed or copied', severity: 'high', techniqueId: 'T1555.001',
    rationale: 'A program listed or copied the macOS keychain, where passwords are saved. Ordinary apps ask the keychain for one password at a time.',
    matches: (program, command) => (program === 'security' && command.includes('dump-keychain')) || (COPIERS.has(program) && KEYCHAIN.test(command)) },
  { id: 'VC-DEV-005', version: '1.0.0', name: 'macOS app checks switched off', severity: 'medium', techniqueId: 'T1553.001',
    rationale: 'A command tried to switch off Gatekeeper, which checks apps before they open for the first time.',
    matches: (program, command) => program === 'spctl' && /--(?:master|global)-disable/.test(command) },
  { id: 'VC-DEV-006', version: '1.0.0', name: 'Download warning removed from a file', severity: 'low', techniqueId: 'T1553.001',
    rationale: 'A command removed the mark that makes macOS check a downloaded file. Developers and installers do this too, so it matters most together with other findings.',
    matches: (program, command) => program === 'xattr' && (/\s-[a-z]{0,5}c[a-z]{0,5}\s/.test(command) || (/\s-[a-z]{0,5}d[a-z]{0,5}\s/.test(command) && command.includes('com.apple.quarantine'))) },
  { id: 'VC-DEV-007', version: '1.0.0', name: 'System logs deleted', severity: 'high', techniqueId: 'T1070.002',
    rationale: 'A command deleted logs that show what happened on the computer. This can hide earlier activity.',
    matches: (program, command) => (program === 'log' && /\serase(?:\s|$)/.test(command)) || (program === 'rm' && SYSTEM_LOGS.test(command)) },
  { id: 'VC-DEV-008', version: '1.0.0', name: 'Background program added from a shared folder', severity: 'high', techniqueId: 'T1543.001',
    rationale: 'A program was registered to run in the background from a folder that every program can write to. Installed software normally uses a Library folder.',
    matches: (program, command) => program === 'launchctl' && /\s(?:load|bootstrap)\s/.test(command) && SHARED_FOLDER.test(command) },
]

export function matchDeviceRules(rows: readonly ProcessRow[]): DeviceMatch[] {
  const taken = new Map<string, number>()
  const now = Date.now()
  // Newest first and only what the database stores, so a computer that was offline for days cannot hide today behind its past.
  const current = rows.map(row => ({ row, at: Date.parse(row.started_at) })).filter(({ at }) => at > now - 7 * 86_400_000 && at < now + 300_000).sort((a, b) => b.at - a.at)
  return current.flatMap(({ row }) => {
    const program = row.path.slice(row.path.lastIndexOf('/') + 1)
    return deviceRules.filter(rule => {
      const count = taken.get(`${rule.id} ${program}`) ?? 0
      if (count >= MATCHES_PER_PROGRAM || !rule.matches(program, row.command_line)) return false
      taken.set(`${rule.id} ${program}`, count + 1)
      return true
    }).map(rule => ({ event_hash: row.event_hash, rule_id: rule.id }))
  })
}

/** Shown only where device collection is on: anywhere else these rules cannot raise anything. */
export const listDeviceRules = () => deviceRules.map(({ matches: _predicate, ...rule }) => rule)
