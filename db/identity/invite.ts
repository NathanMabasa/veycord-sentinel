import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { constants, open, unlink } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { createAdminPool, requiredEnv, localInsecureFromEnv } from '../admin-connection.js'
import { readOperatorInput } from './private-input.js'
import { identityConfig } from '../../server/identity/config.js'

async function main(){
  const action=process.argv[2]??'create'
  if(action!=='create'&&action!=='revoke')throw new Error('Choose create or revoke')
  const input=JSON.parse(await readOperatorInput(requiredEnv('SENTINEL_INVITE_FILE'))) as {workspaceName?:string;email?:string;workspaceId?:string}
  const email=input.email?.trim().toLowerCase()??''
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)throw new Error('Invite email is invalid')
  const workspaceName=input.workspaceName?.trim()??''
  const workspaceId=input.workspaceId??''
  if(action==='create'&&(workspaceName.length<1||workspaceName.length>120))throw new Error('College name is invalid')
  if(action==='revoke'&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId))throw new Error('Workspace ID is invalid')
  const outputPath=action==='create'?requiredEnv('SENTINEL_INVITE_OUTPUT'):''
  if(action==='create'&&!isAbsolute(outputPath))throw new Error('Invite output path must be absolute')
  const config=identityConfig({...process.env,SENTINEL_AUTH_ENABLED:'true'})
  if(!config)throw new Error('Identity configuration is missing')
  const token=action==='create'?randomBytes(32).toString('base64url'):''
  const tokenHash=createHash('sha256').update(token).digest('hex')
  const createdWorkspaceId=action==='create'?randomUUID():workspaceId
  const url=new URL('/account',config.origin);if(action==='create')url.hash=new URLSearchParams({invite:token}).toString()
  const pool=createAdminPool(requiredEnv('DATABASE_ADMIN_URL'),localInsecureFromEnv('DATABASE_ADMIN_ALLOW_LOCAL_INSECURE'))
  let createdFile=false
  try{
    const client=await pool.connect()
    try{
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(728240038)')
      if(action==='create'){
        await client.query('INSERT INTO public.workspaces(id,name) VALUES($1,$2)',[createdWorkspaceId,workspaceName])
        await client.query('INSERT INTO sentinel_identity.workspace_directory(workspace_id,name) VALUES($1,$2)',[createdWorkspaceId,workspaceName])
        const invite=(await client.query<{expires_at:Date}>('INSERT INTO sentinel_identity.signup_invites(token_hash,email,workspace_id,role,expires_at) VALUES($1,$2,$3,\'admin\',statement_timestamp()+interval \'7 days\') RETURNING expires_at',[tokenHash,email,createdWorkspaceId])).rows[0]
        const output=await open(outputPath,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
        createdFile=true
        try{await output.writeFile(JSON.stringify({workspaceId:createdWorkspaceId,workspaceName,email,expiresAt:invite.expires_at.toISOString(),signupUrl:url.toString()})+'\n');await output.sync()}finally{await output.close()}
        await client.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES('signup_invite.created',NULL,true)")
      }else{
        const result=await client.query("UPDATE sentinel_identity.signup_invites SET redeemed_at=clock_timestamp() WHERE workspace_id=$1 AND email=$2 AND redeemed_at IS NULL AND expires_at>statement_timestamp() RETURNING token_hash",[workspaceId,email])
        if(!result.rowCount)throw new Error('No active invitation')
        await client.query("INSERT INTO sentinel_identity.security_audit(action,user_id,success) VALUES('signup_invite.revoked',NULL,true)")
      }
      await client.query('COMMIT')
      process.stdout.write(action==='create'?`Invitation created for ${email}. Send the private link from ${outputPath}; it expires in 7 days.\n`:'Active invitation revoked.\n')
    }catch{await client.query('ROLLBACK').catch(()=>{});throw new Error('Invitation creation failed')}
    finally{client.release()}
  }catch{if(createdFile)await unlink(outputPath).catch(()=>{});throw new Error('Invitation creation failed. Check the private database and output-file permissions.')}
  finally{await pool.end()}
}
main().catch(()=>{process.stderr.write('Invitation creation failed. No token or secret value was printed.\n');process.exitCode=1})
