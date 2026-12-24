import { useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, BookOpen, BriefcaseBusiness, Bug, Compass, Database, FileText, Globe2, HeartPulse, Laptop, LayoutDashboard, MapPinned, Menu, Settings, Settings2, ShieldCheck, Sparkles, X, type LucideIcon } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { appConfig } from "../../config";
import { PageFrame } from "../site/SitePages";
import Brand from "../../components/Brand";
import PrivateWorkspace from "../../PrivateWorkspace";
import UrlReview from "./UrlReview";
import { loadSession } from "../account/session";
import BugReportDialog from "./BugReportDialog";
import BugReports from "./BugReports";
import DevicesView from "./DevicesView";
import { needsAttention, useDevices } from "./devices";
import UptimeView from "./UptimeView";
import AlertBell from "./AlertBell";
import { useFindingAlerts } from "./finding-alerts";
import { useLive, usePaced, workKey } from "./live";
import { useUptime } from "./uptime";
import GetStarted from "./GetStarted";
import { scope, send } from "./devices";
import AiView from "./AiView";
import AiExplainView from "./AiExplainView";
import AiFirewallView from "./AiFirewallView";
import { useAiStatus, type Subject } from "./ai";
import "./ai.css";
import SettingsView from "./SettingsView";
import { searchScopeFor, setSearchScope } from "./preferences";
import "./workspace-app.css";
import "./calm.css";

type Session = { name:string; email?:string; role:"admin"|"analyst"|"viewer"|null; workspaceId:string|null; workspaces:{workspaceId:string;workspaceName:string}[]; mfa:boolean; installationOwner?:boolean };
type Access = { mode:"loading" } | { mode:"setup" } | { mode:"unavailable" } | { mode:"account"; session?:Session };
type WorkspaceView = "start" | "overview" | "coverage" | "url" | "devices" | "uptime" | "sources" | "events" | "findings" | "cases" | "reporting" | "ai" | "explain" | "firewall" | "operations" | "reports" | "settings";

/** Pages of their own. The rest share the data that PrivateWorkspace keeps loaded. */
const SEPARATE = ["start", "url", "devices", "uptime", "reports", "settings", "ai", "explain", "firewall"] as const;
type SeparateView = typeof SEPARATE[number];
const isSeparate = (view: WorkspaceView): view is SeparateView => (SEPARATE as readonly string[]).includes(view);
/** Where alert emails point. */
const FINDINGS_LINK = "#findings";
/** These write their own heading. */
const OWN_HEADING: WorkspaceView[] = ["start", "ai", "explain", "firewall", "devices", "uptime"];
const TITLES: Record<WorkspaceView, string> = { start: "Get started", overview: "Dashboard", coverage: "Attack map", url: "Review a URL", devices: "Devices", uptime: "Uptime", sources: "Sources", events: "Events", findings: "Findings", cases: "Cases", reporting: "Reports", ai: "Veycord AI", explain: "Explanation", firewall: "AI Firewall", operations: "Operations", reports: "Bug reports", settings: "Settings" };
const DESCRIPTIONS: Partial<Record<WorkspaceView, string>> = {
  coverage: "Where attempts come from, and which attack techniques your rules watch for.",
  url: "Check a web address for warning signs without visiting it.",
  sources: "The apps and tools that send events to Veycord.",
  events: "Everything your apps have sent. Search it, then choose a row for the details.",
  findings: "Things your rules noticed. A finding is a reason to look, not proof of an attack.",
  cases: "Your notes on the findings you are looking into.",
  reporting: "A summary to print, save as a PDF or export.",
  operations: "Storage, limits and the record of who did what.",
  reports: "Problems reported by the people who use this installation.",
  settings: "Your account, this workspace and this browser.",
};

export default function WorkspacePage() {
  const [access,setAccess]=useState<Access>({mode:"loading"});
  const [view,setView]=useState<WorkspaceView>(()=>window.location.hash===FINDINGS_LINK?"findings":"overview");
  const [navigationOpen,setNavigationOpen]=useState(false);
  const [newWorkspace,setNewWorkspace]=useState(false);
  const [bugRequest,setBugRequest]=useState(0);
  const [refreshRequest,setRefreshRequest]=useState(0);
  useEffect(()=>{if(window.location.hash===FINDINGS_LINK)window.history.replaceState(window.history.state,"",window.location.pathname);},[]);
  const previousView=useRef(view);
  // An app may have been connected on Get started, whichever way someone leaves it.
  useEffect(()=>{if(previousView.current==="start"&&view!=="start")setRefreshRequest(value=>value+1);previousView.current=view;},[view]);
  const sidebar=useRef<HTMLElement>(null);
  const menuButton=useRef<HTMLButtonElement>(null);
  const closeButton=useRef<HTMLButtonElement>(null);
  const drawerWasOpen=useRef(false);
  const otherPage=isSeparate(view);
  const lastWorkspaceView=useRef<Exclude<WorkspaceView,SeparateView>>("overview");
  if(!isSeparate(view))lastWorkspaceView.current=view;
  useEffect(()=>{
    if(navigationOpen) closeButton.current?.focus();
    else if(drawerWasOpen.current) menuButton.current?.focus();
    drawerWasOpen.current=navigationOpen;
  },[navigationOpen]);
  useEffect(()=>{
    document.title=`${TITLES[view]} | Veycord Sentinel`;
    window.scrollTo({top:0,behavior:"instant"});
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
  useEffect(()=>{const controller=new AbortController();void loadSession<Session>(controller.signal).then(async({response,result:data})=>{
    if(controller.signal.aborted)return;
    if(data.error?.code==="AUTH_DISABLED"){setSearchScope("");setAccess({mode:"setup"});return;}
    const session=data.data;
    if(response.status>=500){setSearchScope("");setAccess({mode:"unavailable"});return;}
    if(!response.ok||!session?.mfa||!session.role){setSearchScope("");setAccess({mode:"account",session:session??undefined});return;}
    if(!session.workspaceId){setSearchScope("");setAccess({mode:"account",session});return;}
    setSearchScope(searchScopeFor(session.email??session.name,session.workspaceId));
    // An administrator of an empty workspace starts with connecting something. If this check fails, Overview opens as usual.
    if(session.role==="admin"){
      const summary=await send<{eventCount:number}>("/api/workspace/v1/summary",{headers:scope(session.workspaceId),signal:controller.signal},"");
      if(controller.signal.aborted)return;
      if(summary.ok&&summary.data.eventCount===0){setNewWorkspace(true);setView("start");}
    }
    setAccess({mode:"account",session});
  }).catch(()=>{if(!controller.signal.aborted){setSearchScope("");setAccess({mode:"unavailable"});}});return()=>controller.abort();},[]);

  const memberOf=access.mode==="account"&&access.session?.mfa&&access.session.role?access.session.workspaceId:null;
  const {list:deviceList,refresh:refreshDevices}=useDevices(memberOf,view==="devices");
  const uptime=useUptime(memberOf,view==="uptime");
  const live=useLive(memberOf);
  const findingAlerts=useFindingAlerts(memberOf,usePaced(workKey(live.state?.version),10_000));
  const ai=useAiStatus(memberOf,view==="ai"||view==="firewall"?view:"");
  const [subject,setSubject]=useState<Subject|null>(null);
  const explain=(next:Subject)=>{setSubject(next);setView("explain");};

  if(access.mode==="loading")return <PageFrame compact eyebrow="Private workspace" title="Loading your workspace" lead="Checking secure account access."><p role="status">Checking access…</p></PageFrame>;
  if(access.mode==="setup")return <PageFrame compact eyebrow="Private workspace" title="Turn on accounts to open this workspace" lead="This installation has no accounts yet. The person who installed Veycord can create the first one from the server."><p><a className="button button-primary" href="https://github.com/NathanMabasa/veycord-sentinel/blob/main/docs/IDENTITY.md" target="_blank" rel="noreferrer">Read the account setup guide</a></p></PageFrame>;
  if(access.mode==="unavailable")return <PageFrame compact eyebrow="Private workspace" title="Your workspace could not be reached" lead="Nothing has been lost. Check your connection, then try again."><p><button className="button button-primary" type="button" onClick={()=>window.location.reload()}>Try again</button></p></PageFrame>;
  if(!access.session?.mfa||!access.session.role)return <Navigate to="/account" replace/>;
  if(!access.session.workspaceId)return <PageFrame compact eyebrow="Private workspace" title="Workspace access is not available" lead="Your account needs an assigned workspace role before you can review security data."><p><Link to="/account">Open account settings</Link></p></PageFrame>;

  const session=access.session;
  const attention=session.role==="admin"?deviceList.devices.filter(needsAttention).length:0;
  const sitesDown=uptime.data?.enabled?uptime.data.monitors.filter(monitor=>monitor.state==="down").length:0;
  const owner=session.installationOwner===true;
  const groups:[string,[WorkspaceView,LucideIcon,string][]][]=[
    ["Overview",[...(newWorkspace||view==="start"?[["start",Compass,"Get started"] as [WorkspaceView,LucideIcon,string]]:[]),["overview",LayoutDashboard,"Dashboard"],["coverage",MapPinned,"Attack map"]]],
    ["Monitor",[["events",Activity,"Events"],["devices",Laptop,"Devices"],["uptime",HeartPulse,"Uptime"],["sources",Database,"Sources"]]],
    ["Investigate",[["findings",AlertTriangle,"Findings"],["cases",BriefcaseBusiness,"Cases"],["url",Globe2,"Review a URL"],["reporting",FileText,"Reports"]]],
    ["AI",[["ai",Sparkles,"Veycord AI"],["firewall",ShieldCheck,"AI Firewall"]]],
    ["Manage",[...(session.role==="admin"?[["operations",Settings2,"Operations"] as [WorkspaceView,LucideIcon,string]]:[]),...(owner?[["reports",Bug,"Bug reports"] as [WorkspaceView,LucideIcon,string]]:[])]],
  ];
  const counts:Partial<Record<WorkspaceView,[number,string]>>={devices:[attention,attention===1?"needs attention":"need attention"],uptime:[sitesDown,"down"]};
  const openLink=view==="explain"?(subject?.kind==="case"?"cases":"findings"):view;
  const closeNavigation=()=>setNavigationOpen(false);
  return <main className="workspace-app">
    <aside ref={sidebar} className={`workspace-app__sidebar${navigationOpen?" is-open":""}`} role={navigationOpen?"dialog":undefined} aria-modal={navigationOpen?true:undefined} aria-label="Workspace navigation">
      <div className="workspace-app__brand"><Brand placement="site"/><button ref={closeButton} type="button" className="workspace-app__close" aria-label="Close navigation" onClick={closeNavigation}><X size={19}/></button></div>
      <nav className="workspace-app__nav" aria-label="Main navigation">
        {groups.filter(([,links])=>links.length>0).map(([heading,links])=><div className="workspace-app__nav-group" role="group" aria-label={heading} key={heading}><span className="workspace-app__nav-label" aria-hidden="true">{heading}</span>
          {links.map(([key,Icon,label])=>{const [count,meaning]=counts[key]??[0,""];return <button key={key} type="button" aria-current={openLink===key?"page":undefined} onClick={()=>{setView(key);closeNavigation();}}><Icon size={17} aria-hidden="true"/><span>{label}</span>{count>0&&<b className="workspace-app__nav-count">{count}<span className="sr-only"> {meaning}</span></b>}</button>;})}</div>)}
      </nav>
      <div className="workspace-app__sidebar-footer"><button type="button" className="workspace-app__settings" aria-current={view==="settings"?"page":undefined} onClick={()=>{setView("settings");closeNavigation();}}><Settings size={17} aria-hidden="true"/>Settings</button><a href={`${appConfig.websiteUrl}/docs`}><BookOpen size={17} aria-hidden="true"/>Documentation</a></div>
    </aside>
    {navigationOpen&&<button className="workspace-app__scrim" type="button" aria-label="Close navigation" onClick={closeNavigation}/>}
    <div className="workspace-app__main" inert={navigationOpen}>
      <header className="workspace-app__topbar"><div className="workspace-app__mobile-brand"><button ref={menuButton} type="button" aria-label="Open navigation" aria-expanded={navigationOpen} onClick={()=>setNavigationOpen(true)}><Menu size={20}/></button><Brand placement="site"/></div><span className="workspace-app__crumb">{session.workspaces.find(item=>item.workspaceId===session.workspaceId)?.workspaceName??"Workspace"}</span><div className="workspace-app__identity"><AlertBell uptime={uptime} findings={findingAlerts} workspaceId={session.workspaceId} onFindings={()=>setView("findings")} onUptime={()=>setView("uptime")}/>{session&&<BugReportDialog page={view==="start"||view==="ai"||view==="explain"||view==="firewall"||view==="reports"||view==="settings"||view==="reporting"||view==="devices"||view==="uptime"||view==="coverage"?"other":view} workspaceId={session.workspaceId} openRequest={bugRequest}/>}{session&&<><span>{session.name}</span><b>{session.role}</b></>}<Link to="/account" aria-label="Account settings">Account</Link></div></header>
      {view==="overview"?<h1 className="sr-only">{TITLES.overview}</h1>:!OWN_HEADING.includes(view)&&<section className="workspace-app__page-heading"><div>
        <h1>{TITLES[view]}</h1><p>{DESCRIPTIONS[view]}</p></div></section>}
      <div className="workspace-app__content">
        {view==="start"?<GetStarted workspaceId={session.workspaceId!} onOpen={setView}/>:view==="ai"?<AiView workspaceId={session.workspaceId!} admin={session.role==="admin"} {...ai} onOpen={setView}/>:view==="firewall"?<AiFirewallView workspaceId={session.workspaceId!} admin={session.role==="admin"} {...ai}/>:view==="explain"&&subject?<AiExplainView key={subject.id} workspaceId={session.workspaceId!} subject={subject} onBack={()=>setView(subject.kind==="case"?"cases":"findings")} onTurnOn={()=>setView("ai")} onAnswered={()=>void ai.refresh()}/>:view==="url"?<UrlReview/>:view==="devices"?<DevicesView list={deviceList} refresh={refreshDevices} role={session.role!} workspaceId={session.workspaceId!}/>:view==="uptime"?<UptimeView uptime={uptime} role={session.role!} workspaceId={session.workspaceId!}/>:view==="settings"?<SettingsView workspaceId={session.workspaceId!} role={session?.role??null} onReportBug={session?()=>setBugRequest(value=>value+1):undefined}/>:view==="reports"?(owner&&<BugReports/>):null}
        {/* Kept mounted while another page is open, so live refresh and loaded data survive a visit to Settings. */}
        <div hidden={otherPage}>
          <PrivateWorkspace sessionAccess={{name:session.name,role:session.role!,workspaceId:session.workspaceId??undefined}} view={lastWorkspaceView.current} active={!otherPage} onNavigate={setView} uptime={uptime} devices={deviceList} live={live} refreshRequest={refreshRequest} onExplain={ai.status?.connected&&ai.status.enabled?explain:undefined}/>
        </div>
      </div>
      <footer className="workspace-app__footer"><span>Only the events you choose to send are stored here.</span><a href={`${appConfig.websiteUrl}/security`}>Security and limitations</a></footer>
    </div>
  </main>;
}
