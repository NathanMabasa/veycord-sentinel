import { lazy, Suspense, useEffect, useRef, type ComponentType } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Landing, PageFrame, ProductPage, DocsPage, RoadmapPage, SecurityPage, CommunityPage, SolutionsPage, BlogPage, BlogArticlePage, CompanyPage, ThreatBriefingsPage, PlatformTopicPage } from "./features/site/SitePages";
import WorkspacePage from "./features/workspace/WorkspacePage";
import ApiExplorer from "./ApiExplorer";
import { appConfig } from "./config";
import NotFound from "./components/NotFound";
import { GetStartedPage, ConnectionsPage, HttpSetupPage } from "./features/site/OnboardingPages";
let LoadedAccount: ComponentType | null = null;
const loadAccount = () => import('./features/account/AccountPage').then(module => { LoadedAccount = module.default; return module; });
const LazyAccount = lazy(loadAccount);
/** lazy() shows its fallback for a moment even when the code is already here. */
function AccountPage() { return LoadedAccount ? <LoadedAccount /> : <LazyAccount />; }

/** What the first page needs before the opening screen leaves. If it fails here, the page itself reports it. */
export async function prepare() {
  if (appConfig.publicDemo) return;
  const account = loadAccount().catch(() => {});
  if (/^\/(account|login)\/?$/.test(window.location.pathname)) await account;
}
const Console = lazy(() => import('./features/demo/Console'));

function RoutePosition() {
  const { pathname, hash } = useLocation();
  const previousPath = useRef(pathname);
  useEffect(() => {
    const changed = previousPath.current !== pathname;
    previousPath.current = pathname;
    if (hash) {
      try { document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }); } catch { /* Invalid fragments do not block navigation. */ }
    } else if (changed) {
      window.scrollTo(0, 0);
      const heading = document.querySelector<HTMLElement>("h1");
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    }
  }, [pathname, hash]);
  return null;
}

function ExternalLogin() {
  useEffect(() => { window.location.replace("https://app.veycordsentinel.com/account"); }, []);
  return <PageFrame eyebrow="SIGN IN" title="Open your private workspace." lead="Continue to the separate Veycord Sentinel application."><a className="button button-primary" href="https://app.veycordsentinel.com/account">Continue to sign in</a></PageFrame>;
}

function App() {
  return <BrowserRouter useTransitions={false}><RoutePosition /><AppRoutes /></BrowserRouter>;
}

export function AppRoutes() {
  return appConfig.publicDemo ? <Routes>
    <Route path="/" element={<Landing />} />
    <Route path="/product" element={<ProductPage />} />
    <Route path="/platform/data-pipelines" element={<PlatformTopicPage topic="data" />} />
    <Route path="/platform/investigations" element={<PlatformTopicPage topic="investigations" />} />
    <Route path="/platform/url-review" element={<PlatformTopicPage topic="url" />} />
    <Route path="/solutions" element={<SolutionsPage />} />
    <Route path="/blog" element={<BlogPage />} />
    <Route path="/blog/:slug" element={<BlogArticlePage />} />
    <Route path="/threat-briefings" element={<ThreatBriefingsPage />} />
    <Route path="/company" element={<CompanyPage />} />
    <Route path="/get-started" element={<GetStartedPage />} />
    <Route path="/connections" element={<ConnectionsPage />} />
    <Route path="/integrations" element={<ConnectionsPage />} />
    <Route path="/connections/http" element={<HttpSetupPage />} />
    <Route path="/docs" element={<DocsPage />} />
    <Route path="/docs/api" element={<PageFrame eyebrow="API REFERENCE" title="Inspect the API, one request at a time." lead="Run a request against sample data and see the exact JSON it returns."><ApiExplorer /></PageFrame>} />
    <Route path="/demo" element={<Suspense fallback={<p role="status">Loading the synthetic demo…</p>}><Console /></Suspense>} />
    <Route path="/roadmap" element={<RoadmapPage />} />
    <Route path="/security" element={<SecurityPage />} />
    <Route path="/community" element={<CommunityPage />} />
    <Route path="/account" element={<ExternalLogin />} />
    <Route path="*" element={<NotFound />} />
  </Routes> : <Routes>
    <Route path="/" element={<Navigate to="/workspace" replace />} />
    <Route path="/login" element={<Navigate to="/account" replace />} />
    {['/signup', '/sign-up', '/register'].map(path => <Route key={path} path={path} element={<Navigate to="/account?mode=signup" replace />} />)}
    <Route path="/account" element={<Suspense fallback={<p role="status">Loading account access…</p>}><AccountPage/></Suspense>} />
    <Route path="/workspace" element={<WorkspacePage />} />
    <Route path="*" element={<NotFound />} />
  </Routes>;
}

export default App;
