export type RuleSummary = { id: string; name: string; severity: 'high' | 'medium' | 'low'; techniqueId: string }

export const TACTICS = ['Initial Access', 'Execution', 'Persistence', 'Defense Evasion', 'Credential Access', 'Command and Control'] as const
export type Tactic = typeof TACTICS[number] | 'Other'

/**
 * Names and primary tactics from MITRE ATT&CK Enterprise (https://attack.mitre.org). A technique can belong to
 * several tactics; the matrix shows each once, under the tactic analysts usually triage it in. Techniques missing
 * here appear under "Other" instead of being guessed. tests/dashboard-data.test.ts checks every rule is listed.
 */
export const TECHNIQUES: Record<string, { name: string; tactic: typeof TACTICS[number] }> = {
  'T1078': { name: 'Valid Accounts', tactic: 'Initial Access' },
  'T1190': { name: 'Exploit Public-Facing Application', tactic: 'Initial Access' },
  'T1059': { name: 'Command and Scripting Interpreter', tactic: 'Execution' },
  'T1059.001': { name: 'PowerShell', tactic: 'Execution' },
  'T1059.004': { name: 'Unix Shell', tactic: 'Execution' },
  'T1053.005': { name: 'Scheduled Task', tactic: 'Execution' },
  'T1543.003': { name: 'Windows Service', tactic: 'Persistence' },
  'T1543.001': { name: 'Launch Agent', tactic: 'Persistence' },
  'T1070.001': { name: 'Clear Windows Event Logs', tactic: 'Defense Evasion' },
  'T1070.002': { name: 'Clear Linux or Mac System Logs', tactic: 'Defense Evasion' },
  'T1553.001': { name: 'Gatekeeper Bypass', tactic: 'Defense Evasion' },
  'T1110': { name: 'Brute Force', tactic: 'Credential Access' },
  'T1056.002': { name: 'GUI Input Capture', tactic: 'Credential Access' },
  'T1555.001': { name: 'Keychain', tactic: 'Credential Access' },
  'T1552': { name: 'Unsecured Credentials', tactic: 'Credential Access' },
  'T1071': { name: 'Application Layer Protocol', tactic: 'Command and Control' },
  'T1071.004': { name: 'DNS', tactic: 'Command and Control' },
}

export const WEB_RUNTIME_TECHNIQUES = ['T1059', 'T1552'] as const

export type MatrixCell = { techniqueId: string; name: string; tactic: Tactic; ruleCount: number; findings: number; worst: 'high' | 'medium' | 'low' | null }

const RANK = { high: 3, medium: 2, low: 1 } as const

export function buildMatrix(rules: RuleSummary[], findings: { techniqueId: string; severity: 'high' | 'medium' | 'low'; status: string }[]): MatrixCell[] {
  const cells = new Map<string, MatrixCell>()
  const cell = (techniqueId: string) => {
    const known = TECHNIQUES[techniqueId]
    if (!cells.has(techniqueId)) cells.set(techniqueId, { techniqueId, name: known?.name ?? techniqueId, tactic: known?.tactic ?? 'Other', ruleCount: 0, findings: 0, worst: null })
    return cells.get(techniqueId)!
  }
  for (const rule of rules) if (/^T\d{4}(\.\d{3})?$/.test(rule.techniqueId)) cell(rule.techniqueId).ruleCount++
  for (const id of WEB_RUNTIME_TECHNIQUES) cell(id).ruleCount++
  for (const finding of findings) {
    if (finding.status === 'resolved' || !/^T\d{4}(\.\d{3})?$/.test(finding.techniqueId)) continue
    const target = cell(finding.techniqueId)
    target.findings++
    if (!target.worst || RANK[finding.severity] > RANK[target.worst]) target.worst = finding.severity
  }
  return [...cells.values()].sort((a, b) => b.findings - a.findings || a.techniqueId.localeCompare(b.techniqueId))
}
