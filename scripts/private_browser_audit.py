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
def track_reads(request):
    if '/api/workspace/v1/' in request.url and request.method=='GET': READS.append(time.monotonic())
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
        expect(page.get_by_role('heading',level=1,name='Overview',exact=True)).to_be_visible()
        check('a signed-in person reaches the workspace without entering a key',page.locator('input[type=password]').count()==0)
        check('operator token never reaches browser storage or the page',token_not_stored(page) and TOKEN not in page.content())
        counts=page.get_by_role('region',name='Workspace counts')
        expect(counts.get_by_role('button',name='Events in the last 24 hours: 0. View events.')).to_be_visible()

        go(page,'Events')
        page.get_by_role('button',name='Add sample events').click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(8)
        expect(page.locator('.private-workspace__message.is-success')).to_contain_text('8 accepted')
        page.get_by_role('button',name='Details',exact=True).first.click()
        expect(page.get_by_role('dialog').filter(has=page.get_by_role('heading',name='Normalized attributes'))).to_be_visible()
        page.get_by_role('button',name='Close event details').click()
        page.get_by_label('Search event, host, or source',exact=True).fill('PowerShell')
        read_budget(page,2)
        page.get_by_role('button',name='Apply filters',exact=True).click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(1)
        page.get_by_label('Search event, host, or source',exact=True).fill('')
        read_budget(page,2)
        page.get_by_role('button',name='Apply filters',exact=True).click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(8)
        for hours in [1,24,168,720]:
            page.get_by_label('Time range',exact=True).select_option(str(hours))
            read_budget(page,2)
            with page.expect_response(lambda r:'/v1/events?' in r.url and r.request.method=='GET') as ranged:
                page.get_by_role('button',name='Apply filters',exact=True).click()
            params=parse_qs(urlparse(ranged.value.url).query)
            elapsed=(datetime.fromisoformat(params['to'][0].replace('Z','+00:00'))-datetime.fromisoformat(params['from'][0].replace('Z','+00:00'))).total_seconds()
            check(f'event time range {hours}h is sent as bounded API timestamps',ranged.value.status==200 and elapsed==hours*3600)
        page.get_by_label('Time range',exact=True).select_option('24')
        read_budget(page,2)
        page.get_by_role('button',name='Apply filters',exact=True).click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(8)

        go(page,'Overview')
        expect(counts.get_by_role('button',name='Events in the last 24 hours: 8. View events.')).to_be_visible()
        activity=page.get_by_role('region',name='Events per hour',exact=True)
        activity.get_by_text('Hourly counts (UTC)',exact=True).click()
        hourly=activity.get_by_role('list',name='Hourly event counts, timestamps in UTC',exact=True)
        expect(hourly.locator('li')).to_have_count(24)
        check('hourly analytics sums to 8 accepted records',sum(int(x.split()[0].replace(',','')) for x in hourly.locator('li span').all_text_contents())==8)
        review=page.get_by_role('region',name='Needs review',exact=True)
        expect(review.get_by_role('list',name='Most serious findings')).to_be_visible()
        page.screenshot(path=str(SHOTS/'private-workspace-overview-1440.png'),full_page=True)
        page.get_by_label('Search events',exact=True).fill('PowerShell')
        page.get_by_label('Search events',exact=True).press('Enter')
        expect(page.get_by_role('heading',level=1,name='Events',exact=True)).to_be_visible()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(1)
        check('recent searches stay in this tab, scoped, and never in localStorage',page.evaluate("(key)=>(sessionStorage.getItem(key)||'').includes('PowerShell') && !JSON.stringify(localStorage).includes('PowerShell')",RECENT_KEY))
        go(page,'Overview')
        latest=page.locator('section[aria-labelledby="siem-stream-title"]')
        expect(latest.locator('tbody tr')).to_have_count(8)
        check('overview latest events ignore the Events view search',True)
        go(page,'Events')
        page.get_by_label('Search event, host, or source',exact=True).fill('')
        read_budget(page,2)
        page.get_by_role('button',name='Apply filters',exact=True).click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(8)

        go(page,'Findings')
        check('a result message stays on the page where the action happened',page.locator('.private-workspace__message.is-success').count()==0)
        cards=page.locator('.private-workspace__finding')
        expect(cards).to_have_count(5)
        check('all five stored findings display evaluated rule revision',page.locator('.private-workspace__finding').get_by_text('v1.0.0',exact=False).count()==5)
        with page.expect_response(lambda r:'/v1/findings/' in r.url and r.request.method=='PATCH') as triaged:
            cards.first.get_by_role('button',name='Start investigating').click()
        check('triage saves through the API',triaged.value.ok)
        with page.expect_response(lambda r:'/v1/findings/' in r.url and r.request.method=='PATCH'):
            cards.first.get_by_role('button',name='Resolve').click()
        expect(page.locator('.private-workspace__finding')).to_have_count(4)
        page.get_by_role('group',name='Show findings').get_by_role('button',name='Resolved 1').click()
        expect(page.locator('.private-workspace__finding')).to_have_count(1)
        page.get_by_role('button',name='Reopen').click()
        page.get_by_role('group',name='Show findings').get_by_role('button',name='Open 5').click()
        expect(page.locator('.private-workspace__finding')).to_have_count(5)

        page.get_by_role('button',name='Create case',exact=True).first.click()
        dialog=page.get_by_role('dialog',name='Create a case',exact=True)
        dialog.get_by_label('Case title',exact=False).fill('Synthetic browser investigation')
        dialog.get_by_role('button',name='Create case',exact=True).click()
        go(page,'Cases')
        expect(page.get_by_role('heading',name='Synthetic browser investigation',exact=True)).to_be_visible()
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
        rows=list(csv.reader(io.StringIO(Path(exported.value.path()).read_text(encoding='utf-8'))))
        check('findings CSV has a header and five rows',len(rows)==6 and rows[0][0]=='Detected (UTC)')
        check('findings CSV cells never start a formula',all(not cell or cell[0] not in '=+-@\t\r' for row in rows[1:] for cell in row))

        go(page,'Operations')
        expect(page.get_by_role('region',name='Capacity',exact=True).get_by_text('8 / 100,000',exact=True)).to_be_visible()
        audit=page.get_by_role('region',name='Recent audit activity',exact=True)
        for action in ['Events ingested','Case updated','Finding triaged']:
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
        read_budget(page)
        page.get_by_role('button',name='Apply filters',exact=True).click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(50)
        page.get_by_role('button',name='Load next 50 events',exact=True).click()
        expect(page.locator('.private-workspace__table tbody tr')).to_have_count(63)
        check('cursor pagination loads all 63 rows without changing range',True)

        session['signed_in']=False
        page.get_by_role('button',name='Apply filters',exact=True).click()
        expect(page.get_by_role('heading',name='Sign in again',exact=True)).to_be_visible()
        check('an ended session removes stored events from the page',page.locator('.private-workspace__table').count()==0)
        check('an ended session clears recent searches',page.evaluate('(key)=>sessionStorage.getItem(key)===null',RECENT_KEY))
        check('an ended session offers one sign-in link',page.get_by_role('link',name='Sign in',exact=True).get_attribute('href')=='/account')
        page.goto(BASE+'/workspace',wait_until='networkidle')
        check('a signed-out visit goes straight to sign-in',page.url.endswith('/account'))
        session['signed_in']=True
        read_budget(page)
        page.goto(BASE+'/workspace',wait_until='networkidle')
        expect(page.get_by_role('heading',level=1,name='Overview',exact=True)).to_be_visible()
        go(page,'Cases')
        expect(page.get_by_label('Investigation notes',exact=True)).to_have_value('Synthetic evidence reviewed.')
        expect(page.get_by_role('button',name='Reopen case',exact=True)).to_be_visible()
        check('database case survives signing in again',True)

        for width in [1440,1024,768,390,360,320]:
            page.set_viewport_size({'width':width,'height':900 if width>680 else 844})
            for view in ['Overview','Events','Findings','Reports']:
                go(page,view)
                check(f'{width}px {view} has no document overflow',page.evaluate('document.documentElement.scrollWidth<=innerWidth && document.body.scrollWidth<=innerWidth'))
            go(page,'Findings')
            finding_card=page.locator('.private-workspace__finding').first
            check(f'{width}px finding revision stays inside its card',finding_card.evaluate("(card)=>[...card.querySelectorAll('dd')].every(e=>e.getBoundingClientRect().right<=card.getBoundingClientRect().right && e.scrollWidth<=e.clientWidth+1)"))
            if width==320:
                finding_card.screenshot(path=str(SHOTS/'private-finding-revision-320.png'))
            go(page,'Events')
            if width<=760:
                page.evaluate("""() => {
                    const section=document.getElementById('private-events-title');
                    const header=document.querySelector('.workspace-app__topbar');
                    window.scrollTo({top:scrollY+section.getBoundingClientRect().top-header.getBoundingClientRect().height-20,behavior:'instant'});
                }""")
                check(f'{width}px sticky top bar stays at viewport top',page.locator('.workspace-app__topbar').evaluate('(e)=>Math.abs(e.getBoundingClientRect().top)<=1'))
                check(f'{width}px event heading stays below top bar',page.evaluate("document.getElementById('private-events-title').getBoundingClientRect().top>=document.querySelector('.workspace-app__topbar').getBoundingClientRect().bottom"))
            if width<=680:
                events=page.get_by_role('list',name='Stored events',exact=True)
                expect(events).to_be_visible()
                card=events.locator('li').first
                check(f'{width}px event card keeps its metadata visible',all(card.get_by_text(label,exact=True).is_visible() for label in ['Source','Host','Severity']))
                card.get_by_role('button',name='Details',exact=False).click()
                expect(page.get_by_role('dialog').filter(has=page.get_by_role('heading',name='Normalized attributes'))).to_be_visible()
                page.get_by_role('button',name='Close event details').click()
                if width in (390,320):
                    card.screenshot(path=str(SHOTS/f'private-event-card-{width}.png'))
            else:
                table=page.get_by_role('region',name='Stored event table',exact=True)
                expect(table).to_be_visible()
                check(f'{width}px event table keeps all six columns',table.evaluate("(box)=>box.querySelector('tbody tr').cells.length===6"))
            page.screenshot(path=str(SHOTS/f'private-workspace-scroll-{width}.png'))
        page.get_by_label('Search event, host, or source',exact=True).fill('LongUnbrokenEvidence')
        read_budget(page,2)
        page.get_by_role('button',name='Apply filters',exact=True).click()
        long_card=page.get_by_role('list',name='Stored events',exact=True).locator('li').first
        expect(long_card.get_by_role('heading')).to_contain_text('LongUnbrokenEvidence')
        check('320px unbroken event and host values wrap inside their card',long_card.evaluate("(e)=>[...e.querySelectorAll('h3,dd')].every(n=>n.scrollWidth<=n.clientWidth+1)"))
        long_card.screenshot(path=str(SHOTS/'private-event-long-value-320.png'))
        check('no browser runtime exceptions',not errors)
        completed=True
        browser.close()
finally:
    (ROOT/'docs/audit/private-browser-results.json').write_text(json.dumps({'checks':checks,'completed':completed,'passed':completed and all(x['passed'] for x in checks)},indent=2))
