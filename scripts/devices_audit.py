"""Device screens with invented data: every state, each role, keyboard use, axe rules and small screens.
The device API is replaced by a fixture. tests/endpoint-db.test.ts and tests/identity.test.ts cover the real one.
"""
import json, os, re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from audit_session import synthetic_session

ROOT = Path(__file__).resolve().parents[1]
BASE = os.environ.get('VEYCORD_APP_AUDIT_URL', 'http://127.0.0.1:5173')
if urlparse(BASE).hostname not in ['localhost', '127.0.0.1', '::1']:
    raise SystemExit('This fixture audit only runs against a local application')
SHOTS = Path(os.environ['VEYCORD_DEVICE_SHOTS']) if os.environ.get('VEYCORD_DEVICE_SHOTS') else None
CODE = 'vse_EXAMPLE-CODE-NOT-REAL-000000000000000000000'
checks = 0

def check(name, passed):
    global checks
    assert passed, name
    checks += 1

def ago(**parts):
    return (datetime.now(timezone.utc) - timedelta(**parts)).isoformat().replace('+00:00', 'Z')

def device(number, name, condition, seen, record, count=0, cause=None, version='macOS 27.2'):
    return {'id': f'00000000-0000-4000-8000-0000000000{number:02d}', 'hostName': name, 'platform': 'macos', 'osVersion': version, 'agentVersion': '5.24.1',
            'enrolledAt': ago(minutes=4), 'approvedAt': None if condition == 'waiting' else ago(days=2), 'revokedAt': ago(days=1) if condition == 'revoked' else None,
            'lastSeenAt': seen, 'lastRecordAt': record, 'recordsLastDay': count, 'droppedEvents': 0, 'condition': condition, 'cause': cause}

def fleet():
    return [device(1, 'ENG-MBP-03', 'waiting', ago(seconds=20), None), device(2, 'HR-MBP-17', 'no_records', ago(seconds=40), None, cause='full_disk_access'),
            device(3, 'OPS-MBP-02', 'quiet', ago(hours=2), ago(hours=2), 911), device(4, 'FIN-MBP-11', 'reporting', ago(seconds=12), ago(seconds=12), 3418),
            device(5, 'DES-IMAC-04', 'reporting', ago(seconds=31), ago(seconds=31), 2207, version='macOS 27.1'), device(6, 'OLD-MBP-01', 'revoked', ago(days=1), ago(days=1), version='macOS 26.4')]

def program(number, path, command, user='t.example'):
    return {'id': f'10000000-0000-4000-8000-{number:012d}', 'startedAt': ago(seconds=number * 20), 'receivedAt': ago(seconds=number * 20), 'pid': 100 + number, 'parentPid': 1, 'path': path,
            'commandLine': command, 'redacted': '[redacted]' in command, 'userName': user, 'signingId': None, 'codeDirectoryHash': None}

PROGRAMS = [program(1, '/usr/bin/curl', 'curl -H "Authorization: Bearer [redacted]" https://api.example.test'), program(2, '/usr/bin/git', 'git fetch origin'),
            program(3, '/private/tmp/\u202egnp.exe', '<img src=x onerror=window.injected=1>'), program(4, '/opt/tool', 'tool ' + 'argument ' * 60, 'root')]

class Server:
    def __init__(self, enabled=True, devices=None):
        self.enabled, self.devices, self.fresh, self.fail, self.posts, self.queries = enabled, fleet() if devices is None else devices, False, False, [], []

    def handle(self, route):
        request, url = route.request, urlparse(route.request.url)
        def reply(body, status=200):
            route.fulfill(status=status, content_type='application/json', body=json.dumps(body))
        path = url.path.removeprefix('/api/workspace/v1/endpoints')
        assert request.headers.get('x-veycord-workspace-id') == synthetic_session()['workspaceId'], 'every device request names the chosen workspace'
        if self.fail:
            return reply({'error': {'code': 'UNAVAILABLE', 'message': 'Private storage is unavailable'}}, 503)
        if request.method == 'GET' and not path:
            return reply({'data': {'enabled': self.enabled, 'endpoints': self.devices}})
        if request.method == 'GET':
            self.queries.append(url.query)
            older = 'cursor=' in url.query
            if path.split('/')[1] != self.devices[3]['id']:
                return reply({'data': [], 'page': {'nextCursor': None, 'from': ago(days=1), 'to': ago()}})
            return reply({'data': [program(50, '/bin/zsh', '-zsh')] if older else PROGRAMS, 'page': {'nextCursor': None if older else 'next', 'from': '2026-12-22T10:00:00.000Z', 'to': '2026-12-23T10:00:00.000Z'}})
        self.posts.append(path)
        if not self.fresh:
            return reply({'error': {'code': 'FRESH_MFA_REQUIRED', 'message': 'Confirm a current code'}}, 403)
        if path == '/enrolments':
            return reply({'data': {'code': CODE, 'expiresAt': (datetime.now(timezone.utc) + timedelta(minutes=58)).isoformat()}}, 201)
        target = next(item for item in self.devices if item['id'] == path.split('/')[1])
        approve = path.endswith('/approve')
        target.update({'condition': 'starting', 'approvedAt': ago(seconds=1)} if approve else {'condition': 'revoked', 'revokedAt': ago(seconds=1)})
        reply({'data': {'status': 'active' if approve else 'revoked'}})

    def verify(self, route):
        self.fresh = route.request.post_data_json['code'] == '123456'
        route.fulfill(status=200 if self.fresh else 401, content_type='application/json', body='{}')

errors = []
def visit(browser, server, role='admin', width=1440):
    context = browser.new_context(viewport={'width': width, 'height': 900}, reduced_motion='reduce')
    context.route('**/api/session/v1', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': synthetic_session(role)})))
    context.route('**/api/workspace/v1/**', lambda route: route.fulfill(status=503, content_type='application/json', body='{"error":{"code":"UNAVAILABLE","message":"Not part of this audit"}}'))
    context.route(re.compile(r'/api/workspace/v1/endpoints'), server.handle)
    context.route('**/api/auth/two-factor/verify-totp', server.verify)
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE + '/workspace', wait_until='networkidle')
    if width < 760:
        page.get_by_role('button', name='Open navigation', exact=True).click()
    page.get_by_role('navigation', name='Main navigation').get_by_role('button', name=re.compile('^What you watch')).click()
    page.get_by_role('navigation', name='What you watch').get_by_role('button', name=re.compile('^Devices')).click()
    expect(page.get_by_role('heading', level=1, name='Devices', exact=True)).to_be_visible()
    return page

def inspect(page, name, width):
    check(f'{name} fits {width}px', page.evaluate('document.documentElement.scrollWidth') <= width)
    page.add_script_tag(path=str(ROOT / 'node_modules/axe-core/axe.min.js'))
    found = page.evaluate("""async () => (await axe.run('.devices', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary)])""")
    check(f'{name} at {width}px has no axe violations: {found}', not found)
    if width < 760:
        small = page.evaluate("""() => [...document.querySelectorAll('.devices button, .devices a, .devices select')].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 24).map(e => e.textContent)""")
        check(f'{name} targets are at least 24px: {small}', not small)
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
        page.screenshot(path=str(SHOTS / f'{name}-{width}.png'), full_page=True)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width in (1440, 390, 320):
        page = visit(browser, Server(), width=width)
        expect(page.get_by_text('3 of 6 need you', exact=False)).to_be_visible()
        inspect(page, 'devices', width)
        page.get_by_role('button', name='Show the fix for HR-MBP-17').click()
        expect(page.get_by_role('heading', name='macOS is blocking osquery')).to_be_visible()
        check('focus moves to the new page heading', page.evaluate('document.activeElement.tagName') == 'H1')
        expect(page.get_by_text('An empty list does not mean the computer is safe.', exact=False)).to_be_visible()
        inspect(page, 'no-records', width)
        page.get_by_role('button', name='All devices').click()
        page.get_by_role('button', name='FIN-MBP-11', exact=True).click()
        expect(page.get_by_text('[hidden]', exact=True)).to_be_visible()
        inspect(page, 'activity', width)
        page.get_by_role('button', name='All devices').click()
        page.get_by_role('button', name='Add a device').click()
        inspect(page, 'add-device', width)
        page.context.close()
        page = visit(browser, Server(enabled=False, devices=[]), width=width)
        expect(page.get_by_role('heading', name='Device collection is switched off')).to_be_visible()
        expect(page.get_by_role('button', name='Add a device')).to_have_count(0)
        inspect(page, 'switched-off', width)
        page.context.close()

    # Activity: device text is shown, never run, and characters that disguise a file name are spelled out.
    server = Server(); page = visit(browser, server)
    check('the menu names how many devices need someone', page.get_by_role('button', name=re.compile(r'^Devices\s+3 need attention$')).count() == 1)
    page.get_by_role('button', name='FIN-MBP-11', exact=True).click()
    expect(page.get_by_text('<img src=x onerror=window.injected=1>', exact=True)).to_be_visible()
    check('markup from a device does not run', page.evaluate('window.injected') is None)
    check('hidden direction marks are visible', '\\u{202e}' in page.locator('.devices-table').inner_text() and '\u202e' not in page.locator('.devices-table').inner_text())
    page.get_by_role('button', name='Show older').click()
    expect(page.locator('.devices-table tbody tr')).to_have_count(5)
    check('the next page repeats the exact range', 'cursor=next' in server.queries[-1] and 'from=2026-12-22T10' in server.queries[-1] and 'to=2026-12-23T10' in server.queries[-1])
    expect(page.get_by_role('button', name='Show older')).to_have_count(0)

    # Revoking by keyboard: a cancel changes nothing, a wrong code changes nothing, the right code revokes.
    revoke = page.get_by_role('button', name='Revoke device', exact=True)
    revoke.focus(); page.keyboard.press('Enter')
    dialog = page.get_by_role('dialog')
    expect(dialog).to_contain_text('Revoke FIN-MBP-11?')
    page.keyboard.press('Escape'); expect(dialog).to_have_count(0)
    check('cancelling sends nothing', server.posts == [])
    check('focus returns to the button', page.evaluate('document.activeElement.textContent') == 'Revoke device')
    page.keyboard.press('Enter'); dialog.get_by_role('button', name='Revoke device').click()
    code = dialog.get_by_label('Current authenticator code'); expect(code).to_be_focused()
    code.fill('000000'); page.keyboard.press('Enter')
    expect(dialog).to_contain_text('That code was not accepted')
    check('a wrong code changes nothing', server.devices[3]['condition'] == 'reporting')
    code.fill('123456'); page.keyboard.press('Enter'); expect(dialog).to_have_count(0)
    expect(page.locator('.devices-status')).to_have_text('Revoked'); expect(revoke).to_have_count(0)
    check('focus moves to the heading after a change', page.evaluate('document.activeElement.tagName') == 'H1')
    page.get_by_role('button', name='All devices').click(); check('focus moves to the list heading', page.evaluate('document.activeElement.textContent') == 'Devices')
    page.context.close()

    # A device names itself, so a copied name is pointed out even when its case or spacing differs.
    copy = fleet(); copy[0]['hostName'] = 'fin-mbp-11 '; copy[4].update({'condition': 'no_records', 'cause': 'daily_limit'})
    server = Server(devices=copy); page = visit(browser, server)
    page.get_by_role('button', name='Approve fin-mbp-11').click()
    expect(page.get_by_role('dialog')).to_contain_text('Another device already uses this name'); expect(page.get_by_role('dialog')).to_contain_text('00000000')
    page.keyboard.press('Escape'); check('the question can be dismissed', server.posts == [])
    page.get_by_role('button', name='Show why for DES-IMAC-04').click()
    expect(page.get_by_role('heading', name='The daily limit was reached')).to_be_visible(); expect(page.get_by_text('Full Disk Access', exact=False)).to_have_count(0)
    page.context.close()

    # Adding: one-time code, then the new computer appears and is approved without a second code.
    server = Server(devices=[]); page = visit(browser, server)
    page.get_by_role('button', name='Add a device').click()
    page.get_by_role('button', name='Create code').click()
    page.get_by_label('Current authenticator code').fill('123456'); page.keyboard.press('Enter')
    expect(page.get_by_text(CODE, exact=True)).to_be_visible()
    if SHOTS: page.screenshot(path=str(SHOTS / 'code-1440.png'), full_page=True)
    server.devices.append(device(1, 'ENG-MBP-03', 'waiting', ago(seconds=2), None))
    page.get_by_role('button', name='Approve', exact=True).click(timeout=20000)
    expect(page.get_by_text(CODE, exact=True)).to_be_visible()
    expect(page.get_by_role('dialog')).to_contain_text('Approve ENG-MBP-03?'); check('nothing is approved before the question is answered', len(server.posts) == 2)
    if SHOTS: page.screenshot(path=str(SHOTS / 'approve-1440.png'))
    page.get_by_role('dialog').get_by_role('button', name='Approve').click()
    expect(page.get_by_role('button', name='Open device')).to_be_visible()
    check('a fresh check is not asked for twice', page.get_by_role('dialog').count() == 0 and server.posts[-1].endswith('/approve') and len(server.posts) == 3)
    page.get_by_role('button', name='All devices').click()
    check('the code is gone after leaving the page', CODE not in page.content())

    # A failed refresh keeps the list and says so; a first load that fails never looks like an empty list.
    copied = Server(enabled=False); off = visit(browser, copied)
    expect(off.get_by_text('stop the receiver on the server', exact=False)).to_be_visible(); off.context.close()
    server.fail = True
    expect(page.locator('.devices-problem')).to_contain_text('Showing the list from', timeout=20000)
    expect(page.get_by_text('ENG-MBP-03', exact=True)).to_be_visible()
    page.context.close()
    server = Server(); server.fail = True; page = visit(browser, server)
    expect(page.get_by_role('heading', name='Devices could not be loaded')).to_be_visible()
    check('a failure is not shown as no devices', page.get_by_text('No devices yet').count() == 0)
    page.context.close()

    for role in ('analyst', 'viewer'):
        server = Server(); page = visit(browser, server, role)
        for name in ('Add a device', 'Approve ENG-MBP-03', 'Refuse ENG-MBP-03'):
            check(f'{role} is not offered {name}', page.get_by_role('button', name=name).count() == 0)
        page.get_by_role('button', name='FIN-MBP-11', exact=True).click()
        if role == 'viewer': expect(page.get_by_text('only analysts and administrators can read them', exact=False)).to_be_visible()
        else: expect(page.locator('.devices-table tbody tr')).to_have_count(4)
        check(f'{role} cannot revoke', page.get_by_role('button', name='Revoke device').count() == 0)
        check('a viewer never asks for activity', bool(server.queries) == (role == 'analyst'))
        page.context.close()
    browser.close()
check(f'no page errors: {errors}', not errors)
print(json.dumps({'passed': True, 'checks': checks}))
