import { useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, BookOpen, BriefcaseBusiness, ChevronRight, Database, Globe2, LayoutDashboard, LockKeyhole, Menu, Settings2, X } from "lucide-react";
import { Link } from "react-router-dom";
import { PageFrame } from "../site/SitePages";
import Brand from "../../components/Brand";
import PrivateWorkspace from "../../PrivateWorkspace";
import UrlReview from "./UrlReview";
import "./workspace-app.css";

type Session = { name:string; role:"admin"|"analyst"|"viewer"|null; workspaceId:string|null; mfa:boolean };
type Access = { mode:"loading" } | { mode:"operator" } | { mode:"account"; session?:Session };
type WorkspaceView = "overview" | "url" | "sources" | "events" | "findings" | "cases" | "operations";

export default function WorkspacePage() {
  const [access,setAccess]=useState<Access>({mode:"loading"});
  const [view,setView]=useState<WorkspaceView>("overview");
  const [navigationOpen,setNavigationOpen]=useState(false);
  const sidebar=useRef<HTMLElement>(null);
  const menuButton=useRef<HTMLButtonElement>(null);
  const closeButton=useRef<HTMLButtonElement>(null);
  const drawerWasOpen=useRef(false);
  useEffect(()=>{
    if(navigationOpen) closeButton.current?.focus();
    else if(drawerWasOpen.current) menuButton.current?.focus();
    drawerWasOpen.current=navigationOpen;
  },[navigationOpen]);
  useEffect(()=>{
    const title:Record<WorkspaceView,string>={overview:"Overview",url:"Review a URL",sources:"Sources",events:"Events",findings:"Findings",cases:"Cases",operations:"Operations"};
    document.title=`${title[view]} | Veycord Sentinel`;
  },[view]);
  useEffect(()=>{
    if(!navigationOpen)return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    const handleDrawerKeys=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();setNavigationOpen(false);return;}
      if(event.key!=="Tab")return;
      const controls=sidebar.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)');
      const focusable=Array.from(controls??[]).filter((element)=>element.getClientRects().length>0);
      if(!focusable.length)return;
      const first=focusable[0];
      const last=focusable[focusable.length-1];
      const active=document.activeElement;
      if(event.shiftKey&&(active===first||!sidebar.current?.contains(active))){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&(active===last||!sidebar.current?.contains(active))){event.preventDefault();first.focus();}
    };
    document.addEventListener("keydown",handleDrawerKeys);
    return()=>{document.removeEventListener("keydown",handleDrawerKeys);document.body.style.overflow=previousOverflow;};
  },[navigationOpen]);
  useEffect(()=>{const controller=new AbortController();void fetch("/api/session/v1",{cache:"no-store",credentials:"same-origin",signal:controller.signal}).then(async response=>{
    const data=await response.json();
    if(controller.signal.aborted)return;
    if(data.error?.code==="AUTH_DISABLED"){setAccess({mode:"operator"});return;}
    const session=data.data as Session|null;
    if(!response.ok||!session?.mfa||!session.role){setAccess({mode:"account",session:session??undefined});return;}
    if(!session.workspaceId){setAccess({mode:"account",session});return;}
    setAccess({mode:"account",session});
  }).catch(()=>{if(!controller.signal.aborted)setAccess({mode:"account"});});return()=>controller.abort();},[]);

  if(access.mode==="loading")return <PageFrame compact eyebrow="Private workspace" title="Loading your workspace" lead="Checking secure account access."><p role="status">Checking access…</p></PageFrame>;
  if(access.mode==="account"&&(!access.session?.mfa||!access.session.role))return <PageFrame compact eyebrow="Private workspace" title="Sign in to your workspace" lead="Use the account provisioned by your installation administrator."><p><Link className="button button-primary" to="/account">Continue to account sign-in</Link></p></PageFrame>;
  if(access.mode==="account"&&!access.session?.workspaceId)return <PageFrame compact eyebrow="Private workspace" title="Workspace access is not available" lead="Your account needs an assigned workspace role before you can review security data."><p><Link to="/account">Open account settings</Link></p></PageFrame>;

  const session=access.mode==="account"?access.session:undefined;
  const pageTitles:Record<WorkspaceView,string>={overview:"Overview",url:"Review a URL",sources:"Sources",events:"Events",findings:"Findings",cases:"Cases",operations:"Operations"};
  const pageDescriptions:Record<WorkspaceView,string>={overview:"See what needs review, which sources sent events recently, and what your team is tracking.",url:"Check the parts of a web address Veycord can read without visiting the site.",sources:"See which connected apps or tools have sent activity recently.",events:"Search the activity records your connected sources sent to Veycord.",findings:"Review security signals, why they appeared, and what to check next. A signal is not proof of an attack.",cases:"Keep your notes, evidence, and next steps together while you investigate.",operations:"Check workspace storage, data limits, backups, and audit records."};
  const links:[WorkspaceView,typeof LayoutDashboard,string][]=[["overview",LayoutDashboard,"Overview"],["url",Globe2,"Review a URL"],["sources",Database,"Sources"],["events",Activity,"Events"],["findings",AlertTriangle,"Findings"],["cases",BriefcaseBusiness,"Cases"]];
  const canSeeOperations=session?.role==="admin"||access.mode==="operator";
  const closeNavigation=()=>setNavigationOpen(false);
  return <main className="workspace-app">
    <aside ref={sidebar} className={`workspace-app__sidebar${navigationOpen?" is-open":""}`} role={navigationOpen?"dialog":undefined} aria-modal={navigationOpen?true:undefined} aria-label="Workspace navigation">
      <div className="workspace-app__brand"><Brand placement="site"/><button ref={closeButton} type="button" className="workspace-app__close" aria-label="Close navigation" onClick={closeNavigation}><X size={19}/></button></div>
      <div className="workspace-app__workspace-label"><span>Private workspace</span><b>Security operations</b></div>
      <nav className="workspace-app__nav" aria-label="Main navigation">
        <span className="workspace-app__nav-label">Workspace</span>
        {links.map(([key,Icon,label])=><button key={key} type="button" aria-current={view===key?"page":undefined} onClick={()=>{setView(key);closeNavigation();}}><Icon size={18}/><span>{label}</span></button>)}
        {canSeeOperations&&<><span className="workspace-app__nav-label workspace-app__nav-label--manage">Manage</span><button type="button" aria-current={view==="operations"?"page":undefined} onClick={()=>{setView("operations");closeNavigation();}}><Settings2 size={18}/><span>Operations</span></button></>}
      </nav>
      <div className="workspace-app__sidebar-footer"><Link to="/docs"><BookOpen size={17}/>Documentation</Link><div><LockKeyhole size={14} aria-hidden="true"/>Private workspace</div></div>
    </aside>
    {navigationOpen&&<button className="workspace-app__scrim" type="button" aria-label="Close navigation" onClick={closeNavigation}/>}
    <div className="workspace-app__main" inert={navigationOpen}>
      <header className="workspace-app__topbar"><div className="workspace-app__mobile-brand"><button ref={menuButton} type="button" aria-label="Open navigation" aria-expanded={navigationOpen} onClick={()=>setNavigationOpen(true)}><Menu size={20}/></button><Brand placement="site"/></div><span className="workspace-app__crumb">Workspace <ChevronRight size={14}/><b>{pageTitles[view]}</b></span><div className="workspace-app__identity">{session&&<><span>{session.name}</span><b>{session.role}</b></>}<Link to="/account" aria-label="Account settings">Account</Link></div></header>
      <section className="workspace-app__page-heading"><div><span className="workspace-app__eyebrow">Security operations</span><h1>{pageTitles[view]}</h1><p>{pageDescriptions[view]}</p></div>{view!=="url"&&<button className="workspace-app__action" type="button" onClick={()=>setView("url")}><Globe2 size={16}/>Review a URL</button>}</section>
      <div className="workspace-app__content">
        {view==="url"?<UrlReview/>:session&&<PrivateWorkspace sessionAccess={{name:session.name,role:session.role!,workspaceId:session.workspaceId??undefined}} view={view} onNavigate={setView}/>}
        {view!=="url"&&access.mode==="operator"&&<PrivateWorkspace view={view} onNavigate={setView}/>}
      </div>
      <footer className="workspace-app__footer"><span>Veycord Sentinel · Private workspace</span><Link to="/security">Security and limitations</Link><span>Only selected server-side events are stored here.</span></footer>
    </div>
  </main>;
}
