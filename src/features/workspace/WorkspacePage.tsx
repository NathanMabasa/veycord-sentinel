import { useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, BookOpen, BriefcaseBusiness, Bug, FileText, ChevronRight, Database, Globe2, LayoutDashboard, LockKeyhole, Menu, Settings, Settings2, X } from "lucide-react";
import { Link } from "react-router-dom";
import { PageFrame } from "../site/SitePages";
import Brand from "../../components/Brand";
import PrivateWorkspace from "../../PrivateWorkspace";
import UrlReview from "./UrlReview";
import BugReportDialog from "./BugReportDialog";
import BugReports from "./BugReports";
import SettingsView from "./SettingsView";
import { searchScopeFor, setSearchScope } from "./preferences";
import "./workspace-app.css";

type Session = { name:string; email?:string; role:"admin"|"analyst"|"viewer"|null; workspaceId:string|null; mfa:boolean; installationOwner?:boolean };
type Access = { mode:"loading" } | { mode:"operator" } | { mode:"account"; session?:Session };
type WorkspaceView = "overview" | "url" | "sources" | "events" | "findings" | "cases" | "reporting" | "operations" | "reports" | "settings";

export default function WorkspacePage() {
  const [access,setAccess]=useState<Access>({mode:"loading"});
  const [view,setView]=useState<WorkspaceView>("overview");
  const [navigationOpen,setNavigationOpen]=useState(false);
  const [bugRequest,setBugRequest]=useState(0);
  const sidebar=useRef<HTMLElement>(null);
  const menuButton=useRef<HTMLButtonElement>(null);
  const closeButton=useRef<HTMLButtonElement>(null);
  const drawerWasOpen=useRef(false);
  const otherPage=view==="url"||view==="reports"||view==="settings";
  const lastWorkspaceView=useRef<Exclude<WorkspaceView,"url"|"reports"|"settings">>("overview");
  if(!otherPage)lastWorkspaceView.current=view;
  useEffect(()=>{
    if(navigationOpen) closeButton.current?.focus();
    else if(drawerWasOpen.current) menuButton.current?.focus();
    drawerWasOpen.current=navigationOpen;
  },[navigationOpen]);
  useEffect(()=>{
    const title:Record<WorkspaceView,string>={overview:"Overview",url:"Review a URL",sources:"Sources",events:"Events",findings:"Findings",cases:"Cases",reporting:"Reports",operations:"Operations",reports:"Bug reports",settings:"Settings"};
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
    if(data.error?.code==="AUTH_DISABLED"){setSearchScope("operator");setAccess({mode:"operator"});return;}
    const session=data.data as Session|null;
    if(!response.ok||!session?.mfa||!session.role){setSearchScope("");setAccess({mode:"account",session:session??undefined});return;}
    if(!session.workspaceId){setSearchScope("");setAccess({mode:"account",session});return;}
    setSearchScope(searchScopeFor(session.email??session.name,session.workspaceId));
    setAccess({mode:"account",session});
  }).catch(()=>{if(!controller.signal.aborted){setSearchScope("");setAccess({mode:"account"});}});return()=>controller.abort();},[]);

  if(access.mode==="loading")return <PageFrame compact eyebrow="Private workspace" title="Loading your workspace" lead="Checking secure account access."><p role="status">Checking access…</p></PageFrame>;
  if(access.mode==="account"&&(!access.session?.mfa||!access.session.role))return <PageFrame compact eyebrow="Private workspace" title="Sign in to your workspace" lead="Use the account provisioned by your installation administrator."><p><Link className="button button-primary" to="/account">Continue to account sign-in</Link></p></PageFrame>;
  if(access.mode==="account"&&!access.session?.workspaceId)return <PageFrame compact eyebrow="Private workspace" title="Workspace access is not available" lead="Your account needs an assigned workspace role before you can review security data."><p><Link to="/account">Open account settings</Link></p></PageFrame>;

  const session=access.mode==="account"?access.session:undefined;
  const pageTitles:Record<WorkspaceView,string>={overview:"Overview",url:"Review a URL",sources:"Sources",events:"Events",findings:"Findings",cases:"Cases",reporting:"Reports",operations:"Operations",reports:"Bug reports",settings:"Settings"};
  const pageDescriptions:Record<WorkspaceView,string>={overview:"Last 24 hours across your sources.",url:"Inspect a web address without visiting it.",sources:"Apps and tools sending events.",events:"Search stored events.",findings:"Detection results. A finding is a reason to check, not proof of an attack.",cases:"Notes and evidence for ongoing investigations.",reporting:"A summary of this workspace to print, save as PDF or export.",operations:"Storage, limits, backups and audit records.",reports:"Bug reports from people using this installation.",settings:"Your account and preferences for this browser."};
  const links:[WorkspaceView,typeof LayoutDashboard,string][]=[["overview",LayoutDashboard,"Overview"],["url",Globe2,"Review a URL"],["sources",Database,"Sources"],["events",Activity,"Events"],["findings",AlertTriangle,"Findings"],["cases",BriefcaseBusiness,"Cases"],["reporting",FileText,"Reports"]];
  const canSeeOperations=session?.role==="admin"||access.mode==="operator";
  const canSeeReports=session?.installationOwner===true;
  const closeNavigation=()=>setNavigationOpen(false);
  return <main className="workspace-app">
    <aside ref={sidebar} className={`workspace-app__sidebar${navigationOpen?" is-open":""}`} role={navigationOpen?"dialog":undefined} aria-modal={navigationOpen?true:undefined} aria-label="Workspace navigation">
      <div className="workspace-app__brand"><Brand placement="site"/><button ref={closeButton} type="button" className="workspace-app__close" aria-label="Close navigation" onClick={closeNavigation}><X size={19}/></button></div>
      <nav className="workspace-app__nav" aria-label="Main navigation">
        <span className="workspace-app__nav-label">Workspace</span>
        {links.map(([key,Icon,label])=><button key={key} type="button" aria-current={view===key?"page":undefined} onClick={()=>{setView(key);closeNavigation();}}><Icon size={18}/><span>{label}</span></button>)}
        {(canSeeOperations||canSeeReports)&&<span className="workspace-app__nav-label workspace-app__nav-label--manage">Manage</span>}
        {canSeeOperations&&<button type="button" aria-current={view==="operations"?"page":undefined} onClick={()=>{setView("operations");closeNavigation();}}><Settings2 size={18}/><span>Operations</span></button>}
        {canSeeReports&&<button type="button" aria-current={view==="reports"?"page":undefined} onClick={()=>{setView("reports");closeNavigation();}}><Bug size={18}/><span>Bug reports</span></button>}
      </nav>
      <div className="workspace-app__sidebar-footer"><button type="button" className="workspace-app__settings" aria-current={view==="settings"?"page":undefined} onClick={()=>{setView("settings");closeNavigation();}}><Settings size={17}/>Settings</button><Link to="/docs"><BookOpen size={17}/>Documentation</Link><div><LockKeyhole size={14} aria-hidden="true"/>Private workspace</div></div>
    </aside>
    {navigationOpen&&<button className="workspace-app__scrim" type="button" aria-label="Close navigation" onClick={closeNavigation}/>}
    <div className="workspace-app__main" inert={navigationOpen}>
      <header className="workspace-app__topbar"><div className="workspace-app__mobile-brand"><button ref={menuButton} type="button" aria-label="Open navigation" aria-expanded={navigationOpen} onClick={()=>setNavigationOpen(true)}><Menu size={20}/></button><Brand placement="site"/></div><span className="workspace-app__crumb">Workspace <ChevronRight size={14}/><b>{pageTitles[view]}</b></span><div className="workspace-app__identity">{session&&<BugReportDialog page={view==="reports"||view==="settings"||view==="reporting"?"other":view} workspaceId={session.workspaceId} openRequest={bugRequest}/>}{session&&<><span>{session.name}</span><b>{session.role}</b></>}<Link to="/account" aria-label="Account settings">Account</Link></div></header>
      <section className="workspace-app__page-heading"><div><h1>{pageTitles[view]}</h1><p>{pageDescriptions[view]}</p></div>{view!=="url"&&view!=="reports"&&view!=="settings"&&view!=="reporting"&&<button className="workspace-app__action" type="button" onClick={()=>setView("url")}><Globe2 size={16}/>Review a URL</button>}</section>
      <div className="workspace-app__content">
        {view==="url"?<UrlReview/>:view==="settings"?<SettingsView role={session?.role??null} onReportBug={session?()=>setBugRequest(value=>value+1):undefined}/>:view==="reports"?(canSeeReports&&<BugReports/>):null}
        {/* Kept mounted while another page is open, so the operator key, live refresh and loaded data survive a visit to Settings. */}
        <div hidden={otherPage}>
          {session&&<PrivateWorkspace sessionAccess={{name:session.name,role:session.role!,workspaceId:session.workspaceId??undefined}} view={lastWorkspaceView.current} onNavigate={setView}/>}
          {access.mode==="operator"&&<PrivateWorkspace view={lastWorkspaceView.current} onNavigate={setView}/>}
        </div>
      </div>
      <footer className="workspace-app__footer"><span>Veycord Sentinel · Private workspace</span><Link to="/security">Security and limitations</Link><span>Only selected server-side events are stored here.</span></footer>
    </div>
  </main>;
}
