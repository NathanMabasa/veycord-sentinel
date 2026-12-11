import { useEffect } from "react";
import React from "react";
import { ArrowRight, Database, BookOpen, Check, Download, ExternalLink, FileSearch, Github, HardDrive, LayoutDashboard, LockKeyhole, Menu, Search, Shield, ShieldAlert } from "lucide-react";
import { Link, NavLink } from "react-router-dom";
import { appConfig } from "../../config";
import Brand from "../../components/Brand";
import "./site-redesign.css";
function SiteHeader() {
  const publicSite = appConfig.publicDemo;
  return (
    <header className="site-header">
      <Brand />
      <nav aria-label="Main navigation">
        {publicSite ? <>
          <NavLink to="/product">Product</NavLink>
          <NavLink to="/integrations">Integrations</NavLink>
          <NavLink to="/demo">Demo</NavLink>
          <NavLink to="/docs">Docs</NavLink>
          <NavLink to="/security">Security</NavLink>
        </> : <>
          <NavLink to="/account">Workspace</NavLink>
          <NavLink to="/integrations">Integrations</NavLink>
        </>}
      </nav>
      <div className="site-actions">
        {publicSite ? <>
          <GithubLink />
          <a href="https://app.veycordsentinel.com/account" className="button button-primary">Sign in <ArrowRight size={16} /></a>
        </> : <a href="https://veycordsentinel.com" className="button button-dark-outline">Veycord website <ExternalLink size={14} /></a>}
      </div>
      <details className="mobile-site-nav">
        <summary aria-label="Open navigation menu">
          <Menu size={21} />
        </summary>
        <nav aria-label="Mobile navigation">
          {publicSite ? <>
            <NavLink to="/product">Product</NavLink>
            <NavLink to="/integrations">Integrations</NavLink>
            <NavLink to="/demo">Demo</NavLink>
            <NavLink to="/docs">Docs</NavLink>
            <NavLink to="/security">Security</NavLink>
            <a href="https://app.veycordsentinel.com/account" className="button button-primary">Sign in <ArrowRight size={16} /></a>
          </> : <>
            <NavLink to="/account">Workspace</NavLink>
            <NavLink to="/integrations">Integrations</NavLink>
            <a href="https://veycordsentinel.com" className="button button-dark-outline">Veycord website <ExternalLink size={14} /></a>
          </>}
        </nav>
      </details>
    </header>
  );
}
function GithubLink({ large = false }: { large?: boolean }) {
  return appConfig.hasRepository ? (
    <a
      className={`button ${large ? "button-large" : ""} button-dark-outline`}
      href={appConfig.githubUrl}
      target="_blank"
      rel="noreferrer"
    >
      <Github size={17} /> View on GitHub <ExternalLink size={14} />
    </a>
  ) : (
    <Link
      className={`button ${large ? "button-large" : ""} button-dark-outline`}
      to="/community#project-source"
    >
      <Github size={17} /> GitHub project <ArrowRight size={14} />
    </Link>
  );
}
function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-main">
        <div>
          <Brand placement="footer" />
          <p>Open-source security for web app builders.</p>
        </div>
        <div className="footer-links">
          <span>Explore</span>
          <Link to="/product">Product</Link>
          <Link to="/get-started">Getting started</Link>
          <Link to="/integrations">Integrations</Link>
          <Link to="/roadmap">Roadmap</Link>
        </div>
        <div className="footer-links">
          <span>Project</span>
          <Link to="/security">Security</Link>
          <Link to="/community">Community</Link>
          <GithubLink />
        </div>
      </div>
      <div className="footer-bottom">
        <span>Veycord Sentinel · Early development</span>
        <span>Invitation-only app · real event collection is configured by your workspace administrator.</span>
      </div>
    </footer>
  );
}
function ProductPreview() {
  const checks = [
    ["Sign-in", "Can bots keep guessing passwords?"],
    ["Customer data", "Can one user open someone else’s records?"],
    ["Private keys", "Could a secret appear in your browser?"],
    ["Error messages", "Do errors reveal how your app works?"],
  ];
  return (
    <div className="product-preview" aria-label="Synthetic Veycord Sentinel preview">
      <div className="preview-window">
        <div className="preview-top">
          <Brand placement="preview" />
          <span className="preview-demo-tag">Illustrative dashboard preview</span>
        </div>
        <div className="preview-layout">
          <div className="preview-nav">
            <b>Sample app</b>
            <span className="selected">
              <LayoutDashboard size={15} />
              Overview
            </span>
            <span>
              <Shield size={15} />
              Sign-in
            </span>
            <span>
              <LockKeyhole size={15} />
              Customer data
            </span>
            <span>
              <FileSearch size={15} />
              Private keys
            </span>
            <span>
              <BookOpen size={15} />
              Error messages
            </span>
          </div>
          <div className="preview-content">
            <div className="preview-title">
              <div>
                <small>WEB APP SECURITY BASICS</small>
                <h2>What should I check?</h2>
              </div>
              <span>Workspace preview · not a live scan</span>
            </div>
            <div className="preview-counts">
              <div>
                <small>Practice topics</small>
                <b>04</b>
              </div>
              <div>
                <small>Site scans</small>
                <b>0</b>
              </div>
              <div>
                <small>Connection</small>
                <b>None</b>
              </div>
            </div>
            <div className="preview-events preview-checklist">
              <div className="preview-section-title">
                <b>Start with these questions</b>
                <span>Plain English</span>
              </div>
              {checks.map(([topic, question], index) => (
                <div className="preview-event" key={topic}>
                  <i className="preview-check-number"><Check size={12} /></i>
                  <span>
                    <b>{question}</b>
                    <small>{String(index + 1).padStart(2, "0")} · {topic}</small>
                  </span>
                  <em>Read guide</em>
                </div>
              ))}
            </div>
            <div className="preview-caption">
              Example layout only · connect your own server-side events
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
export function Landing() {
  React.useEffect(() => {
    document.title = "Veycord Sentinel | Web app security in plain English";
  }, []);
  return (
    <>
      <main className="site-page site-page--home">
        <SiteHeader />
        <section className="hero hero-editorial hero-panther">
          <div className="hero-copy">
          <div className="eyebrow">
              Open-source security for web app builders
            </div>
            <h1><span className="hero-headline-line">Know what to check</span>{" "}<span className="hero-headline-line">before you <em>ship.</em></span></h1>
            <p className="hero-lede">
              Connect selected server-side events from your web application or WordPress site. Review activity, findings, and cases in one workspace, with plain-English guidance for what to check next.
            </p>
            <div className="hero-buttons">
              <Link to="/integrations" className="button button-primary button-large">
                Connect an application <ArrowRight size={17} />
              </Link>
              <Link
                to="/product"
                className="button button-outline button-large"
              >
                See how it works <ArrowRight size={16} />
              </Link>
            </div>
            <p className="hero-disclosure">
              Invitation-only workspace. An administrator issues a private collector key for each source.
            </p>
            <Link className="hero-connection-link" to="/integrations">View integrations and WordPress plugin <ArrowRight size={15} /></Link>
          </div>
          <div className="hero-panther-art" aria-hidden="true">
            <img src="/brand/veycord-sentinel-panther-hero.png" alt="" />
          </div>
        </section>
        <div className="proof-strip">
          <span>OPEN BY DESIGN</span>
          <div>
            <Shield />
            <span><b>Apache-2.0</b><small>Open-source core</small></span>
          </div>
          <div>
            <HardDrive />
            <span><b>Self-hostable</b><small>Run in your environment</small></span>
          </div>
          <div>
            <Database />
            <span><b>WordPress plugin</b><small>Optional server-side event delivery</small></span>
          </div>
        </div>
        <section className="site-section platform-section" id="product">
          <div className="platform-copy">
            <span className="eyebrow">THE SENTINEL WORKSPACE</span>
            <h2>Security guidance for your web app.</h2>
            <p>Send a small, selected set of security events from your server. Veycord helps your team search activity and investigate findings in one place.</p>
            <ul className="platform-points">
              <li><Search size={18} />Ask better questions about sign-in and user access</li>
              <li><ShieldAlert size={18} />Keep private keys out of browser code</li>
              <li><FileSearch size={18} />Review events, findings, and investigation cases</li>
            </ul>
            <Link to="/integrations" className="button button-primary button-large">Connect your application <ArrowRight size={17} /></Link>
          </div>
          <div className="platform-device">
            <ProductPreview />
          </div>
        </section>
        <section className="site-section intro-section workflow-section" id="workflow">
          <div className="section-heading">
            <span className="eyebrow">FROM YOUR APP TO AN INVESTIGATION</span>
            <h2>
              Connect an event,
              <br />
              understand what happened.
            </h2>
          </div>
          <p className="section-copy">Keep the collector on your server. Send only the events your team chooses, then investigate them from the private Veycord workspace.</p>
          <div className="workflow-grid">
            <article>
              <span className="step-index">01</span>
              <Search />
              <h3>Connect your server</h3>
              <p>
                Add a source-bound collector credential to your server-side environment. Never put it in browser code or a page builder.
              </p>
              <Link to="/integrations">
                Set up a web app <ArrowRight />
              </Link>
            </article>
            <article>
              <span className="step-index">02</span>
              <ShieldAlert />
              <h3>Choose what to send</h3>
              <p>
                Send selected sign-in and security events in small batches. The collector cannot read your workspace or change your application.
              </p>
              <Link to="/integrations">
                View connection options <ArrowRight />
              </Link>
            </article>
            <article>
              <span className="step-index">03</span>
              <FileSearch />
              <h3>Investigate in Veycord</h3>
              <p>
                Search stored events, review rule-based findings, and keep investigation cases in your workspace.
              </p>
              <a href="https://app.veycordsentinel.com/account">
                Sign in to your workspace <ArrowRight />
              </a>
            </article>
          </div>
        </section>
        <section className="site-section principles-section">
          <div className="section-heading">
            <span className="eyebrow">OPEN BY DEFAULT</span>
            <h2>
              Built around control,
              <br />
              clarity, and learning.
            </h2>
          </div>
          <div className="principle-list">
            <article>
              <b>Free to run</b>
              <p>
                The planned core has no event cap or feature expiry. Run it
                yourself without a required hosted account.
              </p>
            </article>
            <article>
              <b>Local-first path</b>
              <p>
                Begin with synthetic data. Self-hosted operation is a
                first-class goal for teams that need to keep data on their own
                infrastructure.
              </p>
            </article>
            <article>
              <b>Plain-English first</b>
              <p>
                Explain what a check means, why it matters, and what a builder can do next.
              </p>
            </article>
            <article>
              <b>Evidence over claims</b>
              <p>
                Security controls, known gaps, and operational limits should be
                documented and reviewable as the project grows.
              </p>
            </article>
          </div>
          <Link className="text-button" to="/product">
            See product scope and current status <ArrowRight size={16} />
          </Link>
        </section>
        <section className="architecture-band">
          <div>
            <span className="eyebrow">PRODUCT DIRECTION · EARLY DEVELOPMENT</span>
            <h2>
              One workflow for
              <br />
              code and activity.
            </h2>
            <p>
              Code and configuration scanning are not included yet. The current application stores events you choose to send, evaluates its detection rules, and helps your team review findings and cases.
            </p>
            <Link to="/product" className="button button-outline">
              Read the current product scope <ArrowRight size={15} />
            </Link>
          </div>
          <div className="architecture-flow">
            <div>
              <b>Code and settings</b>
              <span>Checks planned</span>
            </div>
            <i />
            <div>
              <b>App activity</b>
              <span>Server-side event API</span>
            </div>
            <i />
            <div>
              <b>Plain-English guidance</b>
              <span>Explain the signal and next check</span>
            </div>
            <i />
            <div>
              <b>Investigate findings</b>
              <span>Cases stored in your workspace</span>
            </div>
            <small>
              Live connection requires an administrator-issued collector credential
            </small>
          </div>
        </section>
        <section className="github-callout" id="project-source">
          <div>
            <span className="eyebrow">FOLLOW THE BUILD</span>
            <h2>
              Make security tooling
              <br />
              more open and teachable.
            </h2>
            <p>
              Connect an application, run Sentinel on infrastructure you control, or help improve the source on GitHub. The project is Apache-2.0 licensed, with architecture decisions and known limits open for review.
            </p>
          </div>
          <div className="github-actions">
            <Link to="/integrations" className="button button-primary button-large">
              Browse integrations <ArrowRight size={17} />
            </Link>
            <GithubLink large />
            <span>
              {appConfig.hasRepository
                ? "Source code and project history"
                : "GitHub source will be linked when the public repository is ready"}
            </span>
          </div>
        </section>
        <SiteFooter />
      </main>
    </>
  );
}

export function PageFrame({
  eyebrow,
  title,
  lead,
  children,
  compact = false,
}: {
  compact?: boolean;
  eyebrow: string;
  title: string;
  lead: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    document.title = `${eyebrow[0] + eyebrow.slice(1).toLowerCase()} | Veycord Sentinel`;
  }, [eyebrow]);
  return (
    <main className={`site-page${compact ? " site-page--workspace" : ""}`}>
      <SiteHeader />
      <section className="inner-hero">
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{lead}</p>
      </section>
      <div className="inner-content">{children}</div>
      <SiteFooter />
    </main>
  );
}
export function ProductPage() {
  return (
    <PageFrame
      eyebrow="PRODUCT"
      title="Understand the security activity from your web app."
      lead="Veycord Sentinel receives selected server-side events, applies its current detection rules, and gives your team a workspace to search activity and manage investigations."
    >
      <div className="page-feature-grid">
        {[
          [
            "Connect your web app",
            "Send selected authentication and application security events from your server using a source-bound, ingest-only credential.",
            "/integrations",
          ],
          [
            "Review activity",
            "Search the events your application sends and read matching rule-based findings in one workspace.",
            "https://app.veycordsentinel.com/account",
          ],
          [
            "Investigate cases",
            "Keep findings, notes, status, and evidence together while your team reviews what happened.",
            "https://app.veycordsentinel.com/account",
          ],
          [
            "Connect WordPress",
            "Install the lightweight plugin to keep a small local activity history or send selected events to your private workspace.",
            "/integrations#wordpress",
          ],
          [
            "Manage your data",
            "Run the Node and PostgreSQL application on infrastructure you control. Customer telemetry is not sent to Veycord’s public website.",
            "/get-started",
          ],
          [
            "Plain-English guidance",
            "Understand what an event or finding means and what to review next. Sentinel does not scan or automatically fix application code.",
            "/docs",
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
          <b>Current product boundary</b>
          <br />
          This release monitors events you deliberately send. It does not inspect a repository, crawl a live website, find every vulnerability, or apply code fixes. Workspace access is invitation-only and connection credentials are set up by an administrator.
        </p>
      </div>
      <h2 className="subheading">Architecture direction</h2>
      <p className="wide-copy">
        The public website is deployed separately from the private application. Cloudflare serves the website; a Cloudflare Tunnel publishes the Node and PostgreSQL workspace at app.veycordsentinel.com without exposing the database port. The WordPress adapter and HTTP collector send bounded events to that private service.
      </p>
      <div className="inline-links">
        <Link to="/roadmap">See the roadmap</Link>
        <Link to="/security">See security requirements</Link>
        <Link to="/integrations">Connect an application</Link>
      </div>
    </PageFrame>
  );
}
export function DocsPage() {
  return (
    <PageFrame
      eyebrow="DOCUMENTATION"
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
            <a className="button button-primary" href="/downloads/veycord-sentinel-wordpress-0.1.0.zip" download>Download the WordPress plugin <Download size={16}/></a>
          </section>
          <section id="limits">
            <h2>Know the current limits</h2>
            <p>Sentinel records selected events and evaluates its current rule set. It does not scan code or deployed pages, guarantee detection, or automatically repair vulnerabilities. User access is invitation-only, and administrators manage collector credentials.</p>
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
      "Later, gated",
      "Optional hosted real-data workspaces",
      "Identity, tenant isolation, privacy, deletion, cost control, operations review, and independent security evidence before any pilot.",
    ],
  ];
  return (
    <PageFrame
      eyebrow="ROADMAP"
      title="A practical path, with gates."
      lead="The roadmap prioritizes an end-to-end local workflow first. Hosted real telemetry stays behind security, privacy, and cost evidence."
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
      eyebrow="SECURITY"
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
          <span>Invitation-only sign-in, MFA, roles, and workspace membership checks are implemented.</span>
          <em className="status-ready">Available</em>
        </div>
        <div>
          <b>Self-service signup</b>
          <span>Open registration and automated college/workspace provisioning are not enabled.</span>
          <em className="status-planned">Not available</em>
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
      eyebrow="COMMUNITY"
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
