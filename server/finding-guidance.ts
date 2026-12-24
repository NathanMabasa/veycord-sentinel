export type FindingGuidance = {
  meaning: string;
  whyItMatters: string;
  nextSteps: string[];
  benignReasons: string[];
};

const guidance: Record<string, FindingGuidance> = {
  "VC-001": {
    meaning: "A PowerShell command was stored in an encoded form, which makes it harder to read at a glance.",
    whyItMatters: "Administrators sometimes use encoded commands, but attackers can use them to hide what a command will do. This alert alone does not tell us which one happened.",
    nextSteps: ["Check which program started PowerShell and which account ran it.", "Compare the time and device with an approved maintenance or software change."],
    benignReasons: ["Approved IT automation", "Software installation or maintenance"],
  },
  "VC-002": {
    meaning: "The connected system reported at least five failed sign-in attempts together.",
    whyItMatters: "Repeated failures can mean someone is guessing a password. Veycord receives the count from your source; it does not combine separate sign-in records for this alert.",
    nextSteps: ["Check which account and device were involved and whether a sign-in later succeeded.", "Ask the account owner whether they were signing in, and check for a stale saved password."],
    benignReasons: ["A user mistyping a password", "An app or service still using an old password"],
  },
  "VC-003": {
    meaning: "Your source marked a less-familiar web address as suspicious and said the request was blocked.",
    whyItMatters: "Blocked requests may be harmless, but they can also show that a device tried to contact an unexpected service. The source's rarity label is not proof of an attack.",
    nextSteps: ["Check which device and program requested the address.", "Ask whether the address belongs to a new, approved service or software update."],
    benignReasons: ["A newly introduced business service", "A first-time software update address"],
  },
  "VC-004": {
    meaning: "A new system service was reported outside the change time recorded by your source.",
    whyItMatters: "Services can start automatically when a computer starts. An unexpected new service may need investigation, but timing alone does not prove it is harmful.",
    nextSteps: ["Check the service name, publisher and program that created it.", "Compare it with your team's maintenance or emergency change record."],
    benignReasons: ["Emergency maintenance", "An incorrect or outdated change schedule"],
  },
  "VC-005": {
    meaning: "A scheduled task was reported as a change that had not been approved.",
    whyItMatters: "Scheduled tasks can run programs later or repeatedly. The source explicitly marked this change unapproved; missing approval information by itself does not trigger this alert.",
    nextSteps: ["Check who created the task, what it runs and when it will run.", "Ask the device owner whether it belongs to new, approved automation."],
    benignReasons: ["A new legitimate automation task", "An approval record that has not been updated"],
  },
  "VC-006": {
    meaning: "Your source reported that an audit log was cleared.",
    whyItMatters: "Clearing a log removes information people may need to understand earlier activity. It can be routine maintenance, so check the reason and preserve other available records.",
    nextSteps: ["Check who cleared the log, when it happened and whether it was approved.", "Preserve related logs or backups before they age out."],
    benignReasons: ["Approved maintenance", "A planned lab or test reset"],
  },
  "VC-007": {
    meaning: "OSV-Scanner reported a vulnerable dependency in the application scan. Veycord checked any CVE identifier against its most recent valid CISA KEV catalog snapshot.",
    whyItMatters: "A catalog match means CISA lists the CVE as known exploited. It does not prove the scanned version is deployed, reachable, or exploitable in your running application. A non-match or unknown status is not proof that the dependency is safe.",
    nextSteps: ["Confirm the package and version in the deployed build.", "Review the scanner and vendor guidance for a fix or mitigation.", "Check the catalog version and retrieval time in the evidence."],
    benignReasons: ["The scanned dependency is not present in the deployed build", "A vendor backported a fix without changing the displayed version"],
  },
  "VC-008": {
    meaning: "Several sign-ins failed on the same app within five minutes. Veycord counted them for you.",
    whyItMatters: "Someone may be guessing a password. It can also be a person who forgot theirs, or an app with an old password saved.",
    nextSteps: ["If this was you testing, resolve it.", "If not, check in your app whether a sign-in worked straight afterwards."],
    benignReasons: ["Someone who forgot their password", "An app or service still using an old password"],
  },
  "VC-WEB-001": {
    meaning: "A web server started a child process outside the baseline supplied by your host source.",
    whyItMatters: "Unexpected activity under a web worker may deserve a review of the process tree.",
    nextSteps: ["Check the parent and child process names.", "Compare the timestamp with deployment and maintenance records."],
    benignReasons: ["A new tool used during deployment", "An outdated baseline"],
  },
  "VC-WEB-002": {
    meaning: "An unexpected actor accessed a resource your source classifies as secret-bearing.",
    whyItMatters: "Unexpected access can expose credentials or change how an application authenticates.",
    nextSteps: ["Check whether the actor was entitled to access the resource.", "Review related access metadata before deciding whether to rotate a credential."],
    benignReasons: ["Approved credential rotation", "A service account changed"],
  },
  "VC-WEB-003": {
    meaning: "A development listener bound to a non-loopback address despite a local-only policy.",
    whyItMatters: "Other devices may be able to reach development features if the network allows it.",
    nextSteps: ["Check the bind address and firewall configuration.", "Compare the deployment with the approved exposure policy."],
    benignReasons: ["An approved isolated development environment", "An outdated listener policy"],
  },
  "VC-WEB-004": {
    meaning: "The audit source reported an unexpected privileged action or a group of denied attempts.",
    whyItMatters: "Privileged API actions can change settings or affect access to resources.",
    nextSteps: ["Review the actor, route template and source audit records.", "Check whether a deployment or automation explains the activity."],
    benignReasons: ["Approved change missing from the policy", "A failing automation credential"],
  },
};

export function getFindingGuidance(ruleId: string): FindingGuidance | null {
  return Object.hasOwn(guidance, ruleId) ? guidance[ruleId] : null;
}
