import { forgetSession, lastSession, loadSession } from './session'
import SmoothLink from '../../components/SmoothLink'
import { plainDate } from './plain-date'
import { pendingSignup, rememberSignup } from './pending-signup'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Copy, LogOut } from 'lucide-react'
import Brand from '../../components/Brand'
import { QRCodeSVG } from 'qrcode.react'
import { AuthFrame, AuthHeading, AuthSteps, PasswordField, type AuthStep } from './AuthFrame'
import TeamPanel, { ROLES } from './TeamPanel'
import { SettingsRow, SettingsSection } from './SettingsRow'
import { OtherBrowsersRow, PasswordRow } from './SignInRows'
import DeleteAccount from './DeleteAccount'
import JoinWorkspace from './JoinWorkspace'
import LeaveWorkspace from './LeaveWorkspace'
import AuthenticatorPanel from './AuthenticatorPanel'
import { accountRequest, type Invitation } from './request'
import { clearRecentSearches } from '../workspace/preferences'
import { appConfig } from '../../config'
import './account.css'

type Session = { name:string; email:string; enrolled:boolean; mfa:boolean; role:'admin'|'analyst'|'viewer'|null; workspaceId:string|null; workspaces:{workspaceId:string;workspaceName:string;role:'admin'|'analyst'|'viewer'}[] }
declare global { interface Window { turnstile?: { render:(container:HTMLElement,options:{sitekey:string;action:string;appearance?:'interaction-only';theme?:'dark';callback:(token:string)=>void;'expired-callback':()=>void;'error-callback':()=>void})=>string; remove:(id:string)=>void } } }
function TurnstileChallenge({siteKey,onToken,action='signup'}:{siteKey:string;onToken:(token:string)=>void;action?:string}){
  const container=useRef<HTMLDivElement>(null);const callback=useRef(onToken);callback.current=onToken;const [failed,setFailed]=useState(false)
  useEffect(()=>{let widget:string|undefined;let disposed=false;let script=document.querySelector<HTMLScriptElement>('script[data-veycord-turnstile]')
    const render=()=>{if(disposed||widget||!container.current||!window.turnstile)return;widget=window.turnstile.render(container.current,{sitekey:siteKey,action,appearance:'interaction-only',theme:'dark',callback:token=>{setFailed(false);callback.current(token)},'expired-callback':()=>callback.current(''),'error-callback':()=>{setFailed(true);callback.current('')}})}
    const blocked=()=>{if(!disposed)setFailed(true)}
    if(window.turnstile)render();else if(!script){script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.defer=true;script.dataset.veycordTurnstile='true';script.addEventListener('load',render,{once:true});script.addEventListener('error',event=>(event.currentTarget as HTMLScriptElement).remove(),{once:true});document.head.append(script)}else script.addEventListener('load',render,{once:true})
    script?.addEventListener('error',blocked,{once:true})
    return()=>{disposed=true;script?.removeEventListener('load',render);script?.removeEventListener('error',blocked);if(widget)window.turnstile?.remove(widget)}
  },[siteKey,action])
  return <><div className="account-turnstile" ref={container}/>{failed&&<p className="account-field-help" role="alert">The security check could not load. Allow challenges.cloudflare.com in your ad blocker or network, then reload this page.</p>}</>
}
const PRIVACY_TIPS=['Never send passwords, cookies or page content. Leave out names, email addresses and IP addresses unless you need them.','Give each person only the access they need, and end keys you no longer use.','Decide how long to keep events. Deleting here does not remove copies in backups or exports.','Write down who acts, and who tells affected people, if data leaks.','Know where your data is stored and who runs those services.']
function PrivacyTips(){return <SettingsRow title="Privacy checklist" help="What to think about before you send data." action="Read"><ul className="account-tips">{PRIVACY_TIPS.map(tip=><li key={tip}>{tip}</li>)}</ul><p>This is not legal advice. Official texts: <a href="https://inforegulator.org.za/popia/" target="_blank" rel="noreferrer">POPIA</a> and <a href="https://eur-lex.europa.eu/eli/reg/2016/679/oj" target="_blank" rel="noreferrer">GDPR</a>.</p></SettingsRow>}
function InviteColleague({workspaceId,onInvited}:{workspaceId:string;onInvited:()=>void}){
  const [email,setEmail]=useState('');const [role,setRole]=useState<'admin'|'analyst'|'viewer'>('analyst');const [link,setLink]=useState('');const [message,setMessage]=useState('');const [pending,setPending]=useState(false)
  async function submit(event:FormEvent){event.preventDefault();setPending(true);setMessage('');setLink('');try{
    const response=await fetch('/api/workspace/v1/invitations',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json','x-veycord-workspace-id':workspaceId},credentials:'same-origin',cache:'no-store',body:JSON.stringify({email,role}),signal:AbortSignal.timeout(15000)})
    const result=await response.json();if(!response.ok)throw new Error(result.error?.message??'Could not create the invitation.')
    setLink(result.data.signupUrl);onInvited();setMessage(`Invitation for ${result.data.workspaceName} ends on ${plainDate(result.data.expiresAt)}. Send it only to ${email}.`)
  }catch(error){setMessage(error instanceof Error?error.message:'Could not create the invitation.')}finally{setPending(false)}}
  return <SettingsRow id="invite" title="Invite a colleague" help="You get a private link to send them. It works once, for seven days." action="Invite"><form onSubmit={submit}><label htmlFor="invite-email">Colleague’s email</label><input id="invite-email" type="email" maxLength={254} autoComplete="off" required value={email} onChange={event=>setEmail(event.target.value)}/><label htmlFor="invite-role">Workspace access</label><select id="invite-role" value={role} onChange={event=>setRole(event.target.value as typeof role)}><option value="viewer">Viewer (can read activity)</option><option value="analyst">Analyst (can work on cases)</option><option value="admin">Administrator (can manage access)</option></select><button className="button button-primary" disabled={pending}>{pending?'Creating invitation…':'Create invitation'}</button></form>{message&&<p role="status">{message}</p>}{link&&<><label htmlFor="invite-link">One-time invitation link</label><input id="invite-link" className="account-secret" readOnly value={link} onFocus={event=>event.currentTarget.select()}/><button type="button" className="account-link" onClick={()=>{void navigator.clipboard.writeText(link).then(()=>setMessage('Invitation link copied. Send it only to the invited colleague.')).catch(()=>setMessage('Clipboard unavailable. Select and copy the invitation link.'))}}><Copy size={16}/>Copy invitation link</button></>}</SettingsRow>
}
export default function AccountPage(){
  const navigate=useNavigate()
  const location=useLocation()
  const {state}=location
  // The workspace page someone asked for before signing in, such as a link in an alert email.
  const asked=typeof state?.page==='string'&&/^#[a-z]+$/.test(state.page)?state.page:''
  const [account,setSession]=useState<Session|null>(()=>lastSession<Session>())
  // Coming from the workspace, the session is already known, so the page opens with it while it is checked again.
  const [loading,setLoading]=useState(()=>lastSession()===null)
  const [disabled,setDisabled]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [pending,setPending]=useState(false)
  const [switching,setSwitching]=useState(false)
  const [stage,setStage]=useState<'password'|'challenge'>('password')
  const [email,setEmail]=useState('')
  const [name,setName]=useState('')
  const [inviteToken,setInviteToken]=useState('')
  const [inviteLink,setInviteLink]=useState('')
  // Kept while someone who already has an account signs in, so the invitation is still there afterwards.
  const [joinToken,setJoinToken]=useState('')
  const openInvitation=inviteToken||joinToken
  const [teamRefresh,setTeamRefresh]=useState(0)
  const [accountMode,setAccountMode]=useState<'login'|'signup'>('login')
  const [authConfig,setAuthConfig]=useState<{signupEnabled:boolean;openSignup?:boolean;passwordResetEnabled?:boolean;termsVersion?:string;turnstileSiteKey:string|null}|null>(null)
  const [workspaceName,setWorkspaceName]=useState('')
  const [acceptedTerms,setAcceptedTerms]=useState(false)
  const [captchaToken,setCaptchaToken]=useState('')
  const [captchaKey,setCaptchaKey]=useState(0)
  const [verificationPending,setVerificationPending]=useState<false|'sent'|'resend'|'code'>(false)
  // Kept only in this page's memory, so confirming the code can sign the person in without asking again.
  const signupPassword=useRef('')
  const [codeSent,setCodeSent]=useState(false)
  const [confirmationToken,setConfirmationToken]=useState('')
  const [invitation,setInvitation]=useState<Invitation|null>(null);const [choosePassword,setChoosePassword]=useState(false)
  const [resetToken,setResetToken]=useState('')
  const [resetMode,setResetMode]=useState(false)
  // A reset link wins over a signed-in session, so opening one never looks like nothing happened.
  const session=resetToken?null:account
  const [password,setPassword]=useState('')
  const [code,setCode]=useState('')
  const [recovery,setRecovery]=useState(false)
  const [recovered,setRecovered]=useState(false)
  // New recovery codes end the old ones, so the other row starts again instead of still showing a list that no longer works.
  const [codesIssued,setCodesIssued]=useState({phone:0,codes:0})
  const [setup,setSetup]=useState<{uri:string;codes:string[]}|null>(null)
  const [saved,setSaved]=useState(false)
  /** One thing at a time: scan, then the recovery codes, then the code. */
  const [setupPart,setSetupPart]=useState<'scan'|'codes'|'check'>('scan')
  const reload=useCallback(async(signal?:AbortSignal,workspaceId?:string):Promise<Session|null|undefined>=>{
    const {response,result,stale}=await loadSession<Session>(signal??AbortSignal.timeout(15000),workspaceId)
    if(stale)return
    if(!response.ok){if(result.error?.code==='AUTH_DISABLED'){setDisabled(true);return}throw new Error(result.error?.message??'Account access is unavailable.')}
    const data=result.data??null
    setDisabled(false);setSession(data);return data
  },[])
  useEffect(()=>{const controller=new AbortController();void reload(controller.signal).catch(caught=>{if(!controller.signal.aborted)setError(caught instanceof Error?caught.message:'Account access is unavailable.')}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});return()=>controller.abort()},[reload])
  useEffect(()=>{const controller=new AbortController();void fetch('/api/auth/config',{credentials:'same-origin',cache:'no-store',signal:controller.signal}).then(response=>response.json()).then(result=>setAuthConfig(result.data??{signupEnabled:false,turnstileSiteKey:null})).catch(()=>setAuthConfig({signupEnabled:false,turnstileSiteKey:null}));return()=>controller.abort()},[])
  useEffect(()=>{const params=new URLSearchParams(window.location.hash.slice(1));const invite=params.get('invite')??'';const confirm=params.get('confirm-email')??'';const reset=params.get('reset-password')??'';if(invite)setInviteToken(invite);if(confirm)setConfirmationToken(confirm);if(reset){setResetToken(reset);setResetMode(true)}if(invite||confirm||reset)window.history.replaceState(null,'',window.location.pathname+window.location.search);const requestedMode=new URLSearchParams(window.location.search).get('mode');const verified=new URLSearchParams(window.location.search).get('verified')==='1';if(verified)rememberSignup(null);const waiting=pendingSignup();if(!confirm&&!reset&&!invite){if(waiting){setEmail(waiting);setCodeSent(true)}if(waiting||requestedMode==='code'){setAccountMode('signup');setVerificationPending('code')}else if(requestedMode==='signup')setAccountMode('signup')}if(verified){setNotice('Email confirmed. Sign in with your email and password to continue.');setAccountMode('login')}},[])
  // An invitation opened in a tab that already shows this page changes only the address, so the page does not load again.
  // Cleared through the router, which would otherwise not notice the same link being opened a second time.
  useEffect(()=>{const invite=new URLSearchParams(location.hash.slice(1)).get('invite');if(invite){setInviteToken(invite);navigate({pathname:location.pathname,search:location.search},{replace:true,state:location.state})}},[location,navigate])
  // Same page step, so the frame does not move focus by itself.
  useEffect(()=>{if(choosePassword)document.querySelector<HTMLElement>('.auth-heading')?.focus()},[choosePassword])
  async function perform(action:()=>Promise<void>,keepPassword=false){let refused=false;setPending(true);setError('');setNotice('');try{await action()}catch(caught){refused=true;setError(caught instanceof Error?caught.message:'Could not reach your private installation. Try again.')}finally{setPending(false);if(!refused||!keepPassword)setPassword('');setCode('');setCaptchaToken('');setCaptchaKey(value=>value+1)}}
  function signIn(event:FormEvent){event.preventDefault();void perform(async()=>{const result=await accountRequest('/sign-in/email',{email,password});if(result.twoFactorRedirect)setStage('challenge');else {const next=await reload();if(next?.mfa&&next.role&&!openInvitation)navigate(`/workspace${asked}`);else if(next&&!next.enrolled)await startAuthenticator(password)}})}
  function acceptInviteLink(event:FormEvent){event.preventDefault();setError('');const value=inviteLink.trim();let token=value
    if(value.includes('#')){const fragment=value.slice(value.indexOf('#')+1);token=new URLSearchParams(fragment).get('invite')??''}
    else if(value.startsWith('invite='))token=new URLSearchParams(value).get('invite')??''
    if(!/^[A-Za-z0-9_-]{43}$/.test(token)){setError('That invitation link does not look valid. Ask your administrator for a new private link.');return}
    setInviteToken(token);setInviteLink('');setAccountMode('signup');setError('');setNotice('Invitation accepted. Enter the invited email address shown by your administrator.')
  }
  function signUp(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest('/sign-up/email',{name,email,inviteToken,turnstileToken:captchaToken});rememberSignup(null);setInviteToken('');setAccountMode('signup');setVerificationPending('sent');setCaptchaToken('');setCaptchaKey(value=>value+1)})}
  function openSignUp(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest('/sign-up/email',{name,email,password,workspaceName:workspaceName.trim()||`${name.trim()}'s workspace`,acceptedTerms:acceptedTerms?authConfig?.termsVersion:undefined,turnstileToken:captchaToken});signupPassword.current=password;rememberSignup(email);setCodeSent(true);setVerificationPending('code')},true)}
  function confirmCode(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest('/confirm-email',{email,code});const chosen=signupPassword.current;let next:Session|null|undefined;try{if(chosen){await accountRequest('/sign-in/email',{email,password:chosen});next=await reload()}}finally{show('login');if(!next)setNotice('Email confirmed. Sign in with your email and password to continue.')}if(next&&!next.enrolled)await startAuthenticator(chosen)})}
  function resendConfirmation(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest('/send-verification-email',{email,callbackURL:`${window.location.origin}/account?verified=1`,turnstileToken:captchaToken});setNotice(verificationPending==='code'?'If this address is waiting to be confirmed, a new code is on its way. We send one every 5 minutes at most. If you were invited, we send a link instead.':'If this address has an unconfirmed account, a fresh confirmation email has been sent.');setCaptchaToken('');setCaptchaKey(value=>value+1)})}
  function confirmEmail(event:FormEvent){event.preventDefault();void perform(async()=>{try{await accountRequest('/confirm-email',{token:confirmationToken,...(choosePassword?{newPassword:password}:{})})}catch(caught){if((caught as {code?:string}).code!=='PASSWORD_REQUIRED')throw caught;setInvitation((caught as {invitation?:Invitation}).invitation??null);setChoosePassword(true);return}rememberSignup(null);setConfirmationToken('');setChoosePassword(false);setNotice('Email confirmed. Sign in with your email and password to continue.');setAccountMode('login');window.history.replaceState(null,'',window.location.pathname)})}
  function declineInvitation(){void perform(async()=>{await accountRequest('/confirm-email',{token:confirmationToken,decline:true});show('signup');setNotice(authConfig?.openSignup?'Invitation declined. You can create your own workspace here. If no email arrives, wait five minutes and ask for it again.':'Invitation declined. Nothing was created.')})}
  function requestPasswordReset(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest('/request-password-reset',{email,turnstileToken:captchaToken});setNotice('If an eligible account matches that address, a reset link has been sent. Check your inbox.');setResetMode(false);setCaptchaToken('');setCaptchaKey(value=>value+1)})}
  function completePasswordReset(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest('/reset-password',{token:resetToken,newPassword:password});rememberSignup(null);forgetSession();clearRecentSearches();setResetToken('');setResetMode(false);setSession(null);setStage('password');setNotice('Your password has been changed. Sign in with your new password.');setAccountMode('login');window.history.replaceState(null,'',window.location.pathname+window.location.search)})}
  async function startAuthenticator(confirmed:string){const result=await accountRequest('/two-factor/enable',{password:confirmed,method:'totp'});if(!result.totpURI||!result.backupCodes)throw new Error('Authenticator setup could not be completed. Try again.');setRecovery(false);setCopied({what:'',message:''});setSetup({uri:result.totpURI,codes:result.backupCodes});setSaved(false);setSetupPart('scan')}
  function showSetup(part:'scan'|'codes'|'check'){setSetupPart(part);setError('');setCopied({what:'',message:''});setTimeout(()=>document.querySelector<HTMLElement>('.auth-heading')?.focus())}
  function enroll(event:FormEvent){event.preventDefault();void perform(()=>startAuthenticator(password))}
  function verify(event:FormEvent){event.preventDefault();void perform(async()=>{await accountRequest(recovery?'/two-factor/verify-backup-code':'/two-factor/verify-totp',{code,trustDevice:false});// The sign-in counts as proof for five minutes, so someone who lost a phone goes straight to the place to replace it.
    if(recovery){setRecovered(true);navigate('/account#authenticator',{replace:true})}
    await reload();setSetup(null);setSaved(false);setRecovery(false);setStage('password');if(recovery)setNotice('You are signed in. Lost your phone? Set up a new one under “Authenticator” now, while your code still counts.');else if(!openInvitation)navigate(`/workspace${asked}`)})}
  // Said next to the button: on a phone, the top of the page is out of sight.
  const [copied,setCopied]=useState({what:'',message:''})
  function copy(what:'key'|'codes',value:string,message:string){void navigator.clipboard.writeText(value).then(()=>setCopied({what,message})).catch(()=>setCopied({what,message:'Copying is blocked in this browser. Select the text and copy it instead.'}))}
  const copyResult=(what:string)=><p className="account-field-help" role="status">{copied.what===what&&copied.message}</p>
  function accountDeleted(){forgetSession();clearRecentSearches();setSession(null);setSetup(null);setSaved(false);setStage('password');setEmail('');setPassword('');show('login');setNotice('Your account was deleted.')}
  function signOut(){void perform(async()=>{await accountRequest('/sign-out',{});show('login');forgetSession();clearRecentSearches();setSession(null);setSetup(null);setSaved(false);setStage('password');setRecovery(false);setEmail('')})}
  const ready=Boolean(session?.mfa && session.role)
  const step:AuthStep=confirmationToken?'link':session||stage==='challenge'?'authenticator':inviteToken?'signup':accountMode==='signup'?(verificationPending?(verificationPending==='code'?'email':'link'):'signup'):resetMode?'reset':'login'
  function show(mode:'login'|'signup'){rememberSignup(null);setPassword('');setAccountMode(mode);setInviteToken('');setJoinToken('');setInviteLink('');setVerificationPending(false);setCodeSent(false);signupPassword.current='';setCode('');setConfirmationToken('');setChoosePassword(false);setResetToken('');setResetMode(false);setRecovery(false);setError('');setNotice('')}
  // The sections arrive after the page does, so the browser cannot follow a link to one by itself.
  useEffect(()=>{const section=ready&&!loading?document.getElementById(window.location.hash.slice(1)):null;if(!section)return;if(section instanceof HTMLDetailsElement){section.open=true;section.querySelector('summary')?.focus({preventScroll:true})}section.scrollIntoView({block:'start'})},[ready,loading])
  useEffect(()=>{if(ready)document.title='Account | Veycord Sentinel'},[ready])
  // Someone who is signed in has no sign-up left to finish, for example when they confirmed it in another tab.
  useEffect(()=>{if(account){rememberSignup(null);setVerificationPending(false);setAccountMode('login')}},[account])
  // On a phone the button is far below the message, so without this a refusal looks like nothing happened.
  useEffect(()=>{if(ready||!(error||notice))return;const message=document.querySelector('.account-message');const box=message?.getBoundingClientRect();if(box&&(box.top<0||box.bottom>window.innerHeight))message!.scrollIntoView({block:'center'})},[error,notice,ready])
  const secret=setup?new URL(setup.uri).searchParams.get('secret')??'':''
  // Which workspace opens matters only after the authenticator step, so it is not asked before.
  const workspacePicker=session?.mfa&&session.workspaces.length>0&&(!session.role||session.workspaces.length>1)&&<label>{!ready&&'Workspace '}<select aria-label="Choose workspace" value={session.role?session.workspaceId??'':session.workspaceId!==null&&session.workspaces.some(item=>item.workspaceId===session.workspaceId)?session.workspaceId:''} disabled={switching} onChange={event=>{setSwitching(true);void reload(undefined,event.target.value).catch(caught=>setError(caught instanceof Error?caught.message:'Workspace selection failed.')).finally(()=>setSwitching(false))}}><option value="" disabled>Choose a workspace</option>{session.workspaces.map(item=><option key={item.workspaceId} value={item.workspaceId}>{item.workspaceName} · {item.role}</option>)}</select></label>
  const closeInvitation=()=>{setInviteToken('');setJoinToken('')}
  function joined(workspaceId:string,name:string){closeInvitation();setError('');void reload(undefined,workspaceId).then(next=>setNotice(`You joined ${name}, and it is open now.${(next?.workspaces.length??0)>1?' You can change workspace under “You”.':''}`)).catch(()=>setError('You joined the workspace, but this page could not show it. Reload the page.'))}
  function left(name:string){setLoading(true);setError('');setNotice('');void reload().then(()=>setNotice(`You left ${name}.`)).catch(()=>{setSession(null);setError('You left the workspace, but this page could not be updated. Reload the page.')}).finally(()=>setLoading(false))}
  const openWorkspace=session?.workspaces.find(item=>item.workspaceId===session.workspaceId)
  const signOutButton=<button type="button" onClick={signOut} disabled={pending}><LogOut size={17}/>Sign out</button>
  const authenticatorRows=<><AuthenticatorPanel key={`phone-${codesIssued.codes}`} request={accountRequest} verified={recovered} onIssued={()=>setCodesIssued(now=>({...now,phone:now.phone+1}))}/><AuthenticatorPanel key={`codes-${codesIssued.phone}`} request={accountRequest} verified={recovered} onIssued={()=>setCodesIssued(now=>({...now,codes:now.codes+1}))} onlyCodes/></>
  const deleteRow=<DeleteAccount request={accountRequest} onDeleted={accountDeleted}/>
  const content=<>
    {loading?<p role="status">Checking account access…</p>:<>
      {error&&<div className="account-message account-message--error" role="alert">{error}</div>}
      {notice&&<p className="account-message" role="status">{notice}</p>}
      {session?.mfa&&openInvitation&&!confirmationToken&&<JoinWorkspace key={openInvitation} inviteToken={openInvitation} onJoined={joined} onClose={closeInvitation}/>}
      {confirmationToken&&<section className="account-panel">{choosePassword?<><AuthHeading key="choose-password" lead="Choose your password." rest="Then sign in."/><p>{invitation?<>{invitation.invitedBy?<><strong>{invitation.invitedBy}</strong> invited you</>:'You were invited'} to join <strong>{invitation.workspace}</strong>. The administrators of that workspace can see what you do in it.</>:'You were invited to a workspace.'} Set the password you will use with this email address.</p></>:<><AuthHeading lead="Confirm your email." rest="Then sign in."/><p>Press the button to confirm that you can receive email at this address. Email security scanners cannot confirm it just by opening the link.</p></>}<form onSubmit={confirmEmail}>{choosePassword&&<><label htmlFor="confirm-password">Create a password</label><PasswordField id="confirm-password" minLength={14} autoComplete="new-password" describedBy="confirm-password-help" value={password} onChange={setPassword}/><p id="confirm-password-help" className="account-field-help">At least 14 characters. A short phrase of unrelated words works well.</p></>}<button className="button button-primary" disabled={pending}>{pending?'Confirming…':choosePassword?'Set password and confirm':'Confirm email'}<ArrowRight size={17}/></button></form>{choosePassword&&<p className="auth-switch">Not expecting this? <button type="button" disabled={pending} onClick={declineInvitation}>{authConfig?.openSignup?'Decline and create my own workspace':'Decline this invitation'}</button></p>}<p className="auth-switch">Link not working? <button type="button" onClick={()=>{show('signup');setVerificationPending('resend')}}>Send a new link</button>, <button type="button" onClick={()=>show('signup')}>Sign up again</button> or <button type="button" onClick={()=>show('login')}>sign in</button></p></section>}
      {disabled?<section className="account-panel"><AuthHeading lead="This installation has no accounts yet."/><p>The person who installed Veycord can create the first account from the server.</p><p><a className="button button-primary" href="https://github.com/NathanMabasa/veycord-sentinel/blob/main/docs/IDENTITY.md">Read the account setup guide</a></p></section>:!confirmationToken&&<>
        {session&&!ready&&<div className="account-toolbar"><div><strong>{session.name}</strong><span>{session.email}</span></div>{workspacePicker}{signOutButton}</div>}
        {!session&&stage==='password'&&<section className="account-panel auth-panel">
            {inviteToken?<>
              <AuthHeading lead="Join your workspace." rest="This invitation works once, for one email address."/>
              <AuthSteps current={0}/>
              {!authConfig?<p>Checking signup settings…</p>:!authConfig.signupEnabled?<p>New accounts are not open here yet. If you already have one, you can sign in.</p>:<form onSubmit={signUp}>
                <label htmlFor="account-name">Your name</label><input id="account-name" type="text" maxLength={100} autoComplete="name" required value={name} onChange={e=>setName(e.target.value)}/>
                <label htmlFor="account-email">Invited email address</label><input id="account-email" type="email" maxLength={254} autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/>
                <p className="account-field-help">We email a link to this address. You choose your password when you open it.</p>
                {authConfig?.turnstileSiteKey&&<TurnstileChallenge key={captchaKey} siteKey={authConfig.turnstileSiteKey} onToken={setCaptchaToken}/>}
                <button className="button button-primary" disabled={pending||!authConfig?.signupEnabled||!captchaToken}>{pending?'Creating account…':!captchaToken?'Checking your browser…':'Accept invitation'}<ArrowRight size={17}/></button>
              </form>}
            </>:accountMode==='signup'?<>
              {verificationPending==='code'?<AuthHeading lead="Enter your code." rest="It comes by email."/>:verificationPending==='resend'?<AuthHeading lead="Get a new link." rest="Confirm your email to continue."/>:verificationPending?<AuthHeading lead="Check your inbox." rest="Confirm your email to continue."/>:authConfig?.openSignup?<AuthHeading lead="Create your workspace." rest="Three short steps."/>:authConfig?.signupEnabled===false?<AuthHeading lead="Sign-up is closed." rest="For now."/>:<AuthHeading lead="Sign up with an invitation." rest="Your administrator sends the link."/>}
              {authConfig?.signupEnabled&&(verificationPending||authConfig.openSignup)&&<AuthSteps current={verificationPending?1:0}/>}
              {!authConfig?<p>Checking signup settings…</p>:!authConfig.signupEnabled?<p>New accounts are not open here yet. If you already have one, you can sign in.</p>:verificationPending==='code'?<>{codeSent?<p>Enter the eight-digit code from the email to <strong>{email}</strong>. It works for 15 minutes, in this browser.</p>:<p>Enter the email address you signed up with and the newest code we sent. It works for 15 minutes, in the browser you signed up with.</p>}<form onSubmit={confirmCode}>{!codeSent&&<><label htmlFor="account-email">Email address</label><input id="account-email" type="email" maxLength={254} autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/></>}<label htmlFor="signup-code">Confirmation code</label><input id="signup-code" className="auth-code" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,8))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" required/><button className="button button-primary" disabled={pending}>{pending?'Confirming…':'Confirm and continue'}<ArrowRight size={17}/></button></form><p className="account-field-help">No email? Look in your spam folder. You can ask for a new code every 5 minutes, and only the newest one works.</p><form onSubmit={resendConfirmation}>{authConfig.turnstileSiteKey&&<TurnstileChallenge key={captchaKey} siteKey={authConfig.turnstileSiteKey} onToken={setCaptchaToken}/>}<button className="button button-outline" disabled={pending||!captchaToken||!email}>{pending?'Please wait…':'Send a new code'}</button></form><p className="auth-switch">Wrong email address? <button type="button" onClick={()=>show('signup')}>Start again</button></p></>:verificationPending?<>{verificationPending==='resend'?<>{authConfig.openSignup&&<p className="auth-switch">Signed up without an invitation? We now use a code. <button type="button" onClick={()=>{show('signup');setVerificationPending('code')}}>Enter a confirmation code</button></p>}<p>Enter the email address you signed up with. If it still needs confirming, we send a new email, unless we sent one in the last 5 minutes.</p></>:<p>We sent a link to <strong>{email}</strong>. Open it to choose your password and finish.</p>}{verificationPending!=='resend'&&<p className="account-field-help">Nothing after a minute or two? Look in your spam folder, check the address below, then send it again. Invited to a team? Use the address your invitation was sent to.</p>}<form onSubmit={resendConfirmation}><label htmlFor="account-email">Email address</label><input id="account-email" type="email" maxLength={254} autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/>{authConfig.turnstileSiteKey&&<TurnstileChallenge key={captchaKey} siteKey={authConfig.turnstileSiteKey} onToken={setCaptchaToken}/>}<button className={`button ${verificationPending==='resend'?'button-primary':'button-outline'}`} disabled={pending||!captchaToken}>{pending?'Sending…':'Resend confirmation email'}</button></form></>:authConfig.openSignup?<><form onSubmit={openSignUp}>
                <label htmlFor="account-name">Your name</label><input id="account-name" type="text" maxLength={100} autoComplete="name" required value={name} onChange={e=>setName(e.target.value)}/>
                <label htmlFor="account-email">Work email address</label><input id="account-email" type="email" maxLength={254} autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/>
                <label htmlFor="account-workspace">Team name <span>(optional)</span></label><input id="account-workspace" type="text" maxLength={120} autoComplete="organization" value={workspaceName} onChange={e=>setWorkspaceName(e.target.value)}/>
                <label htmlFor="account-password">Create a password</label><PasswordField id="account-password" minLength={14} autoComplete="new-password" describedBy="account-password-help" value={password} onChange={setPassword}/>
                <p id="account-password-help" className="account-field-help">At least 14 characters. A few unrelated words work well.</p>
                <p id="account-terms-notice" className="account-field-help"><strong>Before you sign up:</strong> this is a free pilot. It can miss attacks or be offline, and section 9 of the Terms limits what you can claim if something goes wrong.</p>
                <label className="account-check"><input type="checkbox" required aria-describedby="account-terms-notice" checked={acceptedTerms} onChange={e=>setAcceptedTerms(e.target.checked)}/><span>I accept the <a href={`${appConfig.githubUrl}/blob/main/docs/legal/TERMS.md`} target="_blank" rel="noreferrer">Terms</a> and have read the <a href={`${appConfig.githubUrl}/blob/main/docs/legal/PRIVACY.md`} target="_blank" rel="noreferrer">Privacy notice</a>.</span></label>
                {authConfig.turnstileSiteKey&&<TurnstileChallenge key={captchaKey} siteKey={authConfig.turnstileSiteKey} onToken={setCaptchaToken}/>}
                <button className="button button-primary" disabled={pending||!captchaToken}>{pending?'Creating account…':!captchaToken?'Checking your browser…':'Create account'}<ArrowRight size={17}/></button>
              </form>
              <details className="account-invite-help"><summary>Joining an existing workspace? Use your invitation link</summary><form onSubmit={acceptInviteLink}>
                <label htmlFor="invitation-link">Private invitation link</label>
                <input id="invitation-link" type="text" autoComplete="off" spellCheck={false} value={inviteLink} onChange={e=>setInviteLink(e.target.value)} placeholder="Paste the invitation link" required/>
                <button className="button button-primary" disabled={pending}>Continue with invitation<ArrowRight size={17}/></button>
              </form></details></>:<><p>Veycord is invitation-only during the trial. Paste the private link from your workspace administrator to create your account.</p><form onSubmit={acceptInviteLink}>
                <label htmlFor="invitation-link">Private invitation link</label>
                <input id="invitation-link" type="text" autoComplete="off" spellCheck={false} value={inviteLink} onChange={e=>setInviteLink(e.target.value)} placeholder="Paste the invitation link" required/>
                <button className="button button-primary" disabled={pending}>Continue with invitation<ArrowRight size={17}/></button>
              </form><p className="account-invite-help">No invitation yet? Ask your workspace administrator to invite you.</p></>}
            </>:resetMode?resetToken?<><AuthHeading lead="Choose a new password." rest="Other sessions will be signed out."/><form onSubmit={completePasswordReset}><label htmlFor="reset-new-password">New password</label><PasswordField id="reset-new-password" minLength={14} autoComplete="new-password" value={password} onChange={setPassword}/><p className="account-field-help">Use at least 14 characters.</p><button className="button button-primary" disabled={pending}>{pending?'Changing password…':'Set new password'}<ArrowRight size={17}/></button></form><p className="auth-switch">Link expired? <button type="button" onClick={()=>{setResetToken('');setResetMode(true);setError('')}}>Request a new one</button> or <button type="button" onClick={()=>show('login')}>sign in</button></p></>:<><AuthHeading lead="Reset your password." rest="We send a one-time link."/>{authConfig?.passwordResetEnabled?<form onSubmit={requestPasswordReset}><label htmlFor="reset-email">Email address</label><input id="reset-email" type="email" maxLength={254} autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/>{authConfig.turnstileSiteKey&&<TurnstileChallenge key={`reset-${captchaKey}`} siteKey={authConfig.turnstileSiteKey} action="password-reset" onToken={setCaptchaToken}/>}<button className="button button-primary" disabled={pending||!captchaToken}>{pending?'Sending…':!captchaToken?'Checking your browser…':'Send reset link'}<ArrowRight size={17}/></button></form>:<p>Password reset is not configured on this installation. Contact your workspace administrator.</p>}<button type="button" className="account-link" onClick={()=>{setResetMode(false);setError('');setNotice('')}}>Return to sign in</button></>:<>
              <AuthHeading lead="Welcome back." rest="Sign in to your workspace."/>
              <form onSubmit={signIn}>
                <label htmlFor="account-email">Email address</label><input id="account-email" type="email" maxLength={254} autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)}/>
                <label htmlFor="account-password">Password</label><PasswordField id="account-password" autoComplete="current-password" value={password} onChange={setPassword}/>
                <button className="button button-primary" disabled={pending}>{pending?'Signing in…':'Continue'}<ArrowRight size={17}/></button>
              </form>
              {authConfig?.passwordResetEnabled&&<button type="button" className="account-link" onClick={()=>{setResetMode(true);setCaptchaToken('');setCaptchaKey(value=>value+1);setError('');setNotice('')}}>Forgot password?</button>}
              <details><summary>Need help signing in?</summary><p>{authConfig?.openSignup?'If you have not confirmed your email yet, choose “Enter a confirmation code” below. Use “Forgot password?” if you cannot sign in.':authConfig?.signupEnabled?'Accounts are invitation-only. Ask your workspace administrator to send a new invitation.':'New accounts are paused while this installation sets up confirmation email and its anti-abuse check.'} If you lost your authenticator, choose a recovery code at the next step.</p></details>
            </>}
            {!resetMode&&<p className="auth-switch">{accountMode==='signup'||inviteToken?<>Already have an account? <button type="button" onClick={()=>{const invited=inviteToken;show('login');if(invited){setJoinToken(invited);setNotice('Sign in with the invited email address. Then you can join the workspace.')}}}>Sign in</button></>:<>New to Veycord? <button type="button" onClick={()=>{const invited=joinToken;show('signup');setInviteToken(invited)}}>Create an account</button>{authConfig?.openSignup&&<><br/>Signed up already? <button type="button" onClick={()=>{show('signup');setVerificationPending('code')}}>Enter a confirmation code</button></>}</>}</p>}
          </section>}
        {!session&&stage==='challenge'&&<section className="account-panel auth-panel">{recovery?<AuthHeading lead="Use a recovery code." rest="One you saved when you set up your authenticator."/>:<AuthHeading lead="Check your authenticator." rest="One more step to sign in."/>}<p>{recovery?'Enter one unused recovery code. Each code works once. Lost your phone? You can set up a new one right after this.':'Enter the current six-digit code from your authenticator app.'}</p><form onSubmit={verify}><label htmlFor="account-code">{recovery?'Recovery code':'Authenticator code'}</label><input id="account-code" className="auth-code" value={code} onChange={e=>setCode(e.target.value)} autoComplete="one-time-code" inputMode={recovery?'text':'numeric'} maxLength={recovery?32:6} pattern={recovery?undefined:'[0-9]{6}'} required autoFocus/><button className="button button-primary" disabled={pending}>{pending?'Verifying…':'Verify and sign in'}</button></form><button type="button" className="account-link" onClick={()=>{setRecovery(!recovery);setCode('');setError('')}}>{recovery?'Use an authenticator instead':'Use a recovery code'}</button><button type="button" className="account-link" onClick={()=>{setStage('password');setRecovery(false);setCode('');setError('')}}>Return to sign-in</button></section>}
        {session&&!session.mfa&&<section className="account-panel account-panel--setup">{session.enrolled?<AuthHeading lead="Check your authenticator." rest="One more step to sign in."/>:<>{!setup?<AuthHeading lead="Set up your authenticator." rest="Last step."/>:setupPart==='scan'?<AuthHeading lead="Scan this code." rest="With an authenticator app."/>:setupPart==='codes'?<AuthHeading lead="Save your recovery codes." rest="In case you lose your phone."/>:<AuthHeading lead="Enter the code." rest="From your authenticator app."/>}<AuthSteps current={2}/></>}{!session.enrolled&&!setup?<><p>Confirm your password to continue. If you already scanned a Veycord code, delete that entry in your authenticator app first, because you get a new one here.</p><form onSubmit={enroll}><label htmlFor="enroll-password">Current password</label><input id="enroll-password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} maxLength={128} required/><button className="button button-primary" disabled={pending}>{pending?'Preparing…':'Set up authenticator'}</button></form></>:<>
          {setup&&setupPart==='scan'&&<>
            <div className="auth-qr"><QRCodeSVG value={setup.uri} size={176} marginSize={3} title="Authenticator setup code"/><p>No app yet? Get Google Authenticator or Microsoft Authenticator. On your phone now? <a href={setup.uri}>Open it in your app</a>.</p></div>
            <button type="button" className="button button-primary" onClick={()=>showSetup('codes')}>I scanned it<ArrowRight size={17}/></button>
            <details><summary>Enter a setup key instead</summary><label htmlFor="authenticator-key">Authenticator setup key</label><input id="authenticator-key" className="account-secret" readOnly value={secret} spellCheck={false}/><button className="account-link" type="button" onClick={()=>copy('key',secret,'Setup key copied. Keep it private.')}><Copy size={16}/>Copy setup key</button>{copyResult('key')}</details>
          </>}
          {setup&&setupPart==='codes'&&<>
            <p>Each one works once. You cannot see them again later.</p>
            <ul className="account-recovery">{setup.codes.map(item=><li key={item}><code>{item}</code></li>)}</ul>
            <button className="account-link" type="button" onClick={()=>copy('codes',setup.codes.join('\n'),'Recovery codes copied. Paste them into your password manager.')}><Copy size={16}/>Copy all codes</button>{copyResult('codes')}
            <label className="account-check"><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/>I have saved these recovery codes privately</label>
            <button type="button" className="button button-primary" disabled={!saved} onClick={()=>showSetup('check')}>Continue<ArrowRight size={17}/></button>
            <p className="auth-switch"><button type="button" onClick={()=>showSetup('scan')}>Back to the code to scan</button></p>
          </>}
          {(!setup||setupPart==='check')&&<form onSubmit={verify}><label htmlFor="enroll-code">Current authenticator code</label><input id="enroll-code" className="auth-code" value={code} onChange={e=>setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required/><button className="button button-primary" disabled={pending||(Boolean(setup)&&!saved)}>{pending?'Checking…':'Finish'}</button></form>}{setup&&setupPart==='check'&&<p className="auth-switch"><button type="button" onClick={()=>showSetup('codes')}>Back to your recovery codes</button></p>}</>}
        </section>}
        {session?.mfa&&!session.role&&!openInvitation&&<section className="account-panel">{session.workspaces.length?<><AuthHeading lead="Choose a workspace." rest="You are in more than one."/><p>Pick the one to open at the top of this page.</p></>:<><AuthHeading lead="No workspace." rest="Your account still works."/><p>Ask an administrator of a workspace to invite you, then open the link they send you.</p></>}</section>}
        {ready&&session?.role&&<>
          <SettingsSection id="you" title="You">
            <dl className="account-details">
              <div><dt>Name</dt><dd>{session.name}</dd></div>
              <div><dt>Email</dt><dd>{session.email}</dd></div>
              <div><dt>Workspace</dt><dd>{session.workspaces.length>1?workspacePicker:session.workspaces.find(item=>item.workspaceId===session.workspaceId)?.workspaceName}</dd></div>
              <div><dt>Role</dt><dd>{ROLES[session.role]}</dd></div>
              <div id="connections"><dt>Apps</dt><dd><Link to="/workspace#sources">Connected apps and keys</Link></dd></div>
            </dl>
            {signOutButton}
          </SettingsSection>
          {session.role==='admin'&&session.workspaceId&&<SettingsSection id="team" title="Team"><TeamPanel key={`team-${session.workspaceId}`} workspaceId={session.workspaceId} refresh={teamRefresh}><InviteColleague key={`invite-${session.workspaceId}`} workspaceId={session.workspaceId} onInvited={()=>setTeamRefresh(value=>value+1)}/></TeamPanel></SettingsSection>}
          <SettingsSection id="sign-in" title="Sign-in and security"><PasswordRow/><OtherBrowsersRow/>{authenticatorRows}</SettingsSection>
          <SettingsSection id="privacy" title="Privacy"><PrivacyTips/></SettingsSection>
          <SettingsSection id="delete" title="Leave or delete">{openWorkspace&&<LeaveWorkspace key={openWorkspace.workspaceId} workspaceId={openWorkspace.workspaceId} name={openWorkspace.workspaceName} last={session.workspaces.length===1} onLeft={()=>left(openWorkspace.workspaceName)}/>}{deleteRow}</SettingsSection>
        </>}
        {session?.mfa&&!ready&&<>{authenticatorRows}{deleteRow}</>}
      </>}
    </>}
  </>
  return ready?<main className="account-home"><header><Brand/><SmoothLink to="/workspace" className="account-home__back"><ArrowLeft size={16} aria-hidden="true"/>Back to dashboard</SmoothLink></header><div className="account-home__page"><h1>Account</h1>{content}</div></main>:<AuthFrame step={step}>{content}</AuthFrame>
}
