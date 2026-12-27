export type Invitation = {workspace:string;invitedBy:string|null}
export async function accountRequest(path:string,body:Record<string,unknown>,timeout=15000) {
  const response=await fetch('/api/auth'+path,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},credentials:'same-origin',cache:'no-store',body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)})
  const data=await response.json()
  if(!response.ok)throw Object.assign(new Error(data.error?.message??'The account request could not be completed.'),{code:data.error?.code as string|undefined,invitation:data.error?.invitation as Invitation|undefined})
  return data as {twoFactorRedirect?:boolean;totpURI?:string;backupCodes?:string[];workspaceId?:string}
}
