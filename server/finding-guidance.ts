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
  "VC-009": {
    meaning: "The same account or visitor failed to sign in several times, and then a sign-in worked.",
    whyItMatters: "This is what a guessed password looks like. It is also what a person who forgot their password looks like, so ask before you act.",
    nextSteps: ["Ask the account owner whether they just signed in.", "If they did not, change the password, sign out every device and turn on two-step sign-in.", "Look at the story for what happened after the sign-in."],
    benignReasons: ["Someone who remembered their password after several tries", "The real owner signing in while someone else guesses their password", "A few people who share one internet connection"],
  },
  "VC-010": {
    meaning: "Someone signed in after repeated failures, and then made a change that can keep or widen access.",
    whyItMatters: "People who break in often add an administrator, install a plugin or switch off monitoring first, so they can come back later.",
    nextSteps: ["Ask the administrator whether they made this change.", "If they did not, remove the change, change the password and sign out every device.", "Look at the story for anything else that was changed."],
    benignReasons: ["An administrator who mistyped their password and then did ordinary work"],
  },
  "VC-WEB-001": {
    meaning: "Your web server started a program that is not on the list of programs it normally starts.",
    whyItMatters: "An attacker who finds a hole in a website often uses it to start programs on the server.",
    nextSteps: ["Check which program started, and what started it.", "Check whether someone was updating or maintaining the server at that time."],
    benignReasons: ["A new tool used during deployment", "The list of normal programs is out of date"],
  },
  "VC-WEB-002": {
    meaning: "Someone or something unexpected opened a file or setting that holds secrets, such as passwords or keys.",
    whyItMatters: "Whoever has those secrets could sign in as your app or read its data.",
    nextSteps: ["Check who or what opened it, and whether that is allowed.", "If you cannot explain it, replace the passwords and keys it holds."],
    benignReasons: ["A planned change of passwords or keys", "A service account changed"],
  },
  "VC-WEB-003": {
    meaning: "A test service that should only be reachable on its own computer is open to other addresses, so other computers may be able to reach it.",
    whyItMatters: "Test services often have no sign-in, so anyone who can reach them may be able to use them.",
    nextSteps: ["Check which address the service listens on, and what the firewall allows.", "If nobody else needs it, limit it to 127.0.0.1 or switch it off."],
    benignReasons: ["An approved isolated development environment", "The rule for this service is out of date"],
  },
  "VC-WEB-004": {
    meaning: "An administrator action happened that was not expected, or several were refused.",
    whyItMatters: "Administrator actions can change settings and decide who gets in.",
    nextSteps: ["Check who did it and what was changed, in your app's own records.", "Check whether an update or an automatic job explains it."],
    benignReasons: ["An approved change that was never added to the list", "An automatic job with an old password or key"],
  },
};

export function getFindingGuidance(ruleId: string): FindingGuidance | null {
  return Object.hasOwn(guidance, ruleId) ? guidance[ruleId] : null;
}
