import { lazy, Suspense, useEffect, useRef } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Landing, PageFrame, ProductPage, DocsPage, RoadmapPage, SecurityPage, CommunityPage, SolutionsPage, BlogPage, BlogArticlePage, CompanyPage, ThreatBriefingsPage, PlatformTopicPage } from "./features/site/SitePages";
import PrivateWorkspace from "./PrivateWorkspace";
import WorkspacePage from "./features/workspace/WorkspacePage";
import ApiExplorer from "./ApiExplorer";
import { appConfig } from "./config";
import { GetStartedPage, ConnectionsPage, HttpSetupPage } from "./features/site/OnboardingPages";
const AccountPage = lazy(() => import('./features/account/AccountPage'));
const Console = lazy(() => import('./features/demo/Console'));

function RoutePosition() {
  const { pathname, hash } = useLocation();
  const previousPath = useRef(pathname);
  useEffect(() => {
    const changed = previousPath.current !== pathname;
    previousPath.current = pathname;
    if (hash) {
      try { document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }); } catch { /* Invalid fragments do not block navigation. */ }
    } else {
      window.scrollTo(0, 0);
      if (changed) {
        const heading = document.querySelector<HTMLElement>("h1");
        if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
      }
    }
  }, [pathname, hash]);
  return null;
}

function ExternalLogin() {
  useEffect(() => { window.location.replace("https://app.veycordsentinel.com/account"); }, []);
  return <PageFrame eyebrow="SIGN IN" title="Open your private workspace." lead="Continue to the separate Veycord Sentinel application."><a className="button button-primary" href="https://app.veycordsentinel.com/account">Continue to sign in</a></PageFrame>;
}

function App() {
  return <BrowserRouter><RoutePosition />{appConfig.publicDemo ? <Routes>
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
    <Route path="/docs/api" element={<PageFrame eyebrow="API REFERENCE" title="Inspect the API, one request at a time." lead="Exercise the local synthetic-data read routes and inspect the exact JSON response."><ApiExplorer /></PageFrame>} />
    <Route path="/demo" element={<Suspense fallback={<p role="status">Loading the synthetic demo…</p>}><Console /></Suspense>} />
    <Route path="/roadmap" element={<RoadmapPage />} />
    <Route path="/security" element={<SecurityPage />} />
    <Route path="/community" element={<CommunityPage />} />
    <Route path="/account" element={<ExternalLogin />} />
    <Route path="*" element={<NotFound />} />
  </Routes> : <Routes>
    <Route path="/" element={<Navigate to="/workspace" replace />} />
    <Route path="/login" element={<Navigate to="/account" replace />} />
    <Route path="/account" element={<Suspense fallback={<p role="status">Loading account access…</p>}><AccountPage/></Suspense>} />
    <Route path="/integrations" element={<ConnectionsPage />} />
    <Route path="/operator" element={<PageFrame compact title="Operator workspace" eyebrow="Private workspace" lead="Service-key access for the configured local operator."><PrivateWorkspace/></PageFrame>} />
    <Route path="/workspace" element={<WorkspacePage />} />
    <Route path="*" element={<Navigate to="/account" replace />} />
  </Routes>}</BrowserRouter>;
}

function NotFound() {
  return <PageFrame eyebrow="NOT FOUND" title="That page isn’t here." lead="Use the navigation to return to the product, integrations, or sign-in."><Link className="button button-primary" to="/">Back to Veycord Sentinel</Link></PageFrame>;
}
export default App;
