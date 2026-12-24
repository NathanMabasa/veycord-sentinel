"""Uptime page and alert bell with invented websites: every state, each role, keyboard use, axe rules and small screens.
The API is replaced by a fixture. tests/uptime-db.test.ts and tests/uptime-api.test.ts cover the real one.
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
SHOTS = Path(os.environ['VEYCORD_UPTIME_SHOTS']) if os.environ.get('VEYCORD_UPTIME_SHOTS') else None
checks = 0

def check(name, passed):
    global checks
    assert passed, name
    checks += 1

def ago(**parts):
    return (datetime.now(timezone.utc) - timedelta(**parts)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')

def site(number, host, state='up', ms=142, bad=(), first=0, checked=None, cert=70, outages=(), path='/'):
    days = [{'day': ago(days=back)[:10], 'checks': 288, 'downChecks': 9 if back in bad else 0} for back in range(29 - first, -1, -1)]
    return {'id': f'00000000-0000-4000-8000-0000000000{number:02d}', 'url': f'https://{host}{path}', 'host': host, 'state': state, 'createdAt': ago(days=40), 'lastCheckedAt': checked or ago(minutes=2),
            'lastMs': ms, 'certificateExpiresAt': ago(days=-cert, hours=-1), 'days': days, 'outages': list(outages)}

def example():
    now_down = {'startedAt': ago(minutes=24), 'endedAt': None, 'reason': 'timeout', 'status': None}
    before = {'startedAt': ago(days=6, hours=2), 'endedAt': ago(days=6, hours=1), 'reason': 'http_error', 'status': 503}
    monitors = [site(1, 'shop.example.test', 'down', None, bad=(0, 6), outages=[now_down, before]), site(2, 'www.example.test'), site(3, 'booking.example.test', cert=9, first=18, ms=388, path='/status'), site(4, 'old.example.test', checked=ago(hours=3))]
    alerts = [{'id': 'a1', 'monitorId': monitors[0]['id'], 'host': 'shop.example.test', 'kind': 'down', 'createdAt': ago(minutes=23), 'unread': True, 'outage': now_down, 'certificateExpiresAt': None, 'emailedAt': ago(minutes=22), 'emailCount': 2},
              {'id': 'a2', 'monitorId': monitors[2]['id'], 'host': 'booking.example.test', 'kind': 'certificate', 'createdAt': ago(days=2), 'unread': False, 'outage': None, 'certificateExpiresAt': monitors[2]['certificateExpiresAt'], 'emailedAt': None, 'emailCount': 0},
              {'id': 'a3', 'monitorId': monitors[0]['id'], 'host': 'shop.example.test', 'kind': 'up', 'createdAt': before['endedAt'], 'unread': False, 'outage': before, 'certificateExpiresAt': None, 'emailedAt': None, 'emailCount': 0}]
    return monitors, alerts

class Server:
    def __init__(self, enabled=True, empty=False):
        self.enabled, self.fail, self.calls, self.refuse = enabled, False, [], None
        self.monitors, self.alerts = ([], []) if empty else example()

    def handle(self, route):
        request, path = route.request, urlparse(route.request.url).path.removeprefix('/api/workspace/v1/uptime')
        def reply(body, status=200):
            route.fulfill(status=status, content_type='application/json', body=json.dumps(body))
        assert request.headers.get('x-veycord-workspace-id') == synthetic_session()['workspaceId'], 'every request names the chosen workspace'
        if self.fail:
            return reply({'error': {'code': 'UNAVAILABLE', 'message': 'Private storage is unavailable'}}, 503)
        if request.method == 'GET':
            return reply({'data': {'enabled': self.enabled, 'emailAlerts': True, 'monitors': self.monitors, 'alerts': self.alerts, 'unread': sum(item['unread'] for item in self.alerts)}})
        self.calls.append((request.method, path, request.post_data_json if request.post_data else None))
        if path == '/alerts/read':
            for item in self.alerts:
                item['unread'] = False
            return reply({'data': {'read': True}})
        if self.refuse:
            return reply({'error': {'code': 'ADDRESS_NOT_ALLOWED', 'message': self.refuse}}, 400)
        if request.method == 'DELETE':
            self.monitors = [item for item in self.monitors if item['id'] != path.split('/')[-1]]
            return reply({'data': {'removed': True}})
        self.monitors.append(site(9, urlparse(request.post_data_json['url']).hostname, 'waiting', None, first=30))
        reply({'data': {'id': self.monitors[-1]['id'], 'url': request.post_data_json['url']}}, 201)

errors = []
def visit(browser, server, role='admin', width=1440, page_name='Uptime'):
    context = browser.new_context(viewport={'width': width, 'height': 900}, reduced_motion='reduce')
    context.route('**/api/session/v1', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': synthetic_session(role)})))
    context.route('**/api/workspace/v1/**', lambda route: route.fulfill(status=503, content_type='application/json', body='{"error":{"code":"UNAVAILABLE","message":"Not part of this audit"}}'))
    context.route(re.compile(r'/api/workspace/v1/uptime'), server.handle)
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE + '/workspace', wait_until='networkidle')
    if page_name:
        if width < 760:
            page.get_by_role('button', name='Open navigation', exact=True).click()
        page.get_by_role('navigation', name='Main navigation').get_by_role('button', name=re.compile('^What you watch')).click()
        page.get_by_role('navigation', name='What you watch').get_by_role('button', name=re.compile('^' + page_name)).click()
        expect(page.get_by_role('heading', level=1, name=page_name, exact=True)).to_be_visible()
    return page

def inspect(page, name, width, area='.uptime'):
    wide = page.evaluate("width => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > width + 1).map(e => `${e.className || e.tagName} ${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)}`).slice(0, 4)", width)
    check(f'{name} fits {width}px: {wide}', page.evaluate('document.documentElement.scrollWidth') <= width)
    page.add_script_tag(path=str(ROOT / 'node_modules/axe-core/axe.min.js'))
    found = page.evaluate("""async area => (await axe.run(area, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary)])""", area)
    check(f'{name} at {width}px has no axe violations: {found}', not found)
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.evaluate("window.scrollTo({top: 0, behavior: 'instant'})")
        page.screenshot(path=str(SHOTS / f'{name}-{width}.png'), full_page=area == '.uptime')

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    for width in (1440, 1100, 390, 320):
        page = visit(browser, Server(), width=width)
        expect(page.get_by_role('heading', name='shop.example.test is down')).to_be_visible()
        expect(page.get_by_text('it did not answer within 10 seconds. Emailed 2 people', exact=False)).to_be_visible()
        inspect(page, 'uptime', width)
        page.get_by_role('button', name='Alerts, 1 new').click()
        expect(page.get_by_role('region', name='Alerts').get_by_text('shop.example.test went down')).to_be_visible()
        inspect(page, 'bell', width, '.alert-bell')
        box = page.locator('.alert-bell__list').bounding_box()
        check(f'the alert list stays on screen at {width}px', box['x'] >= 0 and box['x'] + box['width'] <= width)
        page.context.close()
        for name, server in (('empty', Server(empty=True)), ('off', Server(enabled=False, empty=True))):
            page = visit(browser, server, width=width)
            expect(page.get_by_role('heading', name='No websites yet' if name == 'empty' else 'Website checks are off')).to_be_visible()
            inspect(page, name, width)
            check('nothing can be added while checks are off', page.get_by_role('button', name='Add a website').count() == (name == 'empty'))
            page.context.close()

    server = Server(); page = visit(browser, server)
    check('the menu names how many websites are down', page.get_by_role('button', name='What you watch 1 needs attention', exact=True).count() == 1 and page.get_by_role('button', name='Uptime 1 down', exact=True).count() == 1)
    row = lambda name: page.locator('.uptime-site').filter(has_text=name)
    expect(row('booking.example.test')).to_contain_text('Certificate ends in 9 days')
    expect(row('old.example.test')).to_contain_text('Not checked')
    check('a website that stopped being checked is not shown as up', 'Up' not in row('old.example.test').locator('.devices-status').inner_text())
    check('a website with an outage is never rounded up to 100%', '99.' in row('shop.example.test').inner_text() and '100%' in row('www.example.test').inner_text())
    check('the 30 days are described in words', row('booking.example.test').get_by_role('img', name='12 of the last 30 days checked, 0 with an outage').count() == 1)

    # Adding: a bare name becomes a secure address, refusals keep the text, focus returns.
    page.get_by_role('button', name='Add a website').click()
    field = page.get_by_label('Website address')
    expect(field).to_be_focused()
    server.refuse = 'This website cannot be monitored: the address leads to a private or reserved network.'
    field.fill('new.example.test'); page.keyboard.press('Enter')
    expect(page.get_by_role('alert').filter(has_text='private or reserved network')).to_be_visible()
    check('a refused address stays in the field', field.input_value() == 'new.example.test')
    inspect(page, 'add', 1440, '.devices-dialog')
    server.refuse = None; page.get_by_role('button', name='Add website', exact=True).click()
    expect(row('new.example.test')).to_contain_text('First check soon')
    check('a bare name is sent as a secure address', server.calls[-1] == ('POST', '/monitors', {'url': 'https://new.example.test'}))
    expect(page.get_by_role('button', name='Add a website')).to_be_focused()
    page.get_by_role('button', name='Remove new.example.test').click()
    page.keyboard.press('Escape')
    expect(page.locator('.uptime dialog')).to_have_count(0)
    check('escape removes nothing', server.calls[-1][0] == 'POST')
    page.get_by_role('button', name='Remove new.example.test').click()
    page.get_by_role('button', name='Remove website', exact=True).click()
    expect(row('new.example.test')).to_have_count(0)

    # The bell: opening it marks alerts as read but still shows which were new.
    page.get_by_role('button', name='Alerts, 1 new').click()
    expect(page.get_by_role('button', name='Alerts', exact=True)).to_be_visible()
    check('opening the bell marks alerts as read', server.calls[-1][1] == '/alerts/read')
    expect(page.locator('.alert-bell__list .is-fresh')).to_have_count(1)
    page.keyboard.press('Escape')
    expect(page.locator('.alert-bell__list')).to_have_count(0)
    expect(page.get_by_role('button', name='Alerts', exact=True)).to_be_focused()
    page.context.close()

    page = visit(browser, Server(), page_name=None)
    page.get_by_role('button', name='Alerts, 1 new').click()
    page.get_by_role('button', name='Open Uptime').click()
    expect(page.get_by_role('heading', level=1, name='Uptime', exact=True)).to_be_visible()
    check('the bell works from other pages', True)
    page.context.close()

    for role in ('analyst', 'viewer'):
        page = visit(browser, Server(), role)
        expect(page.locator('.uptime-site')).to_have_count(4)
        check(f'{role} cannot change websites', page.get_by_role('button', name=re.compile('^(Remove|Add a website)')).count() == 0)
        page.context.close()

    server = Server(); server.fail = True; page = visit(browser, server)
    expect(page.get_by_text('Private storage is unavailable', exact=False)).to_be_visible()
    check('a failed load never looks like an empty list', page.get_by_text('No websites yet').count() == 0)
    page.context.close(); browser.close()
check(f'no page errors: {errors}', not errors)
print(f'Uptime audit passed: {checks} checks')
