"""Browser audits only: run the signed-in interface against a disposable database without accounts.
The page sees a synthetic session; this test proxy adds the operator token, so the application never handles it.
"""
import json

def synthetic_session(role='admin'):
    return {'name':'Synthetic Auditor','email':'auditor@example.test','role':role,'workspaceId':'00000000-0000-4000-8000-000000000001','mfa':True,'workspaces':[{'workspaceId':'00000000-0000-4000-8000-000000000001','workspaceName':'Synthetic workspace','role':role}]}

def use_synthetic_session(context, base, token, role='admin'):
    state={'signed_in':True}
    session=synthetic_session(role)
    context.route('**/api/session/v1',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'data':session if state['signed_in'] else None})))
    def forward(route):
        if not state['signed_in']:
            return route.fulfill(status=401,content_type='application/json',body=json.dumps({'error':{'code':'AUTH_REQUIRED','message':'Sign in'}}))
        headers={**route.request.headers,'authorization':'Bearer '+token}
        headers.pop('x-veycord-workspace-id',None)
        route.continue_(url=route.request.url.replace('/api/workspace/v1/','/api/private/v1/'),headers=headers)
    context.route('**/api/workspace/v1/**',forward)
    # Device routes need real accounts, which this disposable database does not have.
    context.route('**/api/workspace/v1/endpoints',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'data':{'enabled':False,'endpoints':[]}})))
    context.route('**/api/workspace/v1/uptime',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'data':{'enabled':False,'emailAlerts':False,'monitors':[],'alerts':[],'unread':0}})))
    context.route('**/api/workspace/v1/ai',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'data':{'connected':False,'enabled':False,'limits':{'person':25,'workspace':50},'today':{'person':0,'workspace':0},'week':{'requests':0,'hidden':0,'removed':0,'answers':0,'falseEvidence':0,'unsafe':0},'recent':[]}})))
    # The operator API has neither. scripts/workspace_audit.py covers both.
    context.route('**/api/workspace/v1/live*',lambda route:route.fulfill(status=204))
    context.route('**/api/workspace/v1/finding-alerts',lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'data':{'emailAlerts':False,'level':'medium','weekly':True,'alerts':[],'unread':0}})))
    return state
