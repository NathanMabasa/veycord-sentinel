import { articles } from './articles'

export const siteOrigin = 'https://veycordsentinel.com'
export type PageMeta = { title: string; description: string; /** Kept out of search results and the sitemap. */ hidden?: boolean; /** The address search engines should show instead. */ canonical?: string }

const pages: Record<string, PageMeta> = {
  '/': { title: 'Veycord Sentinel | Open source security monitoring in plain English', description: 'See sign-in attacks, risky changes and downtime on your web app or WordPress site, explained in plain English. Free, open source and self-hostable.' },
  '/product': { title: 'What Veycord Sentinel does | Veycord Sentinel', description: 'Events, findings, cases, website uptime, link checks and optional AI explanations in one workspace, with the limits stated plainly.' },
  '/platform/data-pipelines': { title: 'Connect your app’s security events | Veycord Sentinel', description: 'Send chosen security events from your server or WordPress site. Limits on size and rate are built in, and the key never leaves your server.' },
  '/platform/investigations': { title: 'Findings and cases | Veycord Sentinel', description: 'Open a finding, see the events and the rule behind it, and keep your notes and decision together in a case.' },
  '/platform/url-review': { title: 'Check a suspicious link safely | Veycord Sentinel', description: 'See what a web address really points to and which parts are meant to confuse you. The link is never opened.' },
  '/solutions': { title: 'Who Veycord Sentinel is for | Veycord Sentinel', description: 'For developers with a web app, people who run WordPress sites, and anyone learning how security investigations work.' },
  '/blog': { title: 'Security field notes in plain English | Veycord Sentinel', description: 'First-hand notes on password guessing, safe logging and securing AI features, written for people who run web apps.' },
  '/threat-briefings': { title: 'South African threat briefings | Veycord Sentinel', description: 'Short summaries of published cyber security news and advisories for South Africa. Every one links to the original publisher.' },
  '/company': { title: 'About Veycord | Veycord Sentinel', description: 'Veycord Sentinel is built in South Africa by developer Nathan Mabasa. Open source, plain spoken and clear about its limits.' },
  '/get-started': { title: 'Get started | Veycord Sentinel', description: 'Choose between a hosted workspace and your own server, then connect your first app and send a test event.' },
  '/connections': { title: 'Connect an app | Veycord Sentinel', description: 'Connect a web app over HTTP, a WordPress site or an OSV-Scanner report.', canonical: '/integrations' },
  '/integrations': { title: 'Integrations: web apps, WordPress, OSV-Scanner | Veycord Sentinel', description: 'Connect a web app over HTTP, a WordPress site or an OSV-Scanner report. See what each connection sends and what it leaves out.' },
  '/connections/http': { title: 'Connect a web app with HTTP | Veycord Sentinel', description: 'Copy a working example, keep the key on your server and send your first security event from any language.' },
  '/docs': { title: 'Documentation | Veycord Sentinel', description: 'Install Veycord Sentinel on your own server with Node.js and PostgreSQL, connect a source and learn the current limits.' },
  '/docs/api': { title: 'API reference | Veycord Sentinel', description: 'Run requests against sample data and see the exact JSON that the Veycord Sentinel API returns.' },
  '/roadmap': { title: 'Roadmap | Veycord Sentinel', description: 'What works in Veycord Sentinel today, what is being tested and what comes next.' },
  '/security': { title: 'Security status | Veycord Sentinel', description: 'How Veycord Sentinel protects accounts and workspaces, what has not been independently reviewed yet, and how to report a problem.' },
  '/community': { title: 'Community and source code | Veycord Sentinel', description: 'Read the source, report a bug, suggest a rule or contribute to Veycord Sentinel on GitHub under Apache-2.0.' },
  '/demo': { title: 'Demo | Veycord Sentinel', description: 'Try the dashboard with invented data.', hidden: true },
  '/account': { title: 'Sign in | Veycord Sentinel', description: 'Open your private workspace.', hidden: true },
}
for (const article of articles) pages[`/blog/${article.slug}`] = { title: `${article.title} | Veycord Sentinel`, description: article.summary }
// The address was public before; the page now points readers to the notes that replaced it.
export const retiredArticles = ['what-an-experimental-detection-means']

export const publicPages: Readonly<Record<string, PageMeta>> = pages
export const notFoundMeta: PageMeta = { title: 'Page not found | Veycord Sentinel', description: 'That page does not exist.', hidden: true }
export function pageMeta(pathname: string): PageMeta | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return Object.hasOwn(pages, path) ? pages[path] : undefined
}
