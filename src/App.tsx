import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Landing, PageFrame, ProductPage, DocsPage, RoadmapPage, SecurityPage, CommunityPage } from "./features/site/SitePages";
import PrivateWorkspace from "./PrivateWorkspace";
import ApiExplorer from "./ApiExplorer";
import { appConfig } from "./config";
import { GetStartedPage, ConnectionsPage, HttpSetupPage } from "./features/site/OnboardingPages";
const AccountPage = lazy(() => import('./features/account/AccountPage'));
const Console = lazy(() => import('./features/demo/Console'));

function PrivateAccess() {
  const [mode,setMode] = useState<'loading'|'operator'|'account'>('loading');
  useEffect(()=>{const controller=new AbortController();void fetch('/api/session/v1',{cache:'no-store',credentials:'same-origin',signal:controller.signal}).then(async response=>{const data=await response.json();if(!controller.signal.aborted)setMode(data.error?.code==='AUTH_DISABLED'?'operator':'account')}).catch(()=>{if(!controller.signal.aborted)setMode('account')});return()=>controller.abort()},[]);
  return mode==='loading'?<PageFrame compact title="Investigation workspace" eyebrow="Private workspace" lead="Checking account access…"><p role="status">Loading workspace access…</p></PageFrame>:mode==='operator'?<PageFrame compact eyebrow="Private workspace" title="Investigation workspace" lead="Review stored events, investigate findings, and track cases in your private database."><p><Link to="/account">Account sign-in and setup</Link></p><PrivateWorkspace/></PageFrame>:<Suspense fallback={<p role="status">Loading account access…</p>}><AccountPage/></Suspense>;
}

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
    <Route path="/" element={<Navigate to="/account" replace />} />
    <Route path="/login" element={<Navigate to="/account" replace />} />
    <Route path="/account" element={<Suspense fallback={<p role="status">Loading account access…</p>}><AccountPage/></Suspense>} />
    <Route path="/integrations" element={<ConnectionsPage />} />
    <Route path="/operator" element={<PageFrame compact title="Operator workspace" eyebrow="Private workspace" lead="Service-key access for the configured local operator."><PrivateWorkspace/></PageFrame>} />
    <Route path="/workspace" element={<PrivateAccess />} />
    <Route path="*" element={<Navigate to="/account" replace />} />
  </Routes>}</BrowserRouter>;
}

function NotFound() {
  return <PageFrame eyebrow="NOT FOUND" title="That page isn’t here." lead="Use the navigation to return to the product, integrations, or sign-in."><Link className="button button-primary" to="/">Back to Veycord Sentinel</Link></PageFrame>;
}
export default App;
