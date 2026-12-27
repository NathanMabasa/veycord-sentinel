/** Shown on the product page and repeated as structured data and in llms.txt, so all three always say the same thing. */
export const questions: ReadonlyArray<{ question: string; answer: string }> = [
  { question: 'What is Veycord Sentinel?', answer: 'Veycord Sentinel is an open-source security monitoring tool for web apps and WordPress sites. It collects the security events you choose to send, flags what needs a look and explains it in plain English.' },
  { question: 'Who is it for?', answer: 'Developers with a web app, people who run WordPress sites and anyone learning how security investigations work. You do not need a security team to use it.' },
  { question: 'What does it cost?', answer: 'The code is free under the Apache-2.0 licence and you can run it on your own server. A hosted workspace is free during the pilot.' },
  { question: 'Does it scan my code or block attackers?', answer: 'No. It does not scan your code, block traffic or change anything on your systems. It shows you what happened and what to check next.' },
  { question: 'Does it work with WordPress?', answer: 'Yes. There is a WordPress plugin that reports sign-ins and important site changes. Any other app can send events from its server over HTTP.' },
  { question: 'What does the AI see?', answer: 'AI explanations are optional. Names and addresses are swapped for labels before anything is sent, and the AI cannot open links, run commands or change a finding.' },
]
