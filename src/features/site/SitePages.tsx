import { useEffect, useRef } from "react";
import React from "react";
import { ArrowRight, Database, BookOpen, Download, ExternalLink, Github, Globe2, HardDrive, LayoutDashboard, LockKeyhole, Menu, Shield, ShieldAlert, RadioTower } from "lucide-react";
import { Link, NavLink, useLocation, useParams } from "react-router-dom";
import { appConfig } from "../../config";
import Brand from "../../components/Brand";
import "./site-redesign.css";
import "./site-public.css";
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
        <span>Veycord Sentinel · Apache-2.0 · Early development</span>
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
    document.title = "Veycord Sentinel | Web app security in plain English";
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
        <li>HTTP collector API</li>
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
          <img src="/brand/veycord-company-story.jpg" alt="Two colleagues review a laptop together in a warmly lit studio." />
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
        <span>Veycord Sentinel · Early development</span>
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
  lead: string;
  children: React.ReactNode;
  visual?: React.ReactNode;
}) {
  const { pathname } = useLocation();
  const routeClass = pathname.split("/").filter(Boolean).join("-") || "home";
  useEffect(() => {
    document.title = `${eyebrow[0] + eyebrow.slice(1).toLowerCase()} | Veycord Sentinel`;
  }, [eyebrow]);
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
        <div className="vs-page-hero__copy"><h1>{title}</h1><p>{lead}</p></div>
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
        {[
          [
            "Connect a source",
            "Send selected events securely from your server.",
            "/integrations",
          ],
          [
            "Review a signal",
            "See the event and rule behind each finding.",
            "https://app.veycordsentinel.com/account",
          ],
          [
            "Keep case context",
            "Track evidence, status, and notes together.",
            "https://app.veycordsentinel.com/account",
          ],
        ].map(([title, body, href]) => (
          <article key={title}>
            <h2>{title}</h2>
            <p>{body}</p>
            {href.startsWith("http") ? <a href={href}>Open workspace <ArrowRight size={15} /></a> : <Link to={href}>Learn more <ArrowRight size={15} /></Link>}
          </article>
        ))}
      </div>
      <div className="notice-block">
        <LockKeyhole />
        <p>
          <b>Pilot scope</b>
          <br />
          Selected events, experimental rules, findings, and basic cases. No code scan or automatic response.
        </p>
      </div>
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
  return <PageFrame eyebrow="Who it’s for" title="Security work for the people behind the app." lead="Start with the activity you choose to share. Review the signal with enough context to decide what to check next." visual={<figure className="site-editorial-photo"><img src="/brand/veycord-company-story.jpg" alt="Two colleagues review a laptop together in a warmly lit studio."/></figure>}>
    <section className="solution-paths" aria-label="Ways to use Veycord Sentinel">
      <article><span>Web app teams</span><h2>Review sign-in and security activity.</h2><Link to="/connections/http">Connect with HTTP <ArrowRight size={15}/></Link></article>
      <article><span>WordPress operators</span><h2>Keep a local history or send selected events.</h2><Link to="/integrations#wordpress">Explore the connector <ArrowRight size={15}/></Link></article>
      <article><span>Security learners</span><h2>Explore a synthetic investigation safely.</h2><Link to="/demo">Try the demo <ArrowRight size={15}/></Link></article>
    </section>
    <div className="solution-boundary"><Shield size={19}/><p><b>Current pilot</b> · Selected events, experimental rules, findings, and basic cases.</p><Link to="/product">Product scope <ArrowRight size={14}/></Link></div>
  </PageFrame>;
}

const articles = [
  { slug: "security-events-without-the-jargon", category: "Getting started", title: "Security events without the jargon", summary: "A practical way to think about sign-in activity, failed checks, and the evidence an investigation needs.", body: ["A security event is a record of something that happened: a sign-in attempt, a change to an administrator account, or a rejected request. The record is a clue, not a verdict.", "Start by asking what system created the event, which identity or object it concerns, and when it happened. Keep only fields needed for investigation, and avoid sending passwords, session tokens, or unnecessary personal information.", "Veycord’s current rules are experimental and evaluate individual events. A finding should prompt a human review of its evidence and context."] },
  { slug: "sending-events-safely", category: "Practical security", title: "Sending application events safely", summary: "Keep collection deliberate: choose events, protect the collector key, and test with synthetic data first.", body: ["Begin with a source you control and a synthetic test event. Confirm the event arrives before enabling delivery of real activity.", "Store collector credentials on the server in a secret manager or protected environment setting. Never place them in browser JavaScript, a public repository, or a support screenshot.", "Choose a small event set and define a retention period. Avoid collecting full request bodies or credentials. A successful receipt confirms intake only; it does not prove parsing or delivery health end to end."] },
  { slug: "what-an-experimental-detection-means", category: "Product notes", title: "What an experimental detection means", summary: "Why an alert is a signal to investigate, not proof that an attack happened.", body: ["A detection rule looks for a defined pattern in the fields available to it. If the source omits context, the rule cannot infer it reliably.", "Experimental rules need positive, negative, and edge-case evidence before their scope can be trusted. Benign activity can match a pattern, and suspicious behavior can be missed.", "Review the event, check whether the source is trustworthy, compare related activity, and record what you learned. Veycord does not yet correlate multi-event sequences or automatically respond."] },
];

export function BlogPage() {
  return <PageFrame eyebrow="Field notes" title="Practical security, without the jargon." lead="Short guides to app events, safe connections, and what a finding can tell you.">
    <section className="field-notes-list" aria-label="Veycord field notes">{articles.map((article)=><article key={article.slug}><div><span>{article.category}</span><h2>{article.title}</h2></div><p>{article.summary}</p><Link to={`/blog/${article.slug}`}>Read note <ArrowRight size={15}/></Link></article>)}</section>
  </PageFrame>;
}

export function BlogArticlePage() {
  const { slug } = useParams();
  const article = articles.find((item) => item.slug === slug);
  if (!article) return <PageFrame eyebrow="Field notes" title="That article isn’t here." lead="Browse the current Veycord Sentinel field notes."><Link to="/blog">View all articles <ArrowRight size={15}/></Link></PageFrame>;
  return <PageFrame eyebrow={`Field notes · ${article.category}`} title={article.title} lead={article.summary}>
    <article className="blog-article">{article.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}<div className="inline-links"><Link to="/blog">All field notes</Link><Link to="/docs">Documentation</Link></div></article>
  </PageFrame>;
}

export function CompanyPage() {
  return <PageFrame eyebrow="Company" title="Built in South Africa. Open to the world." lead="Veycord Sentinel is an open-source project making security activity easier for web app teams to understand." visual={<figure className="site-editorial-photo"><img src="/brand/veycord-company-story.jpg" alt="Two colleagues review a laptop together in a warmly lit studio."/></figure>}>
    <div className="company-story company-story--editorial"><div><h2>Clarity belongs in the product.</h2><p>Choose what to send. See the evidence. Know what to check next.</p><p>We’re building a self-hostable security workspace from South Africa, with a plain-English path from an event to a useful review.</p><Link className="button button-primary" to="/product">Explore the product <ArrowRight size={15}/></Link></div><aside><span>How we work</span><b>Explain the evidence.</b><b>Keep data in your control.</b><b>Be clear about limits.</b></aside></div>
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
            <a className="button button-primary" href="/downloads/veycord-sentinel-wordpress-0.1.1.zip" download>Download the WordPress plugin <Download size={16}/></a>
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
    [
      "Now",
      "Product and learning prototype",
      "Landing pages, synthetic investigation walkthrough, product research brain, framework decision.",
    ],
    [
      "Next",
      "Local end-to-end data path",
      "Bounded event intake, normalization, local storage/search, one tested detection, alert evidence, case record.",
    ],
    [
      "After that",
      "Self-hosted small-team release",
      "Containerized install, first supported sources, basic access control, audit and retention behaviors, backup and upgrade guidance.",
    ],
    [
      "Now, as a pilot",
      "Optional hosted workspaces",
      "Free accounts with separate workspaces. An independent security review and a lawyer’s review of the terms come before any paid plan.",
    ],
  ];
  return (
    <PageFrame
      eyebrow="Roadmap"
      title="A practical path, with gates."
      lead="The roadmap prioritizes an end-to-end local workflow first. The hosted service stays a small, free pilot until security, privacy and cost evidence supports more."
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
          <b>Scope decision</b>
          <br />
          Firewall enforcement, silent automated response, SPL compatibility,
          and multi-node scale are outside the initial product scope.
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
      lead="Veycord Sentinel is a prototype, not a production security service. This page distinguishes current behavior from the controls still required."
    >
      <div className="status-table">
        <div>
          <b>Application event collection</b>
          <span>Private collector accepts bounded, source-bound event batches. Workspace admin must issue a credential.</span>
          <em className="status-ready">Available for controlled pilot</em>
        </div>
        <div>
          <b>Account access</b>
          <span>Verified email, MFA, and server-side workspace membership and role checks protect account access.</span>
          <em className="status-ready">Available</em>
        </div>
        <div>
          <b>Creating an account</b>
          <span>Installations may enable self-service signup after email confirmation and Turnstile are configured. Otherwise, an administrator must invite new users.</span>
          <em className="status-planned">Configuration-dependent</em>
        </div>
        <div>
          <b>Code scanning and fixes</b>
          <span>Sentinel does not scan repositories or deployed sites and does not make code changes.</span>
          <em className="status-planned">Not available</em>
        </div>
        <div>
          <b>Security verification</b>
          <span>
            ASVS-aligned control evidence and independent review remain future
            gates.
          </span>
          <em className="status-planned">Planned</em>
        </div>
      </div>
      <p className="wide-copy">Report sensitive findings through <a href={`${appConfig.githubUrl}/security/advisories/new`} target="_blank" rel="noreferrer">GitHub private vulnerability reporting</a>. Do not include customer data or credentials.</p>
      <h2 className="subheading">Before real telemetry is accepted</h2>
      <ul className="security-list">
        <li>
          Independent verification of identity, workspace isolation, and server-side authorization.
        </li>
        <li>Input, query, retention, concurrency, and cost limits.</li>
        <li>
          Privacy inventory, deletion behavior, residency/subprocessor
          disclosures, and POPIA review.
        </li>
        <li>
          Cross-tenant, export, queued-work, and recovery testing; independent
          security assessment.
        </li>
      </ul>
      <h2 className="subheading">Cisco practices and certification</h2>
      <p className="wide-copy">
        Sentinel is not Cisco certified. Cisco’s public development guidance is a
        reference for our threat modeling, review, testing and vulnerability response.
        Certification would require a defined assessment program, scope and successful
        external evaluation. <a href={`${appConfig.githubUrl}/blob/main/docs/security/ASSURANCE-MATRIX.md`} target="_blank" rel="noreferrer">Read our current assurance evidence and open gaps.</a>
      </p>
      <h2 className="subheading">Security lifecycle we are building toward</h2>
      <p className="wide-copy">
        Cisco describes a lifecycle spanning planning, development, validation,
        launch, operation, and monitoring, supported by threat modeling,
        security requirements, vulnerability testing, and ongoing updates. We
        are using those principles as a maturity reference and translating them
        into evidence gates for this small open-source project; this is not
        Cisco certification or equivalent assurance.
      </p>
      <div className="security-lifecycle">
        {[
          [
            "Plan",
            "Threat model, privacy review, abuse cases, security requirements, and explicit trust boundaries.",
          ],
          [
            "Develop",
            "Secure defaults, reviewed dependencies, secret handling, least privilege, and automated code analysis.",
          ],
          [
            "Validate",
            "Unit and integration tests, dependency/container scans, fuzzing of parsers, and authorization tests.",
          ],
          [
            "Release",
            "Signed builds, SBOM/provenance, reproducible release process, documented known issues, and rollback plan.",
          ],
          [
            "Operate",
            "Hardening guidance, supported versions, backup/restore, logging without sensitive payloads, and incident playbooks.",
          ],
          [
            "Monitor",
            "Coordinated vulnerability disclosure, patch targets, advisories, dependency updates, and end-of-life policy.",
          ],
        ].map(([phase, body]) => (
          <article key={phase}>
            <b>{phase}</b>
            <p>{body}</p>
          </article>
        ))}
      </div>
      <p className="wide-copy">
        The project does not claim POPIA compliance, government approval, or
        production readiness.
      </p>
      <p className="source-links">
        Reference:{" "}
        <a
          href="https://www.cisco.com/c/en/us/products/collateral/servers-unified-computing/compute-security-hardening-guide-standalone-wp.html"
          target="_blank"
          rel="noreferrer"
        >
          Cisco Secure Development Lifecycle overview
        </a>{" "}
        ·{" "}
        <a
          href="https://blogs.cisco.com/security/always-on-assurance"
          target="_blank"
          rel="noreferrer"
        >
          Cisco on continuous security assurance
        </a>
      </p>
      <Link to="/docs">
        Review the setup and product limits <ArrowRight size={15} />
      </Link>
    </PageFrame>
  );
}
export function CommunityPage() {
  return (
    <PageFrame
      eyebrow="Community"
      title="Help shape the first release."
      lead="Veycord Sentinel is early-stage. Contributions are most useful when they improve a real user workflow, strengthen a documented control, or make the project easier to run."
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
          <h2>Read the project brain</h2>
          <p>
            The Obsidian-compatible product brain records research, architecture
            proposals, security gates, and open decisions.
          </p>
          <Link to="/product">
            Review product direction <ArrowRight size={15} />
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
