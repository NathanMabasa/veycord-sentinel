import { readOperatorInput } from './private-input.js'
import { createAdminPool, requiredEnv, localInsecureFromEnv } from '../admin-connection.js'
import { makeIdentity } from '../../server/identity/options.js'
import { identityConfig } from '../../server/identity/config.js'
import { hashPassword } from 'better-auth/crypto'

async function main(){
  const action=process.argv[2]
  if(!['provision','reset-password','verify-email','grant-owner-access','membership'].includes(action))throw new Error('Choose an explicit identity operator action')
  const file=requiredEnv('SENTINEL_BOOTSTRAP_FILE')
  const data=JSON.parse(await readOperatorInput(file)) as {email?:string;password?:string;name?:string;role?:string;resetMfa?:boolean;active?:boolean}
  if ((data.active!==undefined && typeof data.active!=='boolean') || (data.resetMfa!==undefined && typeof data.resetMfa!=='boolean'))throw new Error('Recovery and membership flags must be boolean')
  const email=data.email?.trim().toLowerCase()
  if(!email || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Email is invalid')
  if(action==='reset-password'||action==='provision')if(!data.password || data.password.length<14 || data.password.length>128)throw new Error('Password must be14–128 characters')
  const config=identityConfig({...process.env,SENTINEL_AUTH_ENABLED:'true'})
  if(!config)throw new Error('Identity configuration is missing')
  const admin=new URL(requiredEnv('DATABASE_ADMIN_URL'));admin.searchParams.set('options','-c search_path=sentinel_identity')
  const pool=createAdminPool(admin.toString(),localInsecureFromEnv('DATABASE_ADMIN_ALLOW_LOCAL_INSECURE'))
  try {
    const client=await pool.connect()
    try {
      await client.query('SELECT pg_advisory_lock(728240037)')
      if(action==='provision'){
        if(!['admin','analyst','viewer'].includes(data.role??'') || !data.name?.trim() || data.name.length>100)throw new Error('Name and supported role are required')
        if(!(await client.query('SELECT 1 FROM sentinel_identity.memberships LIMIT 1')).rowCount && data.role!=='admin')throw new Error('The first provisioned member must be an administrator')
        const auth=makeIdentity(config,pool,{allowSignup:true,requireEmailVerification:false})
        const result=await auth.api.signUpEmail({body:{email,password:data.password!,name:data.name.trim()}})
        await client.query('INSERT INTO sentinel_identity.memberships (user_id,workspace_id,role) VALUES ($1,$2,$3)',[result.user.id,config.workspaceId,data.role])
        // The operator vouches for this address out of band; sign-in otherwise demands a confirmation email.
        await client.query('UPDATE sentinel_identity."user" SET "emailVerified"=true WHERE id=$1',[result.user.id])
        await client.query('DELETE FROM sentinel_identity.session WHERE "userId"=$1',[result.user.id])
        await client.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES ('operator.provisioned',$1,true)",[result.user.id])
      } else {
        const id=(await client.query<{id:string}>('SELECT id FROM sentinel_identity."user" WHERE email=$1',[email])).rows[0]?.id
        if(!id)throw new Error('User was not found')
        await client.query('BEGIN')
        try {
          if(action==='verify-email'){
            await client.query('UPDATE sentinel_identity."user" SET "emailVerified"=true,"updatedAt"=now() WHERE id=$1',[id])
          } else if(action==='grant-owner-access'){
            const verified=(await client.query<{emailVerified:boolean}>('SELECT "emailVerified" FROM sentinel_identity."user" WHERE id=$1 FOR UPDATE',[id])).rows[0]?.emailVerified
            if(!verified)throw new Error('Owner identity must be verified first')
            const redeemed=(await client.query<{workspaceId:string|null}>('SELECT sentinel_identity.redeem_reserved_signup_invite($1,$2) AS "workspaceId"',[id,email])).rows[0]?.workspaceId
            if(!redeemed){
              const workspaceExists=(await client.query('SELECT 1 FROM public.workspaces WHERE id=$1',[config.workspaceId])).rowCount
              if(!workspaceExists)throw new Error('Configured workspace was not found')
              await client.query(`INSERT INTO sentinel_identity.memberships(user_id,workspace_id,role,active) VALUES($1,$2,'admin',true)
                ON CONFLICT(user_id,workspace_id) DO UPDATE SET role='admin',active=true,left_at=NULL`,[id,config.workspaceId])
            }
          } else if(action==='reset-password'){
            await client.query('UPDATE sentinel_identity.account SET password=$1 WHERE "userId"=$2 AND "providerId"=\'credential\'',[await hashPassword(data.password!),id])
            if(data.resetMfa===true){await client.query('DELETE FROM sentinel_identity."twoFactor" WHERE "userId"=$1',[id]);await client.query('UPDATE sentinel_identity."user" SET "twoFactorEnabled"=false WHERE id=$1',[id])}
          } else {
            if(!['admin','analyst','viewer'].includes(data.role??''))throw new Error('Role is invalid')
            // The lock that inviting and joining take.
            await client.query('SELECT pg_advisory_xact_lock(728240039, hashtext($1::uuid::text))',[config.workspaceId])
            const existing=(await client.query<{role:string;active:boolean;left:boolean}>('SELECT role,active,left_at IS NOT NULL AS left FROM sentinel_identity.memberships WHERE user_id=$1 AND workspace_id=$2 FOR UPDATE',[id,config.workspaceId])).rows[0]
            if(!existing)throw new Error('Membership was not found')
            if(existing.left)throw new Error('This person left the workspace, so send them an invitation')
            if(existing.role==='admin' && existing.active && (data.role!=='admin'||data.active===false)){
              const others=await client.query("SELECT 1 FROM sentinel_identity.memberships WHERE workspace_id=$1 AND user_id<>$2 AND role='admin' AND active=true",[config.workspaceId,id])
              if(!others.rowCount)throw new Error('Preserve an active administrator')
            }
            await client.query('UPDATE sentinel_identity.memberships SET role=$1,active=$2 WHERE user_id=$3 AND workspace_id=$4',[data.role,data.active!==false,id,config.workspaceId])
            // An open invitation to this person, or one they sent to another address of theirs, would otherwise be a way
            // back in. Invitations from before version 13 do not say who sent them, so they end too.
            const administrator=data.role==='admin'&&data.active!==false
            await client.query('DELETE FROM sentinel_identity.signup_invites WHERE workspace_id=$1 AND redeemed_at IS NULL AND (email=$2 OR (NOT $3::boolean AND (issued_by=$4 OR issued_by IS NULL)))',[config.workspaceId,email,administrator,id])
          }
          await client.query('DELETE FROM sentinel_identity.session WHERE "userId"=$1',[id])
          // Pending reset links and two-factor challenges carry the user id as their value. An operator change is
          // often incident response, so a link already sent to a compromised mailbox must not outlive it.
          await client.query('DELETE FROM sentinel_identity.verification WHERE value=$1',[id])
          const auditAction=action==='grant-owner-access'?'operator.owner_access_granted':`operator.${action}`
          await client.query('INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES ($1,$2,true)',[auditAction,id]);await client.query('COMMIT')
        } catch {await client.query('ROLLBACK');throw new Error('Operator change failed')}
      }
      process.stdout.write('Identity operator action completed. Account holders must sign in and verify MFA.\n')
    } finally {await client.query('SELECT pg_advisory_unlock(728240037)').catch(()=>{});client.release()}
  } finally {await pool.end()}
}
main().catch(()=>{process.stderr.write('Identity action failed. Check the private input, permissions and account state. Secret values are never printed.\n');process.exitCode=1})
