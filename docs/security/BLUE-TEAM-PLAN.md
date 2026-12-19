# Veycord Sentinel: defensive security engagement plan

**Engagement type:** application security review and blue team readiness (defensive)
**System:** Veycord Sentinel: private Node/Hono gateway, Better Auth identity, PostgreSQL with forced RLS, collector API, WordPress plugin, public Cloudflare Worker, Docker Compose deployment on one VPS behind a Cloudflare Tunnel
**Baseline:** `Independent Application Security Review Checklist` (sections 1 to 12), mapped to OWASP ASVS 5.0 Level 2 as the planning target
**Plan date:** 2026-12-12
**Status:** plan only. This document authorises no active testing, certifies nothing, and is not a go-live approval.

## 1. How this engagement runs

A security firm runs a defensive engagement as a sequence of phases. Each phase has an entry gate, work, a deliverable, and an exit gate. Nothing moves forward on "we think it is fine": every control is recorded as **Pass**, **Finding**, **Not tested** or **Not applicable**, with evidence. "Not tested" is never a pass.

```
 0 Rules of engagement ──► 1 Discovery and threat model ──► 2 Static review
                                                                  │
 8 Closure and release ◄── 7 Remediation and retest ◄── 3 Dynamic verification (staging)
          │                                                       │
          ▼                                        4 Infrastructure review
 9 Continuous defence                              5 Detection engineering
   (runs forever)                                  6 Incident response readiness
```

Phases 3 to 6 can run in parallel once phase 2 is done.

### Roles (RACI)

In a small company one person often holds several roles. The plan still names them separately, so it is always clear who approves what.

| Role | Holder | Responsible for |
| --- | --- | --- |
| System owner | Nathan Mabasa (Thannlab) | Authorises scope, accepts risk, approves release |
| Engagement lead | Nathan Mabasa | Runs the plan, owns the ledger and report |
| Reviewer | Claude (static review, test design, fixes), Nathan (live checks on owned systems) | Finds and evidences issues |
| Independent assessor | **Not appointed** | Required by checklist section 1 before real customer telemetry |
| Approver for risk acceptance | System owner | Signs off any finding left open |

**Independence gap.** The people reviewing the system also built it. That review is useful, but it is not independent. Phase 8 therefore requires an external assessor before a real company's telemetry arrives.

## 2. Phases

### Phase 0: Rules of engagement (checklist section 1)

**Entry:** none. **Exit gate:** signed scope exists. No active test runs before it.

| Step | Output |
| --- | --- |
| Record reviewer, date, repository, commit SHA, branch, build and version | Header of the review ledger |
| Define authorised targets in writing: local checkout, a disposable staging stack, named test accounts, test window, allowed techniques | `~/Pentest/engagements/veycord/00-authorization/SCOPE.md`, signed |
| Rule out production for anything active: no load, brute-force, credential stuffing or destructive tests against app.veycordsentinel.com or the VPS | Written in SCOPE.md |
| Synthetic data only; redaction rules for cookies, tokens, links, keys and personal data | Evidence handling section of SCOPE.md |
| Private channel for exploit detail (GitHub private advisory); the public ledger holds status only | Named in SCOPE.md |

**Why first:** owning the code does not by itself authorise testing infrastructure, and Cloudflare, Rackzar and email providers are third parties with their own terms. A signed scope protects you as much as the system.

### Phase 1: Discovery and threat model (checklist section 2)

| Step | Output |
| --- | --- |
| Asset inventory: sessions and MFA secrets, invitation and confirmation tokens, collector keys, memberships, events, findings, cases, audit rows, database credentials, backups, encryption keys | Asset table with owner and sensitivity |
| Data-flow diagrams with trust boundaries: browser to gateway to identity to workspace API to PostgreSQL; source site to collector to storage to retention and backup | Two diagrams in the threat model |
| STRIDE pass per boundary, refreshed for open sign-up and multiple tenants | Updated `docs/brain/03-Security/Threat Model Starter.md` |
| Claims check: no implied endpoint protection, compliance or certification | Pass or Finding |

**Exit gate:** the threat model names every boundary that phase 2 to 4 will test.

### Phase 2: Static review (checklist sections 3 to 7 and 10)

Round 1 ran on 2026-12-12 against commit `7399fd1`: eight parallel read-only reviewers, one per trust boundary and OWASP lens, plus `npm audit`, `gitleaks` over the full history, and `semgrep`. Results are in section 4 of this plan.

**Still to do in this phase:** round 2 after the fixes land, covering only the code the fixes touched, plus the open-sign-up identity design once migration `010` exists.

**Exit gate:** a round finds no new Critical or High finding.

### Phase 3: Dynamic verification in staging (checklist sections 3 to 6 and 8)

**Entry gate:** phase 0 signed, and a disposable staging stack running only synthetic data.

| Step | Technique |
| --- | --- |
| Build the authorisation matrix (unauthenticated, viewer, analyst, admin, operator, collector key) for every route and method, then test every cell | Scripted requests against staging, one test identity per role |
| Cross-workspace attempts: changed IDs in path, query, headers, body, cursors and batch items; stale sessions after role removal | Two synthetic workspaces |
| Identity flows: sign-up, confirmation, invitation, MFA, password change and reset, sign-out, session revocation; enumeration by status, body and timing | Scripted, within the agreed rate |
| Security headers, cookies and CSP on the real responses | Response capture |
| Baseline scan with a passive and light active profile | OWASP ZAP baseline against staging only |
| Restore drill with synthetic data | `db/restore.ts` into an empty database; record time and integrity checks |

**Exit gate:** every matrix cell is Pass or Finding with evidence.

### Phase 4: Infrastructure and configuration review (checklist section 8)

Read-only collection on the VPS, run by the system owner and pasted into the ledger. Claude reviews the output; it never logs in.

| Area | Evidence to collect |
| --- | --- |
| Exposed ports and services | `ss -tlnp`, UFW rules, an external scan of the VPS IP from an authorised host |
| SSH, patching, time sync, logging | `sshd -T`, unattended-upgrades status, `timedatectl`, auditd and fail2ban status |
| Containers | `docker inspect` capability, user, read-only and resource settings (secret values redacted) |
| Cloudflare | Tunnel settings, WAF managed rules, rate-limit rules, TLS mode |
| Drift | Deployed image digest and source commit compared with the reviewed commit |

The hardening steps already written in `docs/SERVER-HARDENING.md` are carried out here, each followed by its Check command.

### Phase 5: Detection engineering (checklist section 9)

This phase turns the review into ongoing defence. Veycord is a SIEM, so it should monitor itself first.

| Use case | Signal | Alert condition |
| --- | --- | --- |
| Authentication abuse | Failed sign-ins and MFA failures per account and per network | More than 20 failures for one account in 10 minutes |
| Authorisation probing | `workspace.denied` audit rows | More than 50 denials from one user in an hour |
| Audit pipeline degraded | `security_audit.write_failed` alert line (decision D-039) | Any occurrence |
| Collector failures | 401 and 429 on the collector, rejected batches | A revoked key still in use; sustained 429 |
| Capacity | Event, byte, case and audit quotas; disk usage | 80% of any quota; disk above 80% |
| Backups | Age of the newest off-server backup | Older than 26 hours |
| Availability | External uptime check | Two failed checks in a row |

Deliverables: structured, secret-free logging in the server; one detection rule per use case; a test that proves each rule fires on synthetic input.

### Phase 6: Incident response readiness (checklist section 9)

| Step | Output |
| --- | --- |
| Severity scale, contacts, on-call and escalation | `docs/security/INCIDENT-RESPONSE.md` |
| Playbooks: account takeover, leaked collector key, database credential leak, data breach, lost MFA for an admin | One page each: detect, contain, eradicate, recover, notify |
| POPIA notification duty: notify the Information Regulator and affected people as soon as reasonably possible after a compromise (section 22) | Notification template and decision tree |
| Tabletop exercise: walk one playbook end to end with a synthetic scenario | Exercise notes and the fixes it produced |

### Phase 7: Remediation and retest (checklist section 11)

Every finding uses the checklist's template. Severity uses CVSS 4.0, with the environment stated.

| Severity | Fix target | Rule |
| --- | --- | --- |
| Critical | Fix before any further exposure | Service exposure paused until fixed and retested |
| High | 7 days | Blocks the pilot |
| Medium | 30 days | Fix, or written risk acceptance |
| Low and Info | Next planned release | Track in the ledger |

Each fix gets a regression test that proves the control holds, a separate commit, an independent review of the diff, and a retest recorded against the fixed commit.

### Phase 8: Closure and release decision (checklist section 12)

| Gate | Required for a pilot with one real company |
| --- | --- |
| Critical and High findings | Fixed and retested, none open |
| Medium findings | Fixed, or accepted in writing by the system owner |
| Evidence | Regression and security checks re-run on the exact release commit |
| Records | `ASSURANCE-MATRIX.md`, threat model and deployment docs updated |
| Legal | Terms, Privacy notice and pilot data processing agreement reviewed; Information Officer registered |
| Independence | External assessor engaged, or the gap accepted in writing for a limited pilot |

The output is a written go or no-go with the exact pilot scope. This plan alone is not that approval.

### Phase 9: Continuous defence (after release)

| Cadence | Activity |
| --- | --- |
| Daily | Review alerts; check that backups ran |
| Weekly | Dependabot and advisory triage; review denied-access and failed-login trends |
| Monthly | Access review of admins and collector keys; patch the VPS; rotate anything overdue |
| Quarterly | Restore drill from the off-server backup; one tabletop exercise; threat model refresh |
| Yearly | Independent assessment; full re-run of this plan |

## 3. Schedule

| Week (from 2026-12-14) | Phases |
| --- | --- |
| Week 1 | Phase 0 signed; resume and verify the round 1 fix batch; phase 1 threat model |
| Week 2 | Phase 2 round 2; open-sign-up identity fixes after migration `009` lands; phase 4 evidence collection |
| Week 3 | Phase 3 on staging; phase 5 logging and first detection rules |
| Week 4 | Phase 6 playbooks and tabletop; phase 7 retests |
| Week 5 | Phase 8 release decision for a limited pilot |

## 4. Status after round 1 (static review, 2026-12-12)

Scope: source at `7399fd1` only. No live system was tested, so every live item below is **Not tested**.

| Checklist section | Status | Summary |
| --- | --- | --- |
| 1 Rules of engagement | Not started | SCOPE.md not yet written |
| 2 Architecture | Partly | Boundaries mapped for the review; threat model not yet refreshed |
| 3 Identity | **Finding** | Invitation path allows pre-account takeover when open sign-up is on (S-25); invite enumeration (S-27); sign-up cookie prefix (S-29) |
| 4 Authorisation and isolation | Pass (static) | No cross-workspace access found; RLS forced and correct. Dynamic matrix not yet run |
| 5 API and abuse resistance | **Finding** | One tenant can exhaust shared resources: audit table lockout (S-01), collector slots (S-02), search on a shared pool (S-03), invitation capacity (S-04, S-26) |
| 6 Collector and integrations | **Finding** | Per-batch audit rows and one key can fill workspace quotas (S-06, S-07); WordPress queue drops newest events (S-18) |
| 7 Database, audit, retention, recovery | **Finding** | Retention skips self-service workspaces (S-05); restore can bring back revoked state (S-10); audit rows lack subject (S-08) |
| 8 Transport and deployment | **Finding** (low) | Missing COOP and CORP, cacheable HTML, host networking, unpinned images, unverified deploy source (S-11, S-14 to S-17) |
| 9 Logging and incident readiness | **Finding** | No operational logging; no alerting; no incident playbooks (S-09) |
| 10 Supply chain | Pass with findings | 0 known dependency vulnerabilities, no secrets in history, Actions pinned to SHAs; image pinning and install scripts (S-14) |
| 11 Findings format | In use | Ledger in `.sec-audit/ledger.md` |
| 12 Closure | Not started | |

**Release position today:** keep `SENTINEL_OPEN_SIGNUP` off. With it off, no High finding is reachable by an anonymous person.

## 5. Adopting this in your company

To run the same process for any system:

1. Copy this file and the checklist for each system.
2. Fill in phase 0 before anyone touches a live target.
3. Keep one ledger per engagement, with an ID, severity, status and evidence for every finding.
4. Hold the release gates in phase 8 even when you are in a hurry.
5. Run phase 9 on a calendar, not when you remember.

The discipline that matters most: evidence for every claim, written scope before testing, and no item counted as passed until it was tested.
