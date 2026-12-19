# Product Thesis

## One sentence

Veycord Sentinel helps web app builders understand security in plain English by learning practical code/configuration checks and, over time, connecting those checks to application activity.

## Vision

Make web application security understandable to independent builders without requiring a security background or paid security tooling. Start with a sample site that teaches what to check; grow toward code/configuration review and runtime application activity while preserving open-source and self-hosted use.

## What it is

- An open-source web application security workspace for independent builders and small teams.
- A learning-friendly experience that explains security risks, useful checks, and evidence in everyday language.
- A coherent path from code/configuration checks to runtime application activity, beginning with a safe sample site.
- A portfolio-quality security engineering project whose controls, threat model, and limitations are visible.
- A platform that can be run locally, on a small server, or in a disconnected environment as it matures.

## What it is not (initially)

- A claim of equivalence to mature Splunk Enterprise Security, Elastic Security, or OpenSearch at scale.
- An endpoint protection suite, firewall, or automated containment system.
- A compliance certification or guarantee of POPIA or government compliance.
- A product that requires the community to send telemetry to Veycord.

## Product principles

1. **Free to run:** core functionality has no usage cap, trial expiry, paid-only security feature, or mandatory hosted dependency.
2. **Useful quickly:** a new user can load a sample dataset and complete an investigation before connecting a real source.
3. **Open formats:** favor standards and documented APIs for events, detections, and exports.
4. **Safe by default:** bind locally for development, authenticate non-local deployments, minimize privileges, and never execute response actions silently.
5. **Explainable detections:** show why an alert fired, the fields involved, rule provenance, and expected false positives.
6. **Privacy-aware:** local-first data handling, explicit retention, sensitive-field controls, and no surprise telemetry.
7. **Evidence over claims:** document threat model, security controls, test evidence, supported deployment modes, and known gaps.
8. **Inclusive and teachable:** plain language, keyboard access, usable defaults, and guided paths for beginners.

## Success signals

- A web app builder can use the sample site to understand a risk and identify a useful next check without needing SIEM vocabulary.
- A builder can review code/configuration findings and connect them with relevant application activity once those capabilities are implemented.
- A user can ingest supported host and network logs, search them, run a detection, and export evidence.
- Core use works offline after installation and does not require a Veycord account.
- New contributors can run the development stack and validate a detection with documented steps.
- A security reviewer can trace each high-risk control to an owner and verification artifact.

## Positioning

Target positioning: an **open-source web app security guide and monitoring workspace for builders**. Lead with plain-English explanations and a sample site; make code/configuration checks and runtime evidence part of one understandable workflow. The existing demo is not a web scanner and does not monitor a connected site. Do not imply those capabilities until implemented and reviewed.

## Owner direction (2026-11-09)

Prioritize people building web applications, including users who build with AI coding tools and do not have a security background. The first product flow should cover both code/configuration and runtime activity, starting with a clearly labeled sample site. The present demo only provides manual learning prompts and synthetic computer/network events; it does not inspect a repository, deployed site, or live application logs. This direction supersedes the earlier SIEM-first positioning while preserving the open-source, privacy-aware, self-hosted product principles.

## Web app security workflow (2026-11-30)

The primary product path is now a local-first learning and source-review flow for web app builders: start with authored sample code, explain a narrow deterministic pattern match in plain English with file/line evidence, and give a user-verifiable next step. The first implementation is an early browser-only prototype, not a complete scanner. Runtime activity remains a separate optional path through the private Sentinel workspace and WordPress adapter; do not attribute sample SIEM fixtures to the sample site. See [[Web App Security Product Plan]] for supported files, check limits, boundaries, sequencing, and gates.

## Related notes

[[Personas and Jobs]] · [[Scope and Non-Goals]] · [[AI Assistant Product Plan]] · [[Phased Roadmap]] · [[Decision Register]]
