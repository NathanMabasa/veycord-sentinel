import { useRef } from 'react'
import type { StoredFinding } from '../../../../server/data-model'
import type { AttackOrigins } from '../../../../server/attack-origins'
import AttackMap from './AttackMap'
import { AttackMatrix } from './SiemPanels'
import type { RuleSummary } from './mitre'
import { useEntrance } from './useEntrance'
import './overview.css'

export default function CoverageView({ rules, findings, origins, originsError, onFindings }: { rules: RuleSummary[]; findings: StoredFinding[]; origins: AttackOrigins | null; originsError: boolean; onFindings: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEntrance(root, true)
  return <div className="overview" ref={root}>
    <AttackMap origins={origins} error={originsError} />
    <AttackMatrix rules={rules} findings={findings} onNavigate={onFindings} />
  </div>
}
