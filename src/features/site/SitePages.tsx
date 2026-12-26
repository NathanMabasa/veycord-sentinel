import { questions } from './questions'
import { useEffect, useRef } from "react";
import React from "react";
import { ArrowRight, Database, BookOpen, Download, ExternalLink, Github, Globe2, HardDrive, LayoutDashboard, LockKeyhole, Menu, Shield, ShieldAlert, RadioTower } from "lucide-react";
import { Link, Navigate, NavLink, useLocation, useParams } from "react-router-dom";
import { appConfig } from "../../config";
import Brand from "../../components/Brand";
import NotFound from "../../components/NotFound";
import "./site-redesign.css";
import "./site-public.css";
import { articles, type Block } from "./articles";
import { pageMeta, retiredArticles } from "./page-meta";
import { LiveRail, ProductTour } from "./HomeShowcase";
import { SignalField } from "./SignalField";

const signInUrl = "https://app.veycordsentinel.com/account";

// The private application still renders this header around its account and workspace states.

function PublicHeader() {
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const openMenus = () => [...(header.current?.querySelectorAll("details") ?? [])].filter(menu => menu.open);
    const closeOthers = (event: Event) => {
      for (const menu of openMenus()) if (!(event.target instanceof Node && menu.contains(event.target))) menu.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      for (const menu of openMenus()) {
        if (menu.contains(document.activeElement)) menu.querySelector("summary")?.focus();
        menu.open = false;
      }
    };
    const closeOnLink = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".vs-header details a")) for (const menu of openMenus()) menu.open = false;
    };
    document.addEventListener("click", closeOnLink);
    document.addEventListener("pointerdown", closeOthers);
    document.addEventListener("focusin", closeOthers);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("click", closeOnLink);
      document.removeEventListener("pointerdown", closeOthers);
      document.removeEventListener("focusin", closeOthers);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);
  return (
    <>
      <div className="vs-bulletin">
        <span>South African threat briefings, with the source attached.</span>
        <Link to="/threat-briefings">Read the latest <ArrowRight size={13} /></Link>
      </div>
      <header className="vs-header" ref={header}>
        <Brand />
        <nav className="vs-nav" aria-label="Main navigation">
          <details className="vs-nav-group">
            <summary>Platform</summary>
            <div className="vs-nav-panel">
              <section>
                <b>Security activity, made clearer.</b>
                <p>Connect an app, review a finding and keep the follow-up together.</p>
                <NavLink to="/product">Platform overview <ArrowRight size={14} /></NavLink>
              </section>
              <ul>
                <li><NavLink to="/platform/data-pipelines">Data pipelines</NavLink></li>
                <li><NavLink to="/platform/investigations">Investigations</NavLink></li>
                <li><NavLink to="/platform/url-review">URL review</NavLink></li>
                <li><NavLink to="/integrations">Integrations</NavLink></li>
                <li><NavLink to="/demo">Try the demo</NavLink></li>
              </ul>
            </div>
          </details>
          <NavLink to="/solutions">Solutions</NavLink>
          <details className="vs-nav-group">
            <summary>Resources</summary>
            <div className="vs-nav-panel">
              <section>
                <b>Security, with the source attached.</b>
                <p>Briefings and practical notes for people who run web apps.</p>
                <NavLink to="/threat-briefings">Threat briefings <ArrowRight size={14} /></NavLink>
              </section>
              <ul>
                <li><NavLink to="/blog">Field notes</NavLink></li>
                <li><NavLink to="/docs">Documentation</NavLink></li>
                <li><NavLink to="/docs/api">API reference</NavLink></li>
                <li><NavLink to="/roadmap">Roadmap</NavLink></li>
                <li><NavLink to="/security">Security status</NavLink></li>
              </ul>
            </div>
          </details>
          <NavLink to="/company">Company</NavLink>
          <NavLink to="/community">Community</NavLink>
        </nav>
        <div className="vs-header__actions">
          <a href={signInUrl} className="vs-link-quiet">Sign in</a>
          <a href={appConfig.githubUrl} target="_blank" rel="noreferrer" className="vs-btn vs-btn--primary"><Github size={16} aria-hidden="true" />View on GitHub</a>
        </div>
        <details className="vs-mobile-nav">
          <summary aria-label="Open navigation menu">
            <Menu size={21} />
          </summary>
          <nav aria-label="Mobile navigation">
            <NavLink to="/product">Platform overview</NavLink>
            <NavLink to="/platform/data-pipelines">Data pipelines</NavLink>
            <NavLink to="/platform/investigations">Investigations</NavLink>
            <NavLink to="/platform/url-review">URL review</NavLink>
            <NavLink to="/solutions">Solutions</NavLink>
            <NavLink to="/integrations">Integrations</NavLink>
            <NavLink to="/demo">Try the demo</NavLink>
            <NavLink to="/docs">Documentation</NavLink>
            <NavLink to="/threat-briefings">Threat briefings</NavLink>
            <NavLink to="/blog">Field notes</NavLink>
            <NavLink to="/roadmap">Roadmap</NavLink>
            <NavLink to="/security">Security</NavLink>
            <NavLink to="/company">Company</NavLink>
            <NavLink to="/community">Community</NavLink>
            <a href={signInUrl} className="vs-btn vs-btn--ghost">Sign in</a>
            <a href={appConfig.githubUrl} target="_blank" rel="noreferrer" className="vs-btn vs-btn--primary"><Github size={16} aria-hidden="true" />View on GitHub</a>
          </nav>
        </details>
      </header>
    </>
  );
}

function GithubLink({ large = false }: { large?: boolean }) {
  const className = appConfig.publicDemo
    ? `vs-btn vs-btn--ghost${large ? " vs-btn--large" : ""}`
    : `button ${large ? "button-large" : ""} button-dark-outline`;
  return appConfig.hasRepository ? (
    <a className={className} href={appConfig.githubUrl} target="_blank" rel="noreferrer">
      <Github size={17} /> View on GitHub <ExternalLink size={14} />
    </a>
  ) : (
    <Link className={className} to="/community#project-source">
      <Github size={17} /> GitHub project <ArrowRight size={14} />
    </Link>
  );
}


function PublicFooter() {
  return (
    <footer className="vs-footer">
      <div className="vs-footer__main">
        <div className="vs-footer__brand">
          <Brand placement="footer" />
          <p>Open-source security monitoring for the people who run web apps. Built in South Africa.</p>
          <a href={appConfig.githubUrl} target="_blank" rel="noreferrer" className="vs-btn vs-btn--light"><Github size={16} aria-hidden="true" />View on GitHub</a>
        </div>
        <div className="vs-footer__links">
          <span>Platform</span>
          <Link to="/product">Product</Link>
          <Link to="/platform/data-pipelines">Data pipelines</Link>
          <Link to="/platform/investigations">Investigations</Link>
          <Link to="/platform/url-review">URL review</Link>
          <Link to="/integrations">Integrations</Link>
          <Link to="/solutions">Solutions</Link>
        </div>
        <div className="vs-footer__links">
          <span>Resources</span>
          <Link to="/docs">Documentation</Link>
          <Link to="/docs/api">API reference</Link>
          <Link to="/blog">Field notes</Link>
          <Link to="/threat-briefings">Threat briefings</Link>
          <Link to="/roadmap">Roadmap</Link>
          <Link to="/security">Security</Link>
        </div>
        <div className="vs-footer__links">
          <span>Veycord</span>
          <Link to="/company">About Veycord</Link>
          <Link to="/community">Community</Link>
          <Link to="/get-started">Get started</Link>
          <Link to="/demo">Try the demo</Link>
          {appConfig.hasRepository
            ? <a href={appConfig.githubUrl} target="_blank" rel="noreferrer">GitHub <ExternalLink size={13} /></a>
            : <Link to="/community#project-source">GitHub project</Link>}
        </div>
      </div>
      <div className="vs-footer__bottom">
        <span>Veycord Sentinel, free pilot. Open source under Apache-2.0. <a href={`${appConfig.githubUrl}/blob/main/docs/legal/TERMS.md`} target="_blank" rel="noreferrer">Terms</a> and <a href={`${appConfig.githubUrl}/blob/main/docs/legal/PRIVACY.md`} target="_blank" rel="noreferrer">Privacy notice</a>.</span>
        <span>Each workspace administrator decides which events are collected.</span>
      </div>
    </footer>
  );
}

function FindingExample() {
  return (
    <figure className="vs-finding" aria-label="Example finding">
      <div className="vs-finding__bar">
        <span className="vs-finding__status"><i aria-hidden="true" />Needs review</span>
      </div>
      <div className="vs-finding__event">
        <span>Event received</span>
        <code>user.role_changed · role=administrator · source=shop-web</code>
      </div>
      <dl className="vs-finding__explain">
        <div><dt>What happened</dt><dd>A user account was given administrator access.</dd></div>
        <div><dt>Why it matters</dt><dd>An administrator can change settings, users and data. Attackers often add one after they get in.</dd></div>
        <div><dt>Check next</dt><dd>Confirm who made the change and whether it was planned. Keep your notes in a case.</dd></div>
      </dl>
    </figure>
  );
}

export function Landing() {
  useEffect(() => {
    document.title = pageMeta("/")!.title;
  }, []);
  return (
    <main className="site-public site-public--home">
      <PublicHeader />
      <section className="vs-hero" aria-labelledby="home-title">
        <h1 id="home-title">Understand your web app’s security.</h1>
        <p className="vs-hero__lede">Veycord Sentinel watches the events you choose from your web app or WordPress site and tells you, in plain English, what needs a closer look.</p>
        <div className="vs-actions">
          <a href={appConfig.githubUrl} target="_blank" rel="noreferrer" className="vs-btn vs-btn--primary vs-btn--large"><Github size={17} aria-hidden="true" />View on GitHub</a>
          <Link to="/demo" className="vs-btn vs-btn--ghost vs-btn--large">Try the demo</Link>
        </div>
      </section>
      <LiveRail />
      <ul className="vs-proof" aria-label="Project facts">
        <li>Apache-2.0 open source</li>
        <li>Self-hostable</li>
        <li>WordPress plugin (alpha)</li>
        <li>Website uptime checks</li>
        <li>Built in South Africa</li>
      </ul>
      <ProductTour />
      <section className="vs-section vs-paths" aria-labelledby="paths-title">
        <h2 id="paths-title" className="vs-heading"><b>Your workspace, your choice.</b> Run the open-source code on your own server, or create a hosted workspace.</h2>
        <div className="vs-paths__grid">
          <article className="vs-path">
            <LayoutDashboard size={22} aria-hidden="true" />
            <h3>Hosted pilot</h3>
            <p>Create a free account at app.veycordsentinel.com during the pilot. Email confirmation and an authenticator app protect access before any workspace data is shown.</p>
            <div className="vs-actions">
              <a href={`${signInUrl}?mode=signup`} className="vs-btn vs-btn--ghost">Create an account <ArrowRight size={16} /></a>
              <Link to="/get-started" className="vs-more">How to get started <ArrowRight size={14} aria-hidden="true" /></Link>
            </div>
          </article>
          <article className="vs-path">
            <HardDrive size={22} aria-hidden="true" />
            <h3>Self-hosted</h3>
            <p>Node.js and PostgreSQL, Apache-2.0 licensed. Review the deployment guide and security limits before you use real data.</p>
            <div className="vs-actions">
              <GithubLink />
              <Link to="/docs" className="vs-more">Read the docs <ArrowRight size={14} aria-hidden="true" /></Link>
            </div>
          </article>
        </div>
      </section>
      <section className="vs-section vs-story" aria-labelledby="story-title">
        <figure className="vs-story__photo">
          <img src="/brand/veycord-company-story.webp" width={1536} height={1024} alt="Two colleagues review a laptop together in a warmly lit studio." />
        </figure>
        <div className="vs-story__copy">
          <h2 id="story-title" className="vs-heading"><b>Built in South Africa.</b> Security that speaks plainly, with its limits stated up front.</h2>
          <p>Veycord is an open-source project. Every finding should say what happened, why it matters and what to check next.</p>
          <Link to="/company" className="vs-text-link">Meet Veycord <ArrowRight size={15} /></Link>
        </div>
      </section>
      <section className="vs-section vs-briefings" aria-labelledby="home-briefings-title">
        <div className="vs-briefings__head">
          <h2 id="home-briefings-title" className="vs-heading"><b>Security news, in context.</b> Short summaries that link to the original publisher.</h2>
          <Link to="/threat-briefings" className="vs-more">All briefings <ArrowRight size={14} aria-hidden="true" /></Link>
        </div>
        <div className="vs-briefings__list">
          <article>
            <time>7 Dec 2026 · South Africa</time>
            <h3>Transnet terminal operations resume after cyberattack</h3>
            <a href="https://apnews.com/article/south-africa-transnet-port-terminal-cyberattack-8644ef394b3d377544347d763edb3111" target="_blank" rel="noreferrer">Associated Press <ExternalLink size={14} /></a>
          </article>
          <article>
            <time>9 Dec 2026 · South Africa</time>
            <h3>Information Regulator calls for breach accountability</h3>
            <a href="https://inforegulator.org.za/wp-content/uploads/2026/12/FINAL-MEDIA-STATEMENT-SPIKE-IN-DATA-BREACHES-09-DEC-2026.pdf" target="_blank" rel="noreferrer">Information Regulator <ExternalLink size={14} /></a>
          </article>
          <article>
            <time>9 Dec 2026 · Global</time>
            <h3>CERT-EU publishes critical IIS and HTTP.sys advisory</h3>
            <a href="https://www.cert.europa.eu/publications/security-advisories/2026-024/" target="_blank" rel="noreferrer">CERT-EU <ExternalLink size={14} /></a>
          </article>
        </div>
      </section>
      <SignalField className="vs-cta" labelledBy="cta-title">
        <h2 id="cta-title">See what your app is telling you.</h2>
        <div className="vs-actions">
          <a href={appConfig.githubUrl} target="_blank" rel="noreferrer" className="vs-btn vs-btn--primary vs-btn--large"><Github size={17} aria-hidden="true" />View on GitHub</a>
          <Link to="/demo" className="vs-btn vs-btn--ghost vs-btn--large">Try the demo</Link>
        </div>
      </SignalField>
      <PublicFooter />
    </main>
  );
}

export function ThreatBriefingsPage() {
  const reports = [
    { category:"South Africa · data protection", date:"9 Dec 2026", title:"Information Regulator calls for accountability after a spike in data breaches", summary:"The regulator’s statement highlights reported breaches affecting sensitive information and reiterates the need for appropriate safeguards. It is a regulator statement, not a Veycord incident count or a finding about any named organisation.", publisher:"Information Regulator of South Africa", href:"https://inforegulator.org.za/wp-content/uploads/2026/12/FINAL-MEDIA-STATEMENT-SPIKE-IN-DATA-BREACHES-09-DEC-2026.pdf" },
    { category:"South Africa · critical services", date:"7 Dec 2026", title:"Transnet restores terminal operations after cyberattack", summary:"Associated Press reports that Transnet said it contained the threat and had no initial evidence of compromised data; the operational effect at Durban terminals was still being addressed. Early incident statements can change as investigations continue.", publisher:"Associated Press", href:"https://apnews.com/article/south-africa-transnet-port-terminal-cyberattack-8644ef394b3d377544347d763edb3111" },
    { category:"Global · web server vulnerabilities", date:"9 Dec 2026", title:"CERT-EU advisory: critical IIS, .NET Framework and HTTP.sys vulnerabilities", summary:"CERT-EU describes two vulnerabilities and urges prompt updates, prioritising internet-facing IIS servers. Check the original advisory for affected versions, vendor packages, and its compromise-hunting guidance.", publisher:"CERT-EU", href:"https://www.cert.europa.eu/publications/security-advisories/2026-024/" },
  ];
  const sources = [
    { region:"South Africa", name:"National CSIRT advisories", description:"Security alerts and guidance published for South African organisations.", href:"https://csirt.org.za/", label:"Visit CSIRT" },
    { region:"South Africa", name:"Cybersecurity Hub", description:"Public cybersecurity awareness and information from South Africa’s Department of Communications and Digital Technologies.", href:"https://www.cybersecurityhub.gov.za/", label:"Visit Cybersecurity Hub" },
    { region:"Global", name:"CISA Known Exploited Vulnerabilities", description:"A maintained catalogue of vulnerabilities known to be exploited in the wild.", href:"https://www.cisa.gov/known-exploited-vulnerabilities-catalog", label:"Open KEV catalogue" },
    { region:"Global", name:"NIST National Vulnerability Database", description:"Search vulnerability records, references, and affected product details.", href:"https://nvd.nist.gov/vuln/search", label:"Search NVD" },
    { region:"Global", name:"CERT-EU advisories", description:"Technical advisories and threat information from the EU institutions’ computer emergency response team.", href:"https://cert.europa.eu/publications/security-advisories/", label:"Browse advisories" },
    { region:"Global", name:"SentinelOne threat research", description:"Research and analysis from a commercial security vendor, presented as an external source for comparison and learning.", href:"https://www.sentinelone.com/labs/", label:"Read SentinelLabs" },
  ];
  return <PageFrame eyebrow="Threat briefings · Pilot" title="Security reporting, with the source attached." lead="A South African starting point for following published cyber advisories. Veycord links to the original publisher and adds plain-language context as the pilot develops.">
    <section className="latest-report-section" aria-labelledby="latest-reports-title"><div className="latest-report-heading"><div><span className="eyebrow">Latest reports · Updated 12 Dec 2026</span><h2 id="latest-reports-title">What’s happening in the threat landscape.</h2><p>Short summaries link directly to the reporting organisation. Check the source for corrections and follow-up updates.</p></div></div><div className="latest-report-list">{reports.map((report)=><article key={report.title}><div><span>{report.category}</span><time>{report.date}</time></div><h3>{report.title}</h3><p>{report.summary}</p><a href={report.href} target="_blank" rel="noreferrer">{report.publisher} <ExternalLink size={14}/></a></article>)}</div><small>Summaries are editorial aids, not Veycord threat intelligence, incident confirmation, or advice that a specific customer is affected.</small></section>
    <div className="briefing-disclosure"><RadioTower size={20}/><p><b>Curated source directory</b><br/>These are links to publishers, not a live feed. Always check the source page for its publish date, scope, and latest update. Veycord does not independently verify or endorse external advisories.</p></div>
    <div className="briefing-grid">{sources.map((source)=><article key={source.name}><span>{source.region}</span><h2>{source.name}</h2><p>{source.description}</p><a href={source.href} target="_blank" rel="noreferrer">{source.label}<ExternalLink size={15}/></a></article>)}</div>
    <section className="briefing-method"><span className="eyebrow">Veycord methodology</span><h2>From report to a useful next step.</h2><ol><li><b>Start with provenance.</b> Who published the report, when was it updated, and what evidence does it cite?</li><li><b>Translate carefully.</b> Explain the affected system and practical checks in plain English without turning a possibility into a confirmed incident.</li><li><b>Connect to evidence.</b> Where supported, help teams compare the advisory with their own sources and findings. No automatic remediation in this pilot.</li></ol><Link to="/roadmap">See the pilot roadmap <ArrowRight size={15}/></Link></section>
  </PageFrame>;
}

function AppHeader() {
  const links = [["/workspace", "Workspace"], ["/account", "Account"], ["/integrations", "Integrations"]];
  return (
    <header className="vs-header">
      <Brand />
      <nav className="vs-nav" aria-label="Main navigation">
        {links.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
      </nav>
      <div className="vs-header__actions">
        <a href="https://veycordsentinel.com" className="vs-btn vs-btn--ghost">Veycord website <ExternalLink size={14} /></a>
      </div>
      <details className="vs-mobile-nav">
        <summary aria-label="Open navigation menu"><Menu size={21} /></summary>
        <nav aria-label="Mobile navigation">
          {links.map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
          <a href="https://veycordsentinel.com" className="vs-btn vs-btn--ghost">Veycord website <ExternalLink size={14} /></a>
        </nav>
      </details>
    </header>
  );
}
function AppFooter() {
  return (
    <footer className="vs-footer vs-footer--app">
      <div className="vs-footer__bottom">
        <span>Veycord Sentinel, free pilot</span>
        <span>Real event collection is configured by each workspace administrator.</span>
      </div>
    </footer>
  );
}
export function PageFrame({
  eyebrow,
  title,
  lead,
  children,
  compact = false,
  visual,
}: {
  compact?: boolean;
  eyebrow: string;
  title: string;
  lead?: string;
  children: React.ReactNode;
  visual?: React.ReactNode;
}) {
  const { pathname } = useLocation();
  const routeClass = pathname.split("/").filter(Boolean).join("-") || "home";
  useEffect(() => {
    document.title = (appConfig.publicDemo ? pageMeta(pathname)?.title : undefined) ?? `${eyebrow[0] + eyebrow.slice(1).toLowerCase()} | Veycord Sentinel`;
  }, [eyebrow, pathname]);
  if (appConfig.publicDemo) {
    return (
      <main className={`site-public site-public--${routeClass}`}>
        <PublicHeader />
        <section className={`vs-page-hero${visual ? " vs-page-hero--visual" : ""}`}>
          <div className="vs-page-hero__copy"><h1>{title}</h1><p>{lead}</p></div>
          {visual && <div className="vs-page-hero__visual" aria-hidden="true">{visual}</div>}
        </section>
        <div className={`vs-page-content vs-page-content--${routeClass}`}>{children}</div>
        <PublicFooter />
      </main>
    );
  }
  return (
    <main className={`site-public site-app site-public--${routeClass}${compact ? " site-app--compact" : ""}`}>
      <AppHeader />
      <section className="vs-page-hero vs-page-hero--app">
        <div className="vs-page-hero__copy"><h1>{title}</h1>{lead && <p>{lead}</p>}</div>
      </section>
      <div className={`vs-page-content vs-page-content--${routeClass}`}>{children}</div>
      <AppFooter />
    </main>
  );
}
export function ProductPage() {
  return (
    <PageFrame
      eyebrow="Platform · Overview"
      title="Security activity, made clearer."
      lead="Connect selected app events. See why they matter. Know what to check next."
      visual={<FindingExample />}
    >
      <div className="page-feature-grid">
        {([
          ["Collect events", "Send chosen events from your server or WordPress. The key can only add events for its own app.", "/platform/data-pipelines"],
          ["Review findings", "Rules flag what needs a look, including repeated failed sign-ins, and show the event behind each one.", "/platform/investigations"],
          ["Keep cases", "Link the evidence, record what you checked and close it with a note.", "/platform/investigations"],
          ["Watch your website", "A check every five minutes. You hear about it when a site goes down and when it is back.", "/get-started"],
          ["Check a link", "See what an address really points to without opening it.", "/platform/url-review"],
          ["Ask for an explanation", "Optional AI turns a finding into plain English. Names and addresses are swapped for labels first.", "/blog/stopping-attackers-from-tricking-our-ai"],
        ] as const).map(([title, body, href]) => (
          <article key={title}>
            <h2>{title}</h2>
            <p>{body}</p>
            <Link to={href} aria-label={`Learn more: ${title}`}>Learn more <ArrowRight size={15} /></Link>
          </article>
        ))}
      </div>
      <div className="notice-block">
        <LockKeyhole />
        <p>
          <b>What it does not do</b>
          <br />
          It does not scan your code, block traffic or change anything on your systems. Computer monitoring is still being tested and is not part of the hosted service.
        </p>
      </div>
      <section aria-labelledby="questions-title">
        <h2 id="questions-title" className="subheading">Common questions</h2>
        <div className="page-feature-grid">
          {questions.map(item => <article key={item.question}><h3>{item.question}</h3><p>{item.answer}</p></article>)}
        </div>
      </section>
      <div className="inline-links">
        <Link to="/roadmap">See the roadmap</Link>
        <Link to="/security">See security requirements</Link>
        <Link to="/integrations">Connect an application</Link>
      </div>
    </PageFrame>
  );
}

const platformTopics = {
  data: {
    eyebrow:"Platform · Data pipelines",
    title:"Bring app activity into focus.",
    lead:"Connect one server-side source. Choose the events you share. Review them in your workspace.",
    sections:[["Connect","Use the HTTP API or alpha WordPress adapter."],["Select","Send only the events your team needs."],["Review","See received activity and its source context."]],
    action:"View integration setup",href:"/integrations",
    visual:"pipeline",
  },
  investigations: {
    eyebrow:"Platform · Investigations",
    title:"Make the signal easier to follow.",
    lead:"See the event behind a finding, check the available context, and keep case notes together.",
    sections:[["See why","Open the matching event and rule context."],["Check context","Compare the source and surrounding activity."],["Record the outcome","Keep case status and notes in one place."]],
    action:"See the pilot scope",href:"/product",
    visual:"investigation",
  },
  url: {
    eyebrow:"Platform · URL review",
    title:"A clearer look at a link.",
    lead:"Check the address structure and understand what may deserve a closer look.",
    sections:[["Paste","Review the URL text in your browser."],["Understand","See which parts may be confusing."],["Verify","Use a known, trusted route before signing in."]],
    action:"Open URL review in workspace",href:"https://app.veycordsentinel.com/workspace",
    visual:"url",
  },
} as const;

function PlatformVisual({ type }: { type: keyof typeof platformTopics }) {
  if (type === "data") return <div className="platform-visual platform-visual--data">
    <div className="pipeline-board"><div><Database/><b>App source</b><small>Events you select</small></div><i/><div><RadioTower/><b>Collector</b><small>Bounded intake</small></div><i/><div><LayoutDashboard/><b>Workspace</b><small>Review activity</small></div></div>
    <span className="platform-visual__caption">One source at a time. Your key stays on the server.</span>
  </div>;
  if (type === "investigations") return <div className="platform-visual platform-visual--investigations">
    <div className="evidence-map"><div className="evidence-map__event"><Database/><span>Event evidence</span></div><i/><div className="evidence-map__finding"><ShieldAlert/><span>Finding to review</span></div><i/><div className="evidence-map__case"><BookOpen/><span>Case notes</span></div></div>
    <span className="platform-visual__caption">Follow the evidence. A finding is a prompt for review.</span>
  </div>;
  return <div className="platform-visual platform-visual--url">
    <div className="url-review-visual"><div className="url-review-visual__bar"><Globe2/><span>https://accounts.example/...</span></div><div className="url-review-visual__body"><div><span>Address structure</span><b>Visible hostname and path</b></div><div><span>Review note</span><b>Check the destination through a trusted route</b></div></div></div>
    <span className="platform-visual__caption">The address is inspected locally. The site is not opened.</span>
  </div>;
}

export function PlatformTopicPage({topic}:{topic:keyof typeof platformTopics}) {
  const page=platformTopics[topic];
  return <PageFrame eyebrow={page.eyebrow} title={page.title} lead={page.lead} visual={<PlatformVisual type={topic}/> }>
    <div className="platform-topic-grid">{page.sections.map(([title,body],i)=><article key={title}><span>0{i+1}</span><h2>{title}</h2><p>{body}</p></article>)}</div>
    <div className="platform-topic-note"><ShieldAlert size={17}/><p>{topic === "url" ? "URL review inspects the address text only. It does not visit or verify the destination." : "Pilot capability depends on your workspace setup. A finding is a signal to review, not proof of an attack."}</p></div>
    <Link className="button button-primary button-large" to={page.href}>{page.action}<ArrowRight size={16}/></Link><div className="inline-links"><Link to="/threat-briefings">Threat briefings</Link><Link to="/roadmap">Product roadmap</Link></div>
  </PageFrame>;
}

export function SolutionsPage() {
  return <PageFrame eyebrow="Who it’s for" title="Security work for the people behind the app." lead="Start with the activity you choose to share. Review the signal with enough context to decide what to check next." visual={<figure className="site-editorial-photo"><img src="/brand/veycord-company-story.webp" width={1536} height={1024} alt="Two colleagues review a laptop together in a warmly lit studio."/></figure>}>
    <section className="solution-paths" aria-label="Ways to use Veycord Sentinel">
      <article><span>Web app teams</span><h2>Review sign-in and security activity.</h2><Link to="/connections/http">Connect with HTTP <ArrowRight size={15}/></Link></article>
      <article><span>WordPress operators</span><h2>Keep a local history or send selected events.</h2><Link to="/integrations#wordpress">Explore the connector <ArrowRight size={15}/></Link></article>
      <article><span>Security learners</span><h2>Explore a synthetic investigation safely.</h2><Link to="/demo">Try the demo <ArrowRight size={15}/></Link></article>
    </section>
    <div className="solution-boundary"><Shield size={19}/><p><b>In the free pilot:</b> events, findings, cases, website uptime and optional AI explanations.</p><Link to="/product">Product scope <ArrowRight size={14}/></Link></div>
  </PageFrame>;
}


export function BlogPage() {
  return <PageFrame eyebrow="Field notes" title="Practical security, without the jargon." lead="Short guides to app events, safe connections, and what a finding can tell you.">
    <section className="field-notes-list" aria-label="Veycord field notes">{articles.map((article)=><article key={article.slug}><div><span>{article.category}</span><h2>{article.title}</h2></div><p>{article.summary}</p><Link to={`/blog/${article.slug}`}>Read note <ArrowRight size={15}/></Link></article>)}</section>
  </PageFrame>;
}

function ArticleBlock({ block }: { block: Block }) {
  if ("heading" in block) return <h2>{block.heading}</h2>;
  if ("text" in block) return <p>{block.text}</p>;
  if ("list" in block) return <ul>{block.list.map((item) => <li key={item}>{item}</li>)}</ul>;
  if ("steps" in block) return <ol>{block.steps.map((item) => <li key={item}>{item}</li>)}</ol>;
  return <p><a href={block.href} target="_blank" rel="noreferrer">{block.link} <ExternalLink size={14} aria-hidden="true" /></a></p>;
}

export function BlogArticlePage() {
  const { slug } = useParams();
  const article = articles.find((item) => item.slug === slug);
  if (!article) return slug && retiredArticles.includes(slug) ? <Navigate to="/blog/security-events-without-the-jargon" replace /> : <NotFound />;
  return <PageFrame eyebrow={`Field notes · ${article.category}`} title={article.title} lead={article.summary}>
    <article className="blog-article">
      <p className="blog-article__by">By <Link to="/company">Nathan Mabasa</Link>, developer of Veycord Sentinel. <time dateTime={article.published}>{new Date(article.published).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</time></p>
      {article.body.map((block, index) => <ArticleBlock key={index} block={block} />)}
      <div className="inline-links"><Link to="/blog">All field notes</Link><Link to="/docs">Documentation</Link></div>
    </article>
  </PageFrame>;
}

export function CompanyPage() {
  return <PageFrame eyebrow="Company" title="Built in South Africa. Open to the world." lead="Veycord Sentinel is an open-source project making security activity easier for web app teams to understand." visual={<figure className="site-editorial-photo"><img src="/brand/veycord-company-story.webp" width={1536} height={1024} alt="Two colleagues review a laptop together in a warmly lit studio."/></figure>}>
    <div className="company-story company-story--editorial"><div><h2>Clarity belongs in the product.</h2><p>Choose what to send. See the evidence. Know what to check next.</p><p>Veycord Sentinel is built by Nathan Mabasa, a developer in South Africa. You can run it on your own server or use the hosted pilot.</p><Link className="button button-primary" to="/product">Explore the product <ArrowRight size={15}/></Link></div><aside><span>How we work</span><b>Explain the evidence.</b><b>Keep data in your control.</b><b>Be clear about limits.</b></aside></div>
    <div className="company-links"><Link to="/security">Security status <ArrowRight size={14}/></Link><Link to="/roadmap">What we’re building <ArrowRight size={14}/></Link><Link to="/community">Join the project <ArrowRight size={14}/></Link></div>
  </PageFrame>;
}
export function DocsPage() {
  return (
    <PageFrame
      eyebrow="Documentation"
      title="Set up your private Sentinel workspace."
      lead="Start with the open-source application, connect one server-side source, and send a synthetic event before enabling real event delivery."
    >
      <div className="docs-layout">
        <aside className="docs-toc">
          <b>On this page</b>
          <a href="#install">Install</a>
          <a href="#connect">Connect a source</a>
          <a href="#wordpress">WordPress</a>
          <a href="#limits">Product limits</a>
        </aside>
        <div className="docs-article">
          <section id="install">
            <h2>Install the private application</h2>
            <p>Use the Node.js and PostgreSQL setup guide on a server you control. Keep the database bound to loopback and place the application behind HTTPS.</p>
            <pre>
              <code>npm ci<br />npm run build<br />npm start</code>
            </pre>
            <p>Follow <a href={`${appConfig.githubUrl}/blob/main/docs/PRIVATE-WORKSPACE.md`} target="_blank" rel="noreferrer">private workspace setup</a> and complete the security checklist before sending real telemetry.</p>
          </section>
          <section id="connect">
            <h2>Connect a web application</h2>
            <p>An administrator creates a source-bound collector credential on the Sentinel server. Store it as a server-side secret, then send only selected events to the collector endpoint. Browser code must never contain the credential.</p>
            <Link className="button button-primary" to="/connections/http">Read the web app setup guide <ArrowRight size={16}/></Link>
          </section>
          <section id="wordpress">
            <h2>Connect WordPress</h2>
            <p>Install the plugin ZIP, set the private collector URL and credential in wp-config.php, then enable delivery in WordPress settings. Events stay local until the site administrator explicitly enables sending.</p>
            <a className="button button-primary" href="/downloads/veycord-sentinel-wordpress-1.0.0.zip" download>Download the WordPress plugin <Download size={16}/></a>
          </section>
          <section id="limits">
            <h2>Know the current limits</h2>
            <p>Sentinel records selected events and evaluates its current rule set. It does not scan code or deployed pages, guarantee detection, or automatically repair vulnerabilities. Each installation decides whether people can sign up or must be invited, and administrators manage collector credentials.</p>
            <Link to="/security">Read the security status <ArrowRight size={15} /></Link>
          </section>
        </div>
      </div>
    </PageFrame>
  );
}
export function RoadmapPage() {
  const phases = [
    ["Works today", "The core workspace", "Events from your app or WordPress, findings, cases, reports, website uptime with email alerts, link checks, team roles and optional AI explanations."],
    ["Being tested", "Computer monitoring", "Recording which programs start on enrolled Macs. It is off by default and not part of the hosted service yet."],
    ["Next", "Fitting into your day", "Findings sent to where your team already works, a weekly summary and a simpler install for your own server."],
    ["Before any paid plan", "Outside review", "An independent security test, and a lawyer’s review of the terms and privacy notice."],
  ];
  return (
    <PageFrame
      eyebrow="Roadmap"
      title="What works, and what comes next."
      lead="The hosted service stays a small, free pilot until an outside security test and a legal review are done."
    >
      <div className="roadmap-list">
        {phases.map(([when, title, body]) => (
          <article key={when}>
            <span>{when}</span>
            <div>
              <h2>{title}</h2>
              <p>{body}</p>
            </div>
          </article>
        ))}
      </div>
      <div className="notice-block">
        <Shield />
        <p>
          <b>Not planned</b>
          <br />
          Blocking network traffic, changing your systems without asking, and running across many servers.
        </p>
      </div>
      <Link to="/integrations" className="button button-primary">
        Connect a source <ArrowRight size={15} />
      </Link>
    </PageFrame>
  );
}
export function SecurityPage() {
  return (
    <PageFrame
      eyebrow="Security"
      title="Security work should be inspectable."
      lead="What protects your account and data today, what has not been checked by an outsider yet, and how to tell us about a problem."
    >
      <div className="status-table">
        <div>
          <b>Signing in</b>
          <span>Confirmed email and an authenticator code are required before any workspace data is shown.</span>
          <em className="status-ready">In place</em>
        </div>
        <div>
          <b>Separate workspaces</b>
          <span>The server checks membership on every request, and the database refuses rows from another workspace. An automated test signs up two strangers and tries each one’s routes with the other’s details.</span>
          <em className="status-ready">In place</em>
        </div>
        <div>
          <b>Incoming events</b>
          <span>A key can only add events for its own app. It cannot read anything. Size and rate are limited.</span>
          <em className="status-ready">In place</em>
        </div>
        <div>
          <b>AI explanations</b>
          <span>Off until an administrator turns them on. The AI has no tools and no access to your workspace.</span>
          <em className="status-ready">In place</em>
        </div>
        <div>
          <b>Backups</b>
          <span>Encrypted copies are kept away from the server, and restoring one has been tested.</span>
          <em className="status-ready">In place</em>
        </div>
        <div>
          <b>Outside security test</b>
          <span>No independent company has tested Veycord Sentinel yet.</span>
          <em className="status-planned">Not done</em>
        </div>
        <div>
          <b>Certification</b>
          <span>We hold no security certificate and do not claim POPIA compliance.</span>
          <em className="status-planned">None</em>
        </div>
      </div>
      <h2 className="subheading">Found a problem?</h2>
      <p className="wide-copy">Tell us privately through <a href={`${appConfig.githubUrl}/security/advisories/new`} target="_blank" rel="noreferrer">GitHub private vulnerability reporting</a>. Please leave out customer data and passwords, and test only on your own installation.</p>
      <h2 className="subheading">How changes are checked</h2>
      <p className="wide-copy">
        Every change to the source runs the automated tests and a code scan before it is accepted. Automatic checks miss things, which is why the outside test is on the list above. <a href={`${appConfig.githubUrl}/blob/main/docs/security/ASSURANCE-MATRIX.md`} target="_blank" rel="noreferrer">Read the evidence and the open gaps</a>.
      </p>
      <Link to="/docs">
        Read the setup guide and limits <ArrowRight size={15} />
      </Link>
    </PageFrame>
  );
}
export function CommunityPage() {
  return (
    <PageFrame
      eyebrow="Community"
      title="Built in the open."
      lead="Read the code, report a bug or suggest a rule. Anyone can propose a change, and the developer reviews each one before it goes in."
    >
      <div className="community-grid">
        <article>
          <Github />
          <h2>Source repository</h2>
          <p>
            {appConfig.hasRepository
              ? "Browse the code, issues, and release notes."
              : "The public repository is being prepared. The GitHub link will be activated when the project is published."}
          </p>
          <GithubLink />
        </article>
        <article>
          <BookOpen />
          <h2>Read the field notes</h2>
          <p>
            What we learned while building it, written so it helps even if you never use Veycord.
          </p>
          <Link to="/blog">
            Read the notes <ArrowRight size={15} />
          </Link>
        </article>
        <article>
          <Shield />
          <h2>Report a security issue</h2>
          <p>
            Use GitHub private vulnerability reporting for sensitive findings.
            Keep credentials, telemetry and exploit details out of public issues.
          </p>
          <Link to="/security">
            Review security status <ArrowRight size={15} />
          </Link>
        </article>
      </div>
      <div className="github-status" id="project-source">
        <span className="eyebrow">REPOSITORY STATUS</span>
        <h2>
          {appConfig.hasRepository
            ? "Open source on GitHub"
            : "Public repository not published yet"}
        </h2>
        <p>
          {appConfig.hasRepository
            ? "Apache-2.0 project source, setup instructions, security policy and contribution guide."
            : "No public Veycord repository was available in the connected GitHub account during this build. The project CTA is intentionally kept on this status page instead of linking to a dead or unrelated repository."}
        </p>
        {appConfig.hasRepository && (
          <a
            className="button button-primary"
            href={appConfig.githubUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open the repository <ExternalLink size={15} />
          </a>
        )}
      </div>
      <p className="wide-copy">
        Good first contributions include documentation corrections,
        accessibility improvements, synthetic fixture quality, and architecture
        review. Detection content must retain explicit provenance and license
        information.
      </p>
    </PageFrame>
  );
}
