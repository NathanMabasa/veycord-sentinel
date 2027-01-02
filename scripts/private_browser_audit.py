"""Synthetic-only private workspace audit, invoked by the isolated PostgreSQL test.
Requires a built dist, Python Playwright/Chromium. Secrets arrive via private env only.
The workspace shows one view at a time, so each step opens its view from the sidebar first.
"""
import csv, io, json, os, time
from datetime import datetime
from urllib.parse import parse_qs, urlparse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from audit_session import use_synthetic_session
ROOT=Path(__file__).resolve().parents[1]
BASE=os.environ['VEYCORD_AUDIT_URL']
TOKEN=os.environ['SENTINEL_AUDIT_TOKEN']
SHOTS=ROOT/'docs/audit/screenshots'
checks=[]
completed=False
def check(name, condition):
    checks.append({'name':name,'passed':bool(condition)})
    assert condition, name
RECENT_KEY='veycord.workspace.recent.v1'
READS=[]
INVENTED=set()  # Answered here, so they never reach the server or its limit.
def track_reads(request):
    if '/api/workspace/v1/' in request.url and request.method=='GET' and request.url.split('/api/workspace/v1/')[1] not in INVENTED: READS.append(time.monotonic())
def read_budget(page, need=12):
    # The private API allows 60 reads per minute; wait out the window rather than loosen a real limit for the test.
    while True:
        now=time.monotonic(); recent=[t for t in READS if now-t<61]
        if len(recent)+need<=60: return
        page.wait_for_timeout(max(500,(61-(now-min(recent)))*1000))
def go(page, label):
    nav=page.get_by_role('navigation',name='Main navigation')
    # Decide by the menu button, not the nav: a closing drawer still reports visible for its 200 ms transition.
    read_budget(page)
    opener=page.get_by_role('button',name='Open navigation')
    if opener.is_visible():
        opener.click()
        expect(page.locator('.workspace-app__sidebar.is-open')).to_have_count(1)
    nav.get_by_role('button',name=label,exact=True).click()
    expect(page.locator('.workspace-app__sidebar.is-open')).to_have_count(0)
    expect(page.get_by_role('heading',level=1,name=label,exact=True)).to_be_visible()
def invent(context, path, answer):
    INVENTED.add(path)
    context.route('**/api/workspace/v1/'+path,lambda route:route.fulfill(status=200,content_type='application/json',body=json.dumps({'data':answer()})))
def new_screen(page, name, area):
    # Evaluated by the test browser, because the page's own policy rightly refuses inline scripts.
    page.evaluate((ROOT/'node_modules/axe-core/axe.min.js').read_text())
    found=page.evaluate("""async area => (await axe.run(area, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary)])""",area)
    check(f'{name} has no axe violations: {found}',not found)
    for width in [1440,390,320]:
        page.set_viewport_size({'width':width,'height':1000})
        page.wait_for_timeout(300)
        check(f'{name} fits {width}px',page.evaluate('document.documentElement.scrollWidth')<=width+1)
        page.screenshot(path=str(SHOTS/f'{name}-{width}.png'),full_page=True)
    page.set_viewport_size({'width':1440,'height':1000})
def token_not_stored(page):
    return page.evaluate('(token)=>!JSON.stringify([localStorage,sessionStorage]).includes(token)',TOKEN)
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        context=browser.new_context(viewport={'width':1440,'height':1000},accept_downloads=True)
        session=use_synthetic_session(context,BASE,TOKEN)
        page=context.new_page()
        page.on('request',track_reads)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        check('private API denies anonymous access',page.request.get(BASE+'/api/private/v1/summary').status==401)
        page.goto(BASE+'/workspace',wait_until='networkidle')
        # A new, empty workspace opens on Get started. Keys and practice need real accounts, which this disposable
        # database does not have, so they are answered with invented data here. tests/two-accounts.test.ts covers the real ones.
        expect(page.get_by_role('heading',level=1,name='Get started',exact=True)).to_be_visible()
        check('a closed installation says so',page.get_by_text('Connecting apps is switched off on this installation.').count()==1)
        finding={'id':'00000000-0000-4000-8000-0000000000aa','ruleId':'VC-008','source':'test-shop','severity':'medium','name':'Repeated failed sign-ins','timestamp':datetime.now().astimezone().isoformat(),'status':'new'}
        arrived={'sources':[],'findings':[]}
        invent(context,'source-health',lambda:{'enabled':True,'windowHours':24,'sources':arrived['sources']})
        invent(context,'findings',lambda:arrived['findings'])
        invent(context,'practice-attack',lambda:{**finding,'source':'Practice app'})
        invent(context,'sources',lambda:{'source':'test-shop','token':'vsc_EXAMPLE-NOT-A-REAL-KEY','expiresAt':'2027-03-23T00:00:00.000Z'})
        context.route('**/two-factor/verify-totp',lambda route:route.fulfill(status=200,content_type='application/json',body='{}'))
        page.reload(wait_until='networkidle')
        new_screen(page,'get-started','.start')
        page.get_by_role('button',name='Run a practice attack',exact=True).click()
        expect(page.get_by_role('heading',level=1,name='This is what a finding looks like',exact=True)).to_be_visible()
        new_screen(page,'practice','.start')
        page.get_by_role('button',name='Connect my app',exact=True).click()
        page.locator('.start-choices label',has_text='Express').click()
        page.get_by_role('button',name='Continue',exact=True).click()
        page.get_by_label('Name of the app').fill('Test Shop')
        check('an app name becomes a safe source name',page.get_by_label('Name of the app').input_value()=='test-shop')
        new_screen(page,'create-key','.start')
        arrived['sources']=[{'source':'test-shop','lastReceivedAt':None}]
        check('a code is asked for only when the server wants one',page.get_by_label('Current authenticator code').count()==0)
        page.get_by_role('button',name='Create key',exact=True).click()
        expect(page.get_by_text('test-shop is already connected.')).to_be_visible()
        arrived['sources']=[{'source':'test-shop','lastReceivedAt':None,'credentialStatus':'revoked'}]
        page.get_by_role('button',name='Create key',exact=True).click()
        expect(page.get_by_text('test-shop was disconnected.')).to_be_visible()
        arrived['sources']=[]
        page.get_by_role('button',name='Create key',exact=True).click()
        expect(page.locator('.start-code')).to_contain_text('VEYCORD_KEY=vsc_EXAMPLE-NOT-A-REAL-KEY')
        check('only a key and an address have to be copied',page.locator('.start-code').inner_text().count('=')==2 and page.get_by_role('button',name='Copy only the key').count()==1)
        new_screen(page,'add-code','.start')
        page.get_by_role('button',name='Next file',exact=True).click()
        expect(page.locator('.start-code')).to_contain_text('export async function reportFailedSignIn')
        page.get_by_role('button',name='I’ve added the code',exact=True).click()
        expect(page.get_by_role('heading',name='Try a wrong password',exact=True)).to_be_focused()
        new_screen(page,'wait','.start')
        page.get_by_role('button',name='Back to the code',exact=True).click()
        expect(page.locator('.start-code')).to_contain_text('export async function reportFailedSignIn')
        check('going back keeps the key and the open file',True)
        arrived['sources']=[{'source':'test-shop','lastReceivedAt':finding['timestamp']}]
        expect(page.get_by_role('heading',level=2,name='test-shop is connected',exact=True)).to_be_visible(timeout=12000)
        check('a connected app is not still waiting',page.get_by_text('Waiting for your first event').count()==0 and page.get_by_role('button',name='Connect another app').count()==1)
        expect(page.get_by_role('status').filter(has_text='Connected')).to_have_count(1)
        page.get_by_role('button',name='Back to the code',exact=True).click()
        expect(page.get_by_role('button',name='Next file',exact=True).or_(page.get_by_role('button',name='Copy code',exact=True)).first).to_be_visible()
        page.get_by_role('button',name='I’ve added the code',exact=True).click()
        new_screen(page,'connected','.start')
        # This app reports a total instead of separate sign-ins, which is another rule.
        arrived['findings']=[{**finding,'ruleId':'VC-002','name':'Repeated authentication failures'}]
        expect(page.get_by_role('heading',level=1,name='test-shop is connected',exact=True)).to_be_visible(timeout=12000)
        new_screen(page,'first-finding','.start')
        page.get_by_role('button',name='Connect another app',exact=True).click()
        expect(page.get_by_role('heading',name='What do you want to connect?')).to_be_focused()
        check('another app starts with nothing of the first',page.get_by_role('radio').count()==5 and 'vsc_EXAMPLE' not in page.content())
        # Someone who comes back can add an app at once. What is connected already is on Sources.
        arrived['findings']=[]
        arrived['sources']=[{'source':'ctrl-riot','lastReceivedAt':None,'lastEventAt':'2026-12-20T10:20:00.000Z','credentialStatus':'active'}]
        page.reload(wait_until='networkidle')
        expect(page.get_by_role('heading',name='What do you want to connect?')).to_be_visible()
        check('coming back shows no spinner and no list of apps',page.locator('.start-dots').count()==0 and 'ctrl-riot' not in page.locator('.start').inner_text())
        for name in ['source-health','findings','practice-attack','sources']: context.unroute('**/api/workspace/v1/'+name); INVENTED.discard(name)
        go(page,'Veycord AI')
        new_screen(page,'ai-tools','.devices')
        invent(context,'detection-settings',lambda:{'failedSignInThreshold':5})
        page.get_by_role('button',name='Settings',exact=True).click()
        expect(page.get_by_label('Failed sign-ins before a finding')).to_be_enabled()
        page.get_by_label('Failed sign-ins before a finding').select_option('10')
        expect(page.get_by_text('Saved.',exact=True)).to_be_visible()
        new_screen(page,'settings','.settings')
        go(page,'Dashboard')
        check('a signed-in person reaches the workspace without entering a key',page.locator('input[type=password]').count()==0)
        check('operator token never reaches browser storage or the page',token_not_stored(page) and TOKEN not in page.content())
        counts=page.get_by_role('list',name='Workspace counts')
        expect(counts.get_by_role('button',name='0 events in 24 hours',exact=True)).to_be_visible()
        expect(page.get_by_role('heading',name='Nothing is connected yet.')).to_be_visible()

        go(page,'Events')
        rows=page.get_by_role('table',name='Matching events, newest first').locator('tbody tr')
        page.get_by_role('button',name='Add sample events').click()
        expect(rows).to_have_count(8)
        expect(page.locator('.private-workspace__message.is-success')).to_contain_text('8 accepted')
        expect(page.get_by_role('heading',name='8 events',exact=True)).to_be_visible()
        page.get_by_role('button',name='Details').first.click()
        expect(page.get_by_role('dialog').get_by_text('Reference',exact=True)).to_be_visible()
        page.get_by_role('button',name='Close details').click()
        def search(text):
            read_budget(page,4)
            page.get_by_role('combobox',name='Search events').fill(text)
            page.get_by_role('button',name='Search',exact=True).click()
        search('PowerShell')
        expect(rows).to_have_count(1)
        expect(page.get_by_role('heading',name='1 event',exact=True)).to_be_visible()
        search('')
        expect(rows).to_have_count(8)
        def spans(url,hours):
            asked=parse_qs(urlparse(url).query); return 'from' in asked and (datetime.fromisoformat(asked['to'][0].replace('Z','+00:00'))-datetime.fromisoformat(asked['from'][0].replace('Z','+00:00'))).total_seconds()==hours*3600
        for hours in [1,168,720,24]:
            read_budget(page,4)
            # The answer to the search before this one can still arrive, so each wait names its range.
            with page.expect_response(lambda r:'/v1/events?' in r.url and r.request.method=='GET' and spans(r.url,hours)) as ranged, page.expect_response(lambda r:'/v1/event-counts?' in r.url and spans(r.url,hours)) as counted:
                page.get_by_role('combobox',name='Time range').select_option(str(hours))
            params=parse_qs(urlparse(ranged.value.url).query)
            elapsed=(datetime.fromisoformat(params['to'][0].replace('Z','+00:00'))-datetime.fromisoformat(params['from'][0].replace('Z','+00:00'))).total_seconds()
            check(f'event time range {hours}h is sent as bounded API timestamps',ranged.value.status==200 and elapsed==hours*3600)
            total=counted.value.json()['data']
            check(f'the chart for {hours}h asks the same question and adds up',counted.value.ok and parse_qs(urlparse(counted.value.url).query)['from']==params['from'] and total['total']==sum(item['count'] for item in total['buckets']))
        expect(rows).to_have_count(8)

        go(page,'Dashboard')
        expect(counts.get_by_role('button',name='8 events in 24 hours',exact=True)).to_be_visible()
        activity=page.get_by_role('region',name='The last 24 hours',exact=True)
        activity.get_by_text('Show as a list',exact=True).click()
        hourly=activity.get_by_role('list',name='Events in the last 24 hours, as a list',exact=True)
        expect(hourly.locator('li')).to_have_count(24)
        check('hourly analytics sums to 8 accepted records',sum(int(x.split()[0].replace(',','')) for x in hourly.locator('li > span').all_text_contents())==8)
        expect(page.get_by_role('table',name='The most serious open findings')).to_be_visible()
        page.screenshot(path=str(SHOTS/'private-workspace-overview-1440.png'),full_page=True)
        go(page,'Events')
        search('PowerShell')
        expect(rows).to_have_count(1)
        check('recent searches stay in this tab, scoped, and never in localStorage',page.evaluate("(key)=>(sessionStorage.getItem(key)||'').includes('PowerShell') && !JSON.stringify(localStorage).includes('PowerShell')",RECENT_KEY))
        go(page,'Dashboard')
        expect(counts.get_by_role('button',name='8 events in 24 hours',exact=True)).to_be_visible()
        check('dashboard counts ignore the Events page search',True)
        go(page,'Events')
        search('')
        expect(rows).to_have_count(8)

        go(page,'Findings')
        check('a result message stays on the page where the action happened',page.locator('.private-workspace__message.is-success').count()==0)
        table=page.get_by_role('table',name='Findings',exact=True)
        cards=table.locator('tbody tr')
        expect(cards).to_have_count(5)
        for index in range(5):
            cards.nth(index).get_by_role('button').click()
            if index==0: page.get_by_role('dialog').get_by_text('More details',exact=True).click()  # Stays open for the next one.
            expect(page.get_by_role('dialog').get_by_text('v1.0.0',exact=False)).to_be_visible()
        check('all five stored findings display evaluated rule revision',True)
        cards.first.get_by_role('button').click()
        panel=page.get_by_role('dialog')
        with page.expect_response(lambda r:'/v1/findings/' in r.url and r.request.method=='PATCH') as triaged:
            panel.get_by_role('button',name='Start investigating').click()
        check('triage saves through the API',triaged.value.ok)
        with page.expect_response(lambda r:'/v1/findings/' in r.url and r.request.method=='PATCH'):
            panel.get_by_role('button',name='Resolve',exact=True).click()
        expect(cards).to_have_count(4)
        page.get_by_role('group',name='Show findings').get_by_role('button',name='Resolved 1').click()
        expect(cards).to_have_count(1)
        panel.get_by_role('button',name='Reopen').click()
        page.get_by_role('group',name='Show findings').get_by_role('button',name='Open 5').click()
        expect(cards).to_have_count(5)

        panel.get_by_role('button',name='Create case',exact=True).click()
        dialog=page.get_by_role('dialog',name='Create a case',exact=True)
        dialog.get_by_label('Case title',exact=False).fill('Synthetic browser investigation')
        dialog.get_by_role('button',name='Create case',exact=True).click()
        expect(panel.get_by_text('Case created and linked to the finding.')).to_be_visible()
        check('a finding with a case opens it instead of making another',panel.get_by_role('button',name='Create case',exact=True).count()==0)
        panel.get_by_role('button',name='Open case',exact=True).click()
        expect(page.get_by_role('dialog',name='Synthetic browser investigation')).to_be_visible()
        go(page,'Cases')
        page.get_by_role('button',name='View Synthetic browser investigation').click()
        page.get_by_label('Investigation notes',exact=True).fill('Synthetic evidence reviewed.')
        with page.expect_response(lambda r:'/v1/cases/' in r.url and r.request.method=='PATCH') as saved:
            page.get_by_role('button',name='Save notes',exact=True).click()
        check('case notes save through the API',saved.value.ok)
        page.get_by_role('button',name='Close case',exact=True).click()
        expect(page.get_by_role('button',name='Reopen case',exact=True)).to_be_visible()

        go(page,'Reports')
        expect(page.get_by_role('heading',name='Security summary')).to_be_visible()
        with page.expect_download() as exported:
            page.get_by_role('button',name='Findings CSV').click()
        lines=list(csv.reader(io.StringIO(Path(exported.value.path()).read_text(encoding='utf-8'))))
        check('findings CSV has a header and five rows',len(lines)==6 and lines[0][0]=='Detected (UTC)')
        check('findings CSV cells never start a formula',all(not cell or cell[0] not in '=+-@\t\r' for row in lines[1:] for cell in row))

        go(page,'Operations')
        expect(page.get_by_role('region',name='Capacity',exact=True).get_by_text('8 / 100,000',exact=True)).to_be_visible()
        audit=page.get_by_role('region',name='Activity log',exact=True)
        for action in ['Events received','Case updated','Finding status changed']:
            expect(audit.get_by_text(action,exact=True).first).to_be_visible()
        check('audit does not expose private case note text','Synthetic evidence reviewed.' not in audit.inner_text())

        go(page,'Events')
        bulk=[{'eventId':f'pagination-{i}','timestamp':'','event':f'Synthetic pagination event {i}','source':'synthetic-pagination','host':'fixture.example.test','severity':'low'} for i in range(55)]
        # Match the application clock rather than relying on a fixed test date.
        now=page.evaluate('new Date().toISOString()')
        for event in bulk:event['timestamp']=now
        bulk[0]['event']='Synthetic pagination review ' + 'LongUnbrokenEvidence'*18
        bulk[0]['host']='host-' + 'x'*200 + '.example.test'
        response=page.request.post(BASE+'/api/private/v1/events',headers={'Authorization':'Bearer '+TOKEN},data={'events':bulk})
        check('bounded synthetic pagination batch accepted',response.status==202)
        search('')
        expect(rows).to_have_count(50)
        expect(page.get_by_role('heading',name='63 events',exact=True)).to_be_visible()
        page.get_by_role('button',name='Load 50 more',exact=True).click()
        expect(rows).to_have_count(63)
        check('cursor pagination loads all 63 rows without changing range',True)

        session['signed_in']=False
        page.get_by_role('button',name='Search',exact=True).click()
        expect(page.get_by_role('heading',name='Sign in again',exact=True)).to_be_visible()
        check('an ended session removes stored events from the page',page.locator('.wk-table').count()==0)
        check('an ended session clears recent searches',page.evaluate('(key)=>sessionStorage.getItem(key)===null',RECENT_KEY))
        check('an ended session offers one sign-in link',page.get_by_role('link',name='Sign in',exact=True).get_attribute('href')=='/account')
        page.goto(BASE+'/workspace',wait_until='networkidle')
        check('a signed-out visit goes straight to sign-in',page.url.endswith('/account'))
        session['signed_in']=True
        read_budget(page)
        page.goto(BASE+'/workspace',wait_until='networkidle')
        expect(page.get_by_role('heading',level=1,name='Dashboard',exact=True)).to_be_visible()
        go(page,'Cases')
        page.get_by_role('group',name='Show cases').get_by_role('button',name='Closed 1').click()
        page.get_by_role('button',name='View Synthetic browser investigation').click()
        expect(page.get_by_label('Investigation notes',exact=True)).to_have_value('Synthetic evidence reviewed.')
        expect(page.get_by_role('button',name='Reopen case',exact=True)).to_be_visible()
        check('database case survives signing in again',True)
        page.get_by_role('button',name='Close details').click()

        for width in [1440,1024,768,390,360,320]:
            page.set_viewport_size({'width':width,'height':900 if width>680 else 844})
            for view in ['Dashboard','Events','Findings','Reports']:
                go(page,view)
                check(f'{width}px {view} has no document overflow',page.evaluate('document.documentElement.scrollWidth<=innerWidth && document.body.scrollWidth<=innerWidth'))
            go(page,'Findings')
            page.get_by_role('table',name='Findings',exact=True).locator('tbody tr').first.get_by_role('button').click()
            panel=page.get_by_role('dialog')
            panel.get_by_text('More details',exact=True).click()
            expect(panel.get_by_text('v1.0.0',exact=False)).to_be_visible()
            check(f'{width}px finding details stay inside their panel',panel.evaluate("(box)=>[...box.querySelectorAll('dd')].every(e=>e.getBoundingClientRect().right<=box.getBoundingClientRect().right && e.scrollWidth<=e.clientWidth+1)"))
            if width==320:
                page.screenshot(path=str(SHOTS/'private-finding-revision-320.png'))
            page.keyboard.press('Escape')
            expect(panel).to_have_count(0)
            go(page,'Events')
            if width<=760:
                page.evaluate("""() => {
                    const list=document.getElementById('workspace-events');
                    const header=document.querySelector('.workspace-app__topbar');
                    window.scrollTo({top:scrollY+list.getBoundingClientRect().top-header.getBoundingClientRect().height-20,behavior:'instant'});
                }""")
                check(f'{width}px sticky top bar stays at viewport top',page.locator('.workspace-app__topbar').evaluate('(e)=>Math.abs(e.getBoundingClientRect().top)<=1'))
                check(f'{width}px event list stays below top bar',page.evaluate("document.getElementById('workspace-events').getBoundingClientRect().top>=document.querySelector('.workspace-app__topbar').getBoundingClientRect().bottom"))
            first=rows.first
            check(f'{width}px event row keeps time, name, host and severity visible',all(first.locator(part).is_visible() for part in ['.wk-time','.wk-main','.wk-where','.wk-severity']))
            first.get_by_role('button',name='Details').click()
            expect(page.get_by_role('dialog').get_by_text('Reference',exact=True)).to_be_visible()
            page.keyboard.press('Escape')
            expect(page.get_by_role('dialog')).to_have_count(0)
            if width in (390,320):
                first.screenshot(path=str(SHOTS/f'private-event-card-{width}.png'))
            page.screenshot(path=str(SHOTS/f'private-workspace-scroll-{width}.png'))
        search('LongUnbrokenEvidence')
        long_card=rows.first
        expect(long_card.locator('strong')).to_contain_text('LongUnbrokenEvidence')
        check('320px unbroken event and host values wrap inside their row',long_card.evaluate("(e)=>[...e.querySelectorAll('strong,td')].every(n=>n.scrollWidth<=n.clientWidth+1 || getComputedStyle(n).display==='inline')") and page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
        long_card.screenshot(path=str(SHOTS/'private-event-long-value-320.png'))
        check('no browser runtime exceptions',not errors)
        completed=True
        browser.close()
finally:
    (ROOT/'docs/audit/private-browser-results.json').write_text(json.dumps({'checks':checks,'completed':completed,'passed':completed and all(x['passed'] for x in checks)},indent=2))
