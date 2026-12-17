import { useEffect } from "react";
import React from "react";
import { ArrowRight, Database, BookOpen, Check, Download, ExternalLink, FileSearch, Github, Globe2, HardDrive, LayoutDashboard, LockKeyhole, Menu, Search, Shield, ShieldAlert, RadioTower } from "lucide-react";
import { Link, NavLink, useLocation, useParams } from "react-router-dom";
import { appConfig } from "../../config";
import Brand from "../../components/Brand";
import "./site-redesign.css";
function SiteHeader() {
  const publicSite = appConfig.publicDemo;
  return (
    <>
    {publicSite && <div className="site-bulletin"><span>South African threat briefings</span><Link to="/threat-briefings">Read the latest reports <ArrowRight size={13}/></Link></div>}
    <header className="site-header">
      <Brand />
      <nav aria-label="Main navigation">
        {publicSite ? <>
          <details className="site-nav-group"><summary>Platform</summary><div className="site-nav-panel"><section><span>Veycord Sentinel</span><b>Security activity, made clearer.</b><p>Connect an app, review a finding, and keep case context together.</p><NavLink to="/product">Explore the platform <ArrowRight size={14}/></NavLink></section><ul><li><NavLink to="/platform/data-pipelines">Data pipelines</NavLink></li><li><NavLink to="/platform/investigations">Investigations</NavLink></li><li><NavLink to="/platform/url-review">URL review</NavLink></li><li><NavLink to="/integrations">Integrations</NavLink></li></ul></div></details>
          <NavLink to="/solutions">Solutions</NavLink>
          <details className="site-nav-group"><summary>Resources</summary><div className="site-nav-panel site-nav-panel--resources"><section><span>Read and learn</span><b>Security, with the source attached.</b><p>Briefings and practical notes for people building web apps.</p><NavLink to="/threat-briefings">Open threat briefings <ArrowRight size={14}/></NavLink></section><ul><li><NavLink to="/blog">Field notes</NavLink></li><li><NavLink to="/docs">Documentation</NavLink></li><li><NavLink to="/roadmap">Roadmap</NavLink></li><li><NavLink to="/security">Security status</NavLink></li></ul></div></details>
          <NavLink to="/company">Company</NavLink>
        </> : <>
          <NavLink to="/workspace">Workspace</NavLink>
          <NavLink to="/account">Account</NavLink>
          <NavLink to="/integrations">Integrations</NavLink>
        </>}
      </nav>
      <div className="site-actions">
        {publicSite ? <>
          <a href="https://app.veycordsentinel.com/account?mode=signup" className="button button-dark-outline">Sign up</a>
          <a href="https://app.veycordsentinel.com/account" className="button button-primary">Sign in <ArrowRight size={16} /></a>
        </> : <a href="https://veycordsentinel.com" className="button button-dark-outline">Veycord website <ExternalLink size={14} /></a>}
      </div>
      <details className="mobile-site-nav">
        <summary aria-label="Open navigation menu">
          <Menu size={21} />
        </summary>
        <nav aria-label="Mobile navigation">
          {publicSite ? <>
            <NavLink to="/product">Platform</NavLink>
            <NavLink to="/platform/data-pipelines">Data pipelines</NavLink>
            <NavLink to="/platform/investigations">Investigations</NavLink>
            <NavLink to="/platform/url-review">URL review</NavLink>
            <NavLink to="/solutions">Solutions</NavLink>
            <NavLink to="/integrations">Integrations</NavLink>
            <NavLink to="/demo">Try the demo</NavLink>
            <NavLink to="/docs">Documentation</NavLink>
            <NavLink to="/threat-briefings">Threat briefings</NavLink>
            <NavLink to="/blog">Blog</NavLink>
            <NavLink to="/roadmap">Roadmap</NavLink>
            <NavLink to="/security">Security</NavLink>
            <NavLink to="/company">Company</NavLink>
            <a href="https://app.veycordsentinel.com/account?mode=signup" className="button button-dark-outline">Sign up</a>
            <a href="https://app.veycordsentinel.com/account" className="button button-primary">Sign in <ArrowRight size={16} /></a>
          </> : <>
            <NavLink to="/workspace">Workspace</NavLink>
            <NavLink to="/account">Account</NavLink>
            <NavLink to="/integrations">Integrations</NavLink>
            <a href="https://veycordsentinel.com" className="button button-dark-outline">Veycord website <ExternalLink size={14} /></a>
          </>}
        </nav>
      </details>
    </header>
    </>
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
          <span>Platform</span>
          <Link to="/product">Product</Link>
          <Link to="/platform/data-pipelines">Data pipelines</Link>
          <Link to="/platform/investigations">Investigations</Link>
          <Link to="/platform/url-review">URL review</Link>
          <Link to="/integrations">Integrations</Link>
        </div>
        <div className="footer-links">
          <span>Resources</span>
          <Link to="/docs">Documentation</Link>
          <Link to="/blog">Field notes</Link>
          <Link to="/threat-briefings">Threat briefings</Link>
          <Link to="/roadmap">Roadmap</Link>
          <Link to="/security">Security</Link>
        </div>
        <div className="footer-links">
          <span>Veycord</span>
          <Link to="/company">About Veycord</Link>
          <Link to="/community">Community</Link>
          <Link to="/demo">Try the demo</Link>
          <GithubLink />
        </div>
      </div>
      <div className="footer-bottom">
        <span>Veycord Sentinel · Early development</span>
        <span>Private workspaces · real event collection is configured by each workspace administrator.</span>
      </div>
    </footer>
  );
}
function ProductPreview() {
  const checks = [
    ["Sign-in activity", "Repeated login failures"],
    ["Account changes", "Administrator role changed"],
    ["Investigation", "Evidence linked to a case"],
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
              <b>Synthetic workspace</b>
            <span className="selected">
              <LayoutDashboard size={15} />
              Overview
            </span>
            <span>
              <Shield size={15} />
              Sources
            </span>
            <span>
              <Database size={15} />
              Events
            </span>
            <span>
              <FileSearch size={15} />
              Findings
            </span>
            <span>
              <BookOpen size={15} />
              Cases
            </span>
          </div>
          <div className="preview-content">
            <div className="preview-title">
              <div>
                <small>RECENT ACTIVITY</small>
                <h2>Signals, with context.</h2>
              </div>
              <span>Synthetic workspace preview · not live data</span>
            </div>
            <div className="preview-counts">
              <div>
                <small>Events received</small>
                <b>48</b>
              </div>
              <div>
                <small>Open findings</small>
                <b>03</b>
              </div>
              <div>
                <small>Cases</small>
                <b>02</b>
              </div>
            </div>
            <div className="preview-events preview-checklist">
              <div className="preview-section-title">
                <b>Findings to review</b>
                <span>Synthetic data</span>
              </div>
              {checks.map(([topic, question], index) => (
                <div className="preview-event" key={topic}>
                  <i className="preview-check-number"><Check size={12} /></i>
                  <span>
                    <b>{question}</b>
                    <small>{String(index + 1).padStart(2, "0")} · {topic}</small>
                  </span>
                    <em>Experimental</em>
                </div>
              ))}
            </div>
            <div className="preview-caption">
              Illustrative synthetic data · not a live customer workspace
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function HeroProductPlaceholder() {
  return (
    <div className="hero-product-stage" aria-label="Workspace dashboard preview is in progress">
      <div className="hero-product-window">
        <div className="hero-product-topbar">
          <span className="hero-product-brand"><Brand placement="preview" /></span>
          <span className="hero-product-status">Workspace preview · in progress</span>
        </div>
        <div className="hero-product-surface">
          <div className="hero-product-placeholder-copy">
            <span className="hero-product-placeholder-mark" aria-hidden="true"><LayoutDashboard size={24} /></span>
            <p className="eyebrow">The Veycord workspace</p>
            <h2>Built around the real work.</h2>
            <p>We’re finishing the live workspace view. This preview will show the actual product when it’s ready.</p>
          </div>
        </div>
      </div>
      <span className="hero-product-caption">Dashboard preview in progress · no sample data shown</span>
    </div>
  );
}
export function Landing() {
  React.useEffect(() => {
    document.title = "Veycord Sentinel | Web app security in plain English";
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let cancelled = false;
    let context: { revert: () => void } | undefined;
    let hero: HTMLElement | null = null;
    let consolePanel: HTMLElement | null = null;
    let movePanel: ((event: PointerEvent) => void) | undefined;
    let resetPanel: (() => void) | undefined;
    void import("gsap").then(({ gsap }) => {
      if (cancelled) return;
      hero = document.querySelector<HTMLElement>(".hero-panther");
      consolePanel = hero?.querySelector<HTMLElement>(".hero-console") ?? null;
      context = gsap.context(() => {
        const entrance = gsap.timeline({ defaults: { ease: "power3.out" } });
        entrance.fromTo(".hero-panther .hero-copy > *", { autoAlpha: 0, y: 22 }, { autoAlpha: 1, y: 0, duration: .72, stagger: .075 });
        entrance.fromTo(".hero-panther .hero-console", { autoAlpha: 0, y: 58, scale: .96 }, { autoAlpha: 1, y: 0, scale: 1, duration: 1.15 }, "-=.4");
        gsap.to(".hero-panther__landscape", { backgroundPosition: "center,center,58% 68%", scale: 1.13, duration: 22, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(".hero-light", { xPercent: 22, yPercent: -16, scale: 1.32, opacity: .92, duration: 7.4, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(".hero-wave__ridge", { xPercent: -9, y: -20, duration: 8.2, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(".hero-wave__ridge--far", { xPercent: 6, y: 9, duration: 11, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(".hero-wave__ridge--near", { xPercent: -4, y: -8, duration: 9.5, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(".hero-wave__points", { xPercent: 8, y: 10, strokeDashoffset: -64, duration: 5.2, repeat: -1, yoyo: true, ease: "sine.inOut" });
        gsap.to(".hero-console", { y: -8, duration: 4.6, repeat: -1, yoyo: true, ease: "sine.inOut", delay: 1.6 });
      });
      if (hero && consolePanel && window.matchMedia("(pointer: fine)").matches) {
        const tiltX = gsap.quickTo(consolePanel, "rotationX", { duration: .55, ease: "power2.out" });
        const tiltY = gsap.quickTo(consolePanel, "rotationY", { duration: .55, ease: "power2.out" });
        movePanel = (event) => {
          const bounds = hero!.getBoundingClientRect();
          const x = (event.clientX - bounds.left) / bounds.width - .5;
          const y = (event.clientY - bounds.top) / bounds.height - .5;
          tiltY(x * 2.4);
          tiltX(y * -1.6);
        };
        resetPanel = () => { tiltX(0); tiltY(0); };
        hero.addEventListener("pointermove", movePanel, { passive: true });
        hero.addEventListener("pointerleave", resetPanel, { passive: true });
      }
    });
    return () => {
      cancelled = true;
      if (hero && movePanel) hero.removeEventListener("pointermove", movePanel);
      if (hero && resetPanel) hero.removeEventListener("pointerleave", resetPanel);
      context?.revert();
    };
  }, []);
  return (
    <>
      <main className="site-page site-page--home">
        <SiteHeader />
        <section className="hero hero-editorial hero-panther">
          <div className="hero-panther__landscape" aria-hidden="true" />
          <div className="hero-light" aria-hidden="true" />
          <div className="hero-light hero-light--secondary" aria-hidden="true" />
          <div className="hero-wave" aria-hidden="true"><svg viewBox="0 0 1600 260" preserveAspectRatio="none"><defs><pattern id="wave-dots" width="13" height="13" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#ff6a00" opacity=".72"/></pattern><linearGradient id="wave-glow" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#ff6a00" stopOpacity=".32"/><stop offset="1" stopColor="#ff6a00" stopOpacity="0"/></linearGradient></defs><path className="hero-wave__glow" d="M0 205 C210 178 280 224 470 194 S730 112 930 165 S1160 225 1330 163 S1490 135 1600 150 V260 H0Z" fill="url(#wave-glow)"/><path className="hero-wave__ridge hero-wave__ridge--far" d="M-20 220 C180 177 286 238 470 207 S736 128 932 179 S1160 236 1335 176 S1518 146 1640 164" fill="none" stroke="#ff8a47" strokeWidth="1.3"/><path className="hero-wave__ridge" d="M-20 202 C180 164 286 232 470 193 S736 111 932 165 S1160 225 1335 162 S1518 132 1640 150" fill="none" stroke="#ff6a00" strokeWidth="2"/><path className="hero-wave__ridge hero-wave__ridge--near" d="M-20 231 C180 192 286 249 470 221 S736 148 932 196 S1160 246 1335 191 S1518 162 1640 180" fill="none" stroke="#ff6a00" strokeWidth="1"/><path className="hero-wave__points" d="M-20 211 C180 173 286 241 470 202 S736 120 932 174 S1160 234 1335 171 S1518 141 1640 159" fill="none" stroke="url(#wave-dots)" strokeWidth="18" strokeDasharray="2 4"/></svg></div>
          <div className="hero-copy">
          <div className="eyebrow">
              Open-source security for web app builders
            </div>
            <h1><span className="hero-headline-line">Understand your</span>{" "}<span className="hero-headline-line">web app’s security.</span></h1>
            <p className="hero-lede">
              Start with a sample, learn what to check, then connect selected app activity when you’re ready.
            </p>
            <div className="hero-buttons">
              <Link to="/demo" className="button button-primary button-large">
                Try the sample <ArrowRight size={17} />
              </Link>
              <Link
                to="/integrations"
                className="button button-outline button-large"
              >
                Connect an app <ArrowRight size={16} />
              </Link>
            </div>
            <p className="hero-disclosure">The sample is practice data. Project checks are focused and local; connected monitoring is separate.</p>
          </div>
          <div className="hero-console" aria-label="Illustrative synthetic workspace preview">
            <HeroProductPlaceholder />
          </div>
        </section>
        <div className="proof-strip">
          <span>Open source, by design</span>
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
            <span className="eyebrow">Two ways to use Veycord</span>
            <h2>Learn first. Monitor when you’re ready.</h2>
            <p>Practice with a sample and review selected files locally. When you want runtime visibility, connect a supported source to a private Sentinel workspace.</p>
            <ul className="platform-points">
              <li><Search size={18} />See what happened</li>
              <li><ShieldAlert size={18} />Understand why it matters</li>
              <li><FileSearch size={18} />Know what to check next</li>
            </ul>
            <div className="platform-actions">
              <Link to="/demo" className="button button-primary button-large">Explore the sample <ArrowRight size={17} /></Link>
              <Link to="/integrations" className="button button-dark-outline button-large">View integrations <ArrowRight size={17} /></Link>
            </div>
          </div>
          <div className="platform-device" aria-label="How application events reach an investigation">
            <div className="data-map" aria-hidden="true">
              <div className="data-map-core"><Shield size={34}/><b>Veycord Sentinel</b><small>Private workspace</small></div>
              <div className="data-map-node data-map-node--left"><Database/><b>Server events</b><small>Selected by you</small></div>
              <div className="data-map-node data-map-node--right"><FileSearch/><b>Findings</b><small>Rule-based signals</small></div>
              <div className="data-map-node data-map-node--bottom"><BookOpen/><b>Cases</b><small>Team review</small></div>
              <span className="data-map-line data-map-line--left"/><span className="data-map-line data-map-line--right"/><span className="data-map-line data-map-line--bottom"/>
            </div>
            <p className="data-map-caption">A bounded event path. No browser credential, code execution, or automatic remediation.</p>
          </div>
        </section>
        <section className="home-story-band"><div><span className="eyebrow">Made in South Africa</span><h2>Security that speaks plainly.</h2><p>Open-source by design. Built for the people running web apps.</p><Link to="/company" className="text-button">Meet Veycord <ArrowRight size={15}/></Link></div><figure className="home-story-band__photo"><img src="/brand/veycord-company-story.jpg" alt="Two colleagues review a laptop together in a warmly lit studio."/><figcaption>Illustrative image · created for Veycord Sentinel</figcaption></figure></section>
        <section className="site-section intro-section workflow-section" id="workflow">
          <div className="section-heading">
          <span className="eyebrow">A clear first journey</span>
            <h2>
              Learn. Connect. Review.
            </h2>
          </div>
          <p className="section-copy">Start with practice data. Connect your own source only when you’re ready.</p>
          <div className="workflow-grid">
            <article>
              <span className="step-index">01</span>
              <Search />
              <h3>Learn with a sample</h3>
              <p>Use TinyCart and focused project checks to learn what to look for. This does not scan your live site.</p>
              <Link to="/demo">
                Try the sample <ArrowRight />
              </Link>
            </article>
            <article>
              <span className="step-index">02</span>
              <ShieldAlert />
              <h3>Connect selected activity</h3>
              <p>Send chosen server-side events through a supported integration. Keep the source key on your server.</p>
              <Link to="/integrations">
                View connection options <ArrowRight />
              </Link>
            </article>
            <article>
              <span className="step-index">03</span>
              <FileSearch />
              <h3>Review what arrived</h3>
              <p>Inspect received events and rule-based findings, then keep follow-up in a case.</p>
              <a href="https://app.veycordsentinel.com/account">
                Open private workspace <ArrowRight />
              </a>
            </article>
          </div>
        </section>
        <section className="home-briefings" aria-labelledby="home-briefings-title">
          <div className="home-briefings__heading">
            <div><span className="eyebrow">Threat briefings</span><h2 id="home-briefings-title">Security news, in context.</h2><p>Short summaries. Original sources.</p></div>
            <Link to="/threat-briefings">All briefings <ArrowRight size={16}/></Link>
          </div>
          <div className="home-briefings__grid">
            <article className="home-briefing-feature"><span>South Africa · 7 Dec 2026</span><h3>Transnet terminal operations resume after cyberattack</h3><p>Associated Press reports the operational impact and quotes Transnet’s early statement that the threat was contained.</p><a href="https://apnews.com/article/south-africa-transnet-port-terminal-cyberattack-8644ef394b3d377544347d763edb3111" target="_blank" rel="noreferrer">Read Associated Press <ExternalLink size={14}/></a></article>
            <div className="home-briefings__list">
              <article><span>South Africa · 9 Dec 2026</span><h3>Information Regulator calls for breach accountability</h3><p>The regulator’s media statement highlights data breach concerns and safeguards for personal information.</p><a href="https://inforegulator.org.za/wp-content/uploads/2026/12/FINAL-MEDIA-STATEMENT-SPIKE-IN-DATA-BREACHES-09-DEC-2026.pdf" target="_blank" rel="noreferrer">Read the regulator statement <ExternalLink size={14}/></a></article>
              <article><span>Global · 9 Dec 2026</span><h3>CERT-EU publishes critical IIS and HTTP.sys advisory</h3><p>Technical guidance for teams that operate affected Microsoft web server infrastructure.</p><a href="https://www.cert.europa.eu/publications/security-advisories/2026-024/" target="_blank" rel="noreferrer">Read CERT-EU advisory <ExternalLink size={14}/></a></article>
            </div>
          </div>
          <small>Curated links, not a live threat feed.</small>
        </section>
        <section className="github-callout" id="project-source">
          <div>
            <span className="eyebrow">Follow the build</span>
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
  return (
    <main className={`site-page${compact ? " site-page--workspace" : ""}`}>
      <SiteHeader />
      <section className={`inner-hero inner-hero--${routeClass}${visual ? " inner-hero--visual" : ""}`}>
        <div className="inner-hero__copy"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{lead}</p></div>
        {visual && <div className="inner-hero__visual" aria-hidden="true">{visual}</div>}
      </section>
      <div className={`inner-content inner-content--${routeClass}`}>{children}</div>
      <SiteFooter />
    </main>
  );
}
export function ProductPage() {
  return (
    <PageFrame
      eyebrow="Platform · Overview"
      title="Security activity, made clearer."
      lead="Connect selected app events. See why they matter. Know what to check next."
      visual={<ProductPreview />}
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
  return <PageFrame eyebrow="Who it’s for" title="Security work for the people behind the app." lead="Start with the activity you choose to share. Review the signal with enough context to decide what to check next." visual={<figure className="site-editorial-photo"><img src="/brand/veycord-company-story.jpg" alt="Two colleagues review a laptop together in a warmly lit studio."/><figcaption>Illustrative image created for Veycord Sentinel</figcaption></figure>}>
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
    <p className="field-notes-caption">Educational project notes. Review your own evidence and source guidance for operational decisions.</p>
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
  return <PageFrame eyebrow="Company" title="Built in South Africa. Open to the world." lead="Veycord Sentinel is an open-source project making security activity easier for web app teams to understand." visual={<figure className="site-editorial-photo"><img src="/brand/veycord-company-story.jpg" alt="Two colleagues review a laptop together in a warmly lit studio."/><figcaption>Illustrative image created for Veycord Sentinel</figcaption></figure>}>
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
      eyebrow="Roadmap"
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
