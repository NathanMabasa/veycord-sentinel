"""The dashboard, lists and side details with invented data: quiet, busy and broken days, each role, keyboard use, axe rules and small screens.
The API is replaced by a fixture. tests/private-api.test.ts and tests/postgres.test.ts cover the real one.
"""
import json, os, re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright, expect
from audit_session import synthetic_session

ROOT = Path(__file__).resolve().parents[1]
BASE = os.environ.get('VEYCORD_APP_AUDIT_URL', 'http://127.0.0.1:5173')
if urlparse(BASE).hostname not in ['localhost', '127.0.0.1', '::1']:
    raise SystemExit('This fixture audit only runs against a local application')
SHOTS = Path(os.environ['VEYCORD_WORKSPACE_SHOTS']) if os.environ.get('VEYCORD_WORKSPACE_SHOTS') else None
# The browser's clock is held here, so "today" and "yesterday" never depend on when the audit runs.
NOW = datetime(2026, 11, 18, 12, 20, tzinfo=timezone.utc)
ZONE = 'Africa/Johannesburg'
checks, errors = 0, []

def check(name, passed):
    global checks
    assert passed, name
    checks += 1

def stamp(at):
    return at.isoformat(timespec='milliseconds').replace('+00:00', 'Z')

def ago(**parts):
    return stamp(NOW - timedelta(**parts))

def key(number):
    return f'00000000-0000-4000-8000-{number:012d}'

HOSTILE = '<img src=x onerror="window.hacked=1">'

def finding(number, rule, name, severity, host, source, reason, status='new', technique='T1110', **age):
    return {'id': key(number), 'ruleId': rule, 'ruleVersion': '1.0.0', 'name': name, 'severity': severity, 'techniqueId': technique, 'reason': reason, 'evidence': ['user: thandi@example.test', 'srcIp: 203.0.113.9'],
            'eventId': f'synthetic-{number}', 'timestamp': ago(**age), 'host': host, 'source': source, 'status': status}

def event(number, name, source, host, severity='low', outcome='success', user=None, ip=None, raw=None, **age):
    return {'id': key(500 + number), 'eventId': f'synthetic-{number}', 'timestamp': ago(**age), 'receivedAt': ago(**age), 'event': name, 'source': source, 'host': host, 'severity': severity, 'outcome': outcome,
            **({'user': user} if user else {}), **({'srcIp': ip} if ip else {}), **({'raw': raw, 'attributes': {'route': '/login', 'attempts': 14}} if raw else {})}

EVENTS = [event(1, 'Order paid', 'online-shop', 'shop.example.test', seconds=40), event(2, 'User signed in', 'office-login', 'sso.example.test', user='lerato@example.test', ip='198.51.100.20', minutes=1),
          event(3, 'Failed sign-in', 'online-shop', 'shop.example.test', 'medium', 'failure', 'thandi@example.test', '203.0.113.9', HOSTILE, minutes=6), event(4, 'Backup finished', 'accounts-server', 'db-01.example.test', minutes=22),
          event(5, 'Password changed', 'office-login', 'sso.example.test', user='sipho@example.test', minutes=48), event(6, 'File shared outside the company', 'office-files', 'files.example.test', 'medium', user='lerato@example.test', hours=2),
          event(7, 'Failed sign-in', 'online-shop', 'shop.example.test', 'medium', 'failure', 'thandi@example.test', '203.0.113.9', hours=21)]
CASE = {'id': key(80), 'title': 'Review: Repeated failed sign-ins', 'note': 'Asked the account owner.', 'status': 'open', 'disposition': 'undetermined', 'assigneeId': None, 'assigneeName': None, 'version': 1, 'findingId': key(1), 'createdAt': ago(hours=20), 'updatedAt': ago(hours=3)}

def monitor(number, host, state='up', ms=142):
    outage = [{'startedAt': ago(minutes=24), 'endedAt': None, 'reason': 'timeout', 'status': None}] if state == 'down' else []
    return {'id': key(number), 'url': f'https://{host}/', 'host': host, 'state': state, 'createdAt': ago(days=40), 'lastCheckedAt': ago(minutes=2), 'lastMs': ms, 'certificateExpiresAt': ago(days=-70),
            'days': [{'day': ago(days=back)[:10], 'checks': 288, 'downChecks': 5 if state == 'down' and back in (0, 12) else 0} for back in range(29, -1, -1)], 'outages': outage}

def device(number, name, condition):
    return {'id': key(number), 'hostName': name, 'platform': 'macos', 'osVersion': 'macOS 27.2', 'agentVersion': '5.24.1', 'enrolledAt': ago(days=2), 'approvedAt': None if condition == 'waiting' else ago(days=2), 'revokedAt': None,
            'lastSeenAt': ago(seconds=20), 'lastRecordAt': ago(seconds=20), 'recordsLastDay': 911, 'droppedEvents': 0, 'condition': condition, 'cause': None}

class Server:
    def __init__(self, day='busy'):
        self.hold, self.held, self.colleague, self.unloaded = False, [], None, 0
        self.day, self.queries, self.broken, self.signed_out = day, [], set(), False
        self.stored, self.work, self.waiting, self.alerts, self.level, self.weekly = 0, 0, [], [], 'medium', True
        busy = day == 'busy'
        self.findings = [finding(3, 'VC-WEB-004', 'Many refused requests', 'low', 'www.example.test', 'website', '12 refused requests in ten minutes.', technique='T1078', hours=9),
                         finding(1, 'VC-008', 'Repeated failed sign-ins', 'high', 'shop.example.test', 'online-shop', '14 failed sign-ins for one account in 6 minutes, then one that worked.', minutes=40),
                         finding(2, 'VC-001', 'Unusual script on a computer', 'medium', 'fin-laptop.example.test', 'office-computers', 'A script ran with its contents hidden.', technique='T1059.001', hours=5),
                         finding(4, 'VC-008', 'Repeated failed sign-ins', 'high', 'shop.example.test', 'online-shop', '9 failed sign-ins.', 'resolved', days=3)] if busy else []
        self.cases = [dict(CASE)] if busy else []
        self.keys = [] if day == 'empty' else [app_key(51, 'online-shop'), app_key(52, 'office-login'), app_key(53, 'old-website', days=6), app_key(54, 'office-login', days=40)]
        self.events = [] if day == 'empty' else [dict(item) for item in EVENTS]
        self.audit = [{'id': key(90 + number), 'occurredAt': ago(hours=number), 'action': action, 'actor': 'user', 'resourceId': key(70 + number), 'details': {'actorId': who, **details}} for number, (action, who, details) in enumerate([('limits.updated', 'user-1', {'findingEmails': 'off', 'previous': 'medium'}), ('case.updated', 'user-gone', {})])] if busy else []
        self.latest = None if day == 'empty' else ago(days=2) if day == 'silent' else ago(seconds=40)
        self.hours = [0] * 24 if day in ('silent', 'empty') else [38, 41, 36, 30, 22, 14, 9, 7, 6, 8, 11, 19, 33, 52, 88, 61, 58, 64, 70, 66, 59, 71, 63, 47]
        self.monitors = [] if day == 'empty' else [monitor(21, 'shop.example.test', 'down' if busy else 'up'), monitor(22, 'www.example.test')]
        self.devices = [] if day == 'empty' else [device(31, 'FIN-MBP-11', 'reporting')]

    def reply(self, route, data, status=200, **more):
        route.fulfill(status=status, content_type='application/json', body=json.dumps({'data': data, **more} if status < 400 else {'error': data}))

    def version(self):
        return f'5a5a5a5a.{self.stored}.{self.work}'

    def news(self, events=0, work=0):
        self.stored, self.work = self.stored + events, self.work + work
        waiting, self.waiting = self.waiting, []
        for route in waiting:
            self.handle(route)

    def handle(self, route):
        request, url = route.request, urlparse(route.request.url)
        path = url.path.removeprefix('/api/workspace/v1')
        query = {name: values[0] for name, values in parse_qs(url.query).items()}
        assert request.headers.get('x-veycord-workspace-id') == synthetic_session()['workspaceId'], 'every request names the chosen workspace'
        if self.signed_out:
            return self.reply(route, {'code': 'AUTH_REQUIRED', 'message': 'Sign in'}, 401)
        if path in self.broken:
            return self.reply(route, {'code': 'UNAVAILABLE', 'message': 'Private storage is unavailable'}, 503)
        if path == '/live':
            assert request.headers.get('x-veycord-background') == '1', 'a waiting screen never keeps a sign-in alive'
            return self.waiting.append(route) if query.get('since') == self.version() else self.reply(route, {'version': self.version(), 'events': self.stored, 'work': self.work})
        if path == '/sources' and request.method == 'POST':
            self.keys.insert(0, app_key(60 + len(self.keys), request.post_data_json['source']))
            return self.reply(route, {**self.keys[0], 'token': 'synthetic-token'}, 201)
        if path.startswith('/sources/') and request.method == 'DELETE':
            next(item for item in self.keys if item['id'] == path.split('/')[2])['revokedAt'] = ago()
            return self.reply(route, {'revoked': True})
        if path == '/finding-alerts' and request.method == 'PATCH':
            sent = request.post_data_json
            self.level, self.weekly = sent.get('level', self.level), sent.get('weekly', self.weekly)
            return self.reply(route, sent)
        if path == '/finding-alerts/read':
            self.alerts = []  # The server sends the newest thirty, so a read one can drop off the list.
            return self.reply(route, {'read': True})
        if self.hold and path == '/events':
            return self.held.append(route)
        if self.colleague and request.method == 'PATCH':
            self.cases[0].update(self.colleague, version=2)
            self.colleague = None
            return self.reply(route, {'code': 'CASE_CONFLICT', 'message': 'This case changed'}, 409)
        if request.method == 'PATCH':
            kind, item_id = path.split('/')[1:3]
            item = next(item for item in (self.findings if kind == 'findings' else self.cases) if item['id'] == item_id)
            item.update({name: value for name, value in request.post_data_json.items() if name != 'version'})
            if 'assigneeId' in request.post_data_json:
                item['assigneeName'] = {'person-2': 'Andile Dube'}.get(item['assigneeId'])
            return self.reply(route, item)
        if path == '/cases' and request.method == 'POST':
            self.cases.append({**CASE, 'id': key(81), **request.post_data_json})
            return self.reply(route, self.cases[-1], 201)
        if path in ('/events', '/event-counts'):
            self.queries.append((path, query))
            wanted = [item for item in self.events if query.get('q', '').lower() in json.dumps(item, ensure_ascii=False).lower() and query.get('source', item['source']) == item['source'] and query.get('severity', item['severity']) == item['severity'] and query['from'] <= item['timestamp'] <= query['to']]
            if path == '/events':
                return self.reply(route, wanted, page={'nextCursor': None, 'from': query['from'], 'to': query['to'], 'live': self.version()})
            start, end = (datetime.fromisoformat(query[name].replace('Z', '+00:00')) for name in ('from', 'to'))
            whole = not {'q', 'source', 'severity'} & set(query) and len(wanted) == len(self.events) and self.events
            counts = self.hours if whole else [0] * 24
            for item in [] if whole else wanted:
                place = (datetime.fromisoformat(item['timestamp'].replace('Z', '+00:00')) - start) / (end - start)
                counts[min(23, int(place * 24))] += 1
            return self.reply(route, {'from': query['from'], 'to': query['to'], 'total': sum(counts), 'buckets': [{'timestamp': stamp(start + (end - start) * index / 24), 'count': count} for index, count in enumerate(counts)]})
        fixed = {'/summary': {'eventCount': 0 if self.day == 'empty' else 21040, 'findingCount': len(self.findings) + self.unloaded, 'openCaseCount': len(self.cases), 'latestEventAt': self.latest, 'storage': {'percent': 42, 'refusedAt': None}}, '/findings': self.findings, '/cases': self.cases, '/audit': self.audit, '/members': [{'id': 'user-1', 'name': 'Thandi Synthetic', 'role': 'admin'}, {'id': 'person-2', 'name': 'Andile Dube', 'role': 'analyst'}],
            '/rules': [{'id': 'VC-008', 'name': 'Repeated failed sign-ins', 'severity': 'high', 'techniqueId': 'T1110'}, {'id': 'VC-001', 'name': 'Unusual script', 'severity': 'medium', 'techniqueId': 'T1059.001'}, {'id': 'VC-009', 'name': 'New service', 'severity': 'medium', 'techniqueId': 'T1543.003'}],
            '/operations': {'limits': {'maxEvents': 1000000, 'maxEventBytes': 2000000000, 'maxCases': 1000, 'maxAuditEntries': 200000, 'retentionDays': 30}, 'usage': {'eventCount': 21040, 'eventBytes': 9000000, 'caseCount': 1, 'auditCount': 40}, 'retention': {'cutoff': ago(days=30), 'eligibleEvents': 0, 'heldEvents': 0}},
            '/source-health': {'enabled': True, 'windowHours': 24, 'sources': [] if self.day == 'empty' else [{'source': 'online-shop', 'eventsLast24Hours': 0 if self.day == 'silent' else 804, 'lastReceivedAt': None if self.day == 'silent' else self.latest, 'lastEventAt': None if self.day == 'silent' else self.latest, 'credentialStatus': 'active', 'credentialExpiresAt': ago(days=-60)},
                {'source': 'office-login', 'eventsLast24Hours': 0 if self.day == 'silent' else 169, 'lastReceivedAt': None if self.day == 'silent' else self.latest, 'lastEventAt': None if self.day == 'silent' else self.latest, 'credentialStatus': 'active', 'credentialExpiresAt': ago(days=-60)}] + ([{'source': 'old-website', 'eventsLast24Hours': 0, 'lastReceivedAt': None, 'lastEventAt': None, 'credentialStatus': 'expired', 'credentialExpiresAt': ago(days=6)}] if self.day == 'busy' else [])},
            '/sources': {'enabled': True, 'sources': self.keys},
            '/analytics': {'from': ago(hours=24), 'to': ago(), 'buckets': [{'timestamp': ago(hours=24 - hour), 'count': count} for hour, count in enumerate(self.hours)], 'findingTimes': [{'timestamp': item['timestamp'], 'severity': item['severity'], 'count': 1} for item in self.findings], 'sources': [{'source': 'online-shop', 'count': 804}, {'source': 'office-login', 'count': 169}] if sum(self.hours) else [], 'severities': []},
            '/attack-origins': {'windowDays': 7, 'lookupConfigured': True, 'signInScope': 'workspace', 'countries': [{'country': 'NL', 'sourceEvents': 14, 'signInFailures': 22}, {'country': 'BR', 'sourceEvents': 9, 'signInFailures': 0}], 'other': {'sourceEvents': 2, 'signInFailures': 0, 'countries': 1}, 'unknown': {'sourceEvents': 0, 'signInFailures': 0}},
            '/endpoints': {'enabled': True, 'endpoints': self.devices}, '/uptime': {'enabled': True, 'emailAlerts': True, 'monitors': self.monitors, 'alerts': [], 'unread': 0},
            '/detection-settings': {'failedSignInThreshold': 5}, '/finding-alerts': {'emailAlerts': True, 'level': self.level, 'weekly': self.weekly, 'alerts': self.alerts, 'unread': sum(item['unread'] for item in self.alerts)},
            '/ai': {'connected': True, 'enabled': True, 'limits': {'person': 25, 'workspace': 50}, 'today': {'person': 0, 'workspace': 0}, 'week': {'requests': 0, 'hidden': 0, 'removed': 0, 'answers': 0, 'falseEvidence': 0, 'unsafe': 0}, 'recent': []}}
        if path in fixed:
            return self.reply(route, fixed[path], page={'nextCursor': None})
        self.reply(route, {'code': 'UNAVAILABLE', 'message': 'Not part of this audit'}, 503)

def app_key(number, source, **expires):
    return {'id': key(number), 'source': source, 'createdAt': ago(days=30), 'expiresAt': ago(**(expires or {'days': -60})), 'revokedAt': None}

def visit(browser, server, role='admin', width=1440, height=1000, hurry=False):
    context = browser.new_context(viewport={'width': width, 'height': height}, reduced_motion='reduce', timezone_id=ZONE, locale='en-GB', has_touch=width < 600)
    context.route('**/api/session/v1', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': synthetic_session(role)})))
    context.route('**/api/workspace/v1/**', server.handle)
    context.route('**/api/auth/two-factor/verify-totp', lambda route: route.fulfill(status=200, content_type='application/json', body='{}'))
    page = context.new_page()
    page.clock.set_fixed_time(NOW)
    if hurry:  # The gaps between refreshes pass sixty times as fast. Time limits on requests stay as they are. Set after the clock, which replaces both.
        page.add_init_script("for (const name of ['setTimeout', 'setInterval']) { const real = window[name]; window[name] = (run, wait, ...rest) => real(run, (wait > 15000 && wait <= 30000) || wait >= 300000 ? wait / 60 : wait, ...rest) }")
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE + '/workspace')
    expect(page.get_by_role('navigation', name='Main navigation', include_hidden=True)).to_have_count(1, timeout=20000)
    return context, page

def listed(server):
    # The chart asks separately, in any order, so the last request of all may be an older one from the chart.
    return [query for path, query in server.queries if path == '/events'][-1]

def go(page, name):
    menu = page.get_by_role('button', name='Open navigation')
    expect(menu.or_(page.get_by_role('navigation', name='Main navigation')).first).to_be_visible()  # Either, once the page is drawn.
    if menu.is_visible():
        menu.click()
    page.get_by_role('navigation', name='Main navigation').get_by_role('button', name=re.compile('^' + name)).click()

def inspect(page, name, width, full=True):
    page.add_script_tag(path=str(ROOT / 'node_modules/axe-core/axe.min.js'))
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / f'{name}-{width}.png'), full_page=full)
    # The top bar stays in place while a page scrolls, so a button half under it would count as too small.
    page.evaluate('scrollTo(0, 0)')
    found = page.evaluate("""async () => (await axe.run('.workspace-app', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary)])""")
    check(f'{name} at {width}px has no axe violations: {found}', not found)
    check(f'{name} at {width}px does not scroll sideways', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    if width == 1024:
        # Tablets and small windows, where the menu is still beside the page.
        wide = []
        for size in range(620, 1181, 40):
            page.set_viewport_size({'width': size, 'height': 800})
            if page.evaluate('document.documentElement.scrollWidth > innerWidth'):
                wide.append(size)
            if SHOTS and size == 780:
                page.screenshot(path=str(SHOTS / f'{name}-780.png'), full_page=full)
        page.set_viewport_size({'width': 1024, 'height': 800})
        page.wait_for_function("!document.querySelector('.wk-panel') || document.querySelector('.wk-panel').matches(':modal')")
        check(f'{name} never scrolls sideways between 620px and 1180px: {wide}', not wide)

def close(page):
    page.get_by_role('button', name='Close details').click()
    expect(page.get_by_role('dialog')).to_have_count(0)

with sync_playwright() as play:
    browser = play.chromium.launch()
    for width, height in [(1440, 1000), (1024, 800), (390, 844), (320, 700)]:
        server = Server()
        context, page = visit(browser, server, width=width, height=height)
        expect(page.get_by_role('heading', name=re.compile('^Two things need you today'))).to_be_visible()
        counts = page.get_by_role('list', name='Workspace counts')
        check('the counts match the data', counts.inner_text().replace('\n', ' ') == '973 events in 24 hours 3 findings open 1 website down 1 case in progress')
        check('other charts wait behind one click', not page.get_by_role('list', name='Findings per day').is_visible())
        page.get_by_text('More charts', exact=True).click()
        check('the severity ring adds up', page.get_by_role('list', name='Open findings by severity').inner_text().split() == ['High', '1', 'Medium', '1', 'Low', '1'])
        check('findings per day in words', page.get_by_role('list', name='Findings per day').locator('.sr-only').all_inner_texts()[-1].endswith('1 high, 1 medium, 1 low'))
        check('a quiet app is named beside the busy ones', page.get_by_role('list', name='Events per app in the last 24 hours').inner_text().split('\n') == ['online-shop', '804', 'office-login', '169', 'old-website', 'Key expired'])
        check('attempts per country', page.get_by_role('list', name=re.compile('^Attempts per country')).inner_text().split('\n') == ['Netherlands', '36', 'Brazil', '9'])
        inspect(page, 'dashboard', width)
        page.get_by_role('button', name='Review the first one').click()
        panel = page.get_by_role('dialog', name='Repeated failed sign-ins')
        expect(panel).to_be_visible()
        check('the keyboard starts in the details', page.evaluate("document.activeElement.id") == 'wk-panel-title')
        inspect(page, 'finding', width, full=False)
        modal = page.evaluate("document.querySelector('.wk-panel').matches(':modal')")
        check('details sit beside the list only when there is room', modal == (width < 1180))
        panel.get_by_role('button', name='Resolve', exact=True).click()
        expect(panel.get_by_text('Resolved: Repeated failed sign-ins.')).to_be_visible()
        expect(panel.get_by_role('button', name='Reopen')).to_be_visible()
        panel.get_by_role('button', name='Reopen').click()
        expect(panel.get_by_role('button', name='Start investigating')).to_be_visible()
        panel.get_by_role('button', name='Explain with AI').click()
        expect(page.get_by_role('heading', level=1)).to_be_visible()
        check('no hidden details freeze the next page', page.evaluate("!document.querySelector(':modal')"))
        go(page, 'Findings')
        expect(panel).to_be_visible()
        page.keyboard.press('Escape')
        expect(page.get_by_role('dialog')).to_have_count(0)
        check('the keyboard returns to the row', page.evaluate("document.activeElement.dataset.row") == key(1))
        rows = page.get_by_role('table', name='Findings').locator('tbody tr')
        check('open findings, most serious first', [row.split()[0] for row in rows.all_inner_texts()] == ['High', 'Medium', 'Low'])
        inspect(page, 'findings', width)
        go(page, 'Events')
        expect(page.get_by_role('heading', name='973 events')).to_be_visible()
        inspect(page, 'events', width)
        page.get_by_role('button', name='Filter', exact=True).click()
        page.get_by_label('Severity').select_option('medium')
        expect(page.get_by_role('heading', name='3 events', exact=True)).to_be_visible()
        check('the chart and the list ask the same question', {name: value for name, value in server.queries[-1][1].items() if name != 'limit'} == {name: value for name, value in server.queries[-2][1].items() if name != 'limit'})
        page.get_by_role('button', name='Remove filter: Medium severity').click()
        expect(page.get_by_role('heading', name='973 events')).to_be_visible()
        page.get_by_role('button', name='Details Failed sign-in').first.click()
        expect(page.get_by_role('dialog')).to_contain_text(HOSTILE)
        check('hostile text stays text', page.evaluate('window.hacked === undefined'))
        inspect(page, 'event', width, full=False)
        page.get_by_role('dialog').get_by_role('button', name='203.0.113.9').click()
        expect(page.get_by_role('heading', name='2 events', exact=True)).to_be_visible()
        check('choosing a value searches for it', page.get_by_role('combobox', name='Search events').input_value() == '203.0.113.9' and page.get_by_role('dialog').count() == 0)
        inspect(page, 'search', width)
        go(page, 'Cases')
        page.get_by_role('button', name='View Review: Repeated failed sign-ins').click()
        page.get_by_label('Investigation notes').fill('It was not them.')
        expect(page.get_by_text('Not saved yet.')).to_be_visible()
        page.get_by_role('button', name='Save notes').click()
        expect(page.get_by_text('Case notes saved.')).to_be_visible()
        person = page.get_by_label('Assigned to')
        expect(person.get_by_role('option', name='Andile Dube')).to_be_attached()
        page.get_by_label('Investigation notes').fill('Half a sentence')
        person.select_option('person-2')
        expect(page.get_by_text('Assigned to Andile Dube.')).to_be_visible()
        page.get_by_label('Outcome').select_option('benign')
        expect(page.get_by_text('Outcome saved: harmless.')).to_be_visible()
        check('assigning a case keeps the notes someone is writing', page.get_by_label('Investigation notes').input_value() == 'Half a sentence' and server.cases[0]['note'] == 'It was not them.')
        inspect(page, 'case', width, full=False)
        page.get_by_label('Investigation notes').fill('It was not them.')
        close(page)
        inspect(page, 'cases', width)
        go(page, 'Uptime')
        expect(page.get_by_role('heading', level=1, name='Uptime')).to_be_visible()
        inspect(page, 'uptime', width)
        go(page, 'Sources')
        expect(page.get_by_role('table', name='Apps and tools that send events')).to_be_visible()
        inspect(page, 'sources', width)
        go(page, 'Devices')
        expect(page.get_by_role('heading', level=1, name='Devices')).to_be_visible()
        inspect(page, 'devices', width)
        go(page, 'Attack map')
        inspect(page, 'coverage', width)
        go(page, 'Reports')
        check('the report names the workspace', page.locator('.report__head').inner_text().count('Synthetic workspace') == 1)
        inspect(page, 'reports', width)
        menu = page.get_by_role('button', name='Open navigation')
        if menu.is_visible():
            menu.click()
        page.get_by_role('button', name='Settings', exact=True).click()
        inspect(page, 'settings', width)
        go(page, 'Operations')
        expect(page.get_by_role('heading', name='Capacity')).to_be_visible()
        expect(page.get_by_text('Finding emails turned off')).to_be_visible()
        expect(page.get_by_text('Thandi Synthetic')).to_be_visible()
        check('the activity log names people and never shows an identifier', page.get_by_text('Someone not in the team list').is_visible() and 'user-1' not in page.locator('main').inner_text() and key(70) not in page.locator('main').inner_text())
        inspect(page, 'operations', width)
        context.close()

    # Picking an hour opens exactly that hour, by mouse and by keyboard.
    server = Server()
    context, page = visit(browser, server)
    page.locator('.wk-chart__slot').nth(14).click()
    expect(page.get_by_role('heading', level=1, name='Events')).to_be_visible()
    expect(page.get_by_role('button', name=re.compile('^Remove filter'))).to_have_count(1)
    picked = listed(server)
    check('one bar is one hour', (picked['from'], picked['to']) == (ago(hours=10), stamp(NOW - timedelta(hours=9, milliseconds=1))))
    go(page, 'Dashboard')
    page.get_by_text('Show as a list').click()
    page.get_by_role('list', name='Events in the last 24 hours, as a list').get_by_role('button').last.click()
    expect(page.get_by_role('heading', level=1, name='Events')).to_be_visible()
    context.close()

    server = Server()
    context, page = visit(browser, server)
    page.get_by_text('More charts', exact=True).click()
    page.get_by_role('button', name='office-login', exact=True).click()
    expect(page.get_by_role('heading', level=1, name='Events')).to_be_visible()
    expect(page.get_by_role('heading', name='2 events', exact=True)).to_be_visible()
    check('choosing an app shows only its events', listed(server).get('source') == 'office-login')
    menu = page.get_by_role('navigation', name='Main navigation')
    check('every page is one click away', [' '.join(name.split()) for name in menu.get_by_role('button').all_inner_texts()] == ['Dashboard', 'Attack map', 'Events', 'Devices', 'Uptime 1 down', 'Sources', 'Findings', 'Cases', 'Review a URL', 'Reports', 'Veycord AI', 'AI Firewall', 'Operations'])
    context.close()

    # Every page has its own address: reload, Back, Forward and a link from an email all work.
    context, page = visit(browser, Server())
    title = lambda name: expect(page.get_by_role('heading', level=1, name=name, exact=True)).to_be_visible(timeout=20000)
    go(page, 'Events'); title('Events')
    go(page, 'Attack map'); title('Attack map')
    page.reload(); title('Attack map')
    check('the open page shows in the menu after a reload', page.get_by_role('navigation', name='Main navigation').get_by_role('button', name='Attack map').get_attribute('aria-current') == 'page')
    page.go_back(); title('Events')
    page.go_back(); title('Dashboard')
    page.go_forward(); title('Events')
    page.goto(BASE + '/workspace#findings'); title('Findings')
    page.goto(BASE + '/workspace#no-such-page'); title('Dashboard')
    context.close()
    context, page = visit(browser, Server(), 'viewer')
    page.goto(BASE + '/workspace#operations')
    expect(page.get_by_role('heading', level=1, name='Dashboard', exact=True)).to_be_visible(timeout=20000)
    check('an address does not open a page the role may not see', page.get_by_role('heading', name='Capacity').count() == 0)
    context.close()

    # Leaving through a link asks first while a note is unsaved.
    context, page = visit(browser, Server())
    go(page, 'Cases')
    page.get_by_role('button', name='View Review: Repeated failed sign-ins').click()
    page.get_by_label('Investigation notes').press_sequentially('Not saved')
    asked = []
    page.once('dialog', lambda dialog: (asked.append(dialog.message), dialog.dismiss()))
    page.get_by_role('link', name='Account settings').click(no_wait_after=True)
    page.wait_for_timeout(500)
    check(f'an unsaved note is not lost without a question: {asked}', asked == ['Leave without saving your case notes?'] and page.url.endswith('/workspace#cases') and 'Not saved' in page.get_by_label('Investigation notes').input_value())
    context.close()

    # Back out of the workspace asks too, and staying keeps the page, its address and the note.
    context, page = visit(browser, Server())
    page.goto(BASE + '/no-such-page')
    page.get_by_role('link', name='Open your workspace').click()
    go(page, 'Cases')
    page.get_by_role('button', name='View Review: Repeated failed sign-ins').click()
    page.get_by_label('Investigation notes').press_sequentially('Not saved')
    page.go_back()
    expect(page.get_by_role('heading', level=1, name='Dashboard', exact=True)).to_be_visible()
    asked = []
    page.once('dialog', lambda dialog: (asked.append(dialog.message), dialog.dismiss()))
    page.go_back()
    page.wait_for_timeout(300)
    check(f'Back asks before a note is lost: {asked}', asked == ['Leave without saving your case notes?'] and page.url.endswith('/workspace'))
    go(page, 'Cases')
    page.get_by_role('button', name='View Review: Repeated failed sign-ins').click()
    check('staying keeps the note', 'Not saved' in page.get_by_label('Investigation notes').input_value())
    page.once('dialog', lambda dialog: dialog.accept())
    page.go_back(); page.go_back()
    expect(page.get_by_role('link', name='Open your workspace')).to_be_visible()
    context.close()

    # Quick choices add up, typed text counts, and a number on the dashboard opens the events it counted.
    server = Server()
    server.events = [event(9, 'Odd sign-in', 'online-shop', 'shop.example.test', user='eve\u202egpj', minutes=2)] + server.events
    context, page = visit(browser, server)
    go(page, 'Events')
    page.get_by_role('button', name='Filter', exact=True).click()
    page.get_by_role('combobox', name='Search events').fill('sign-in')
    server.hold = True
    page.locator('#wk-filters').get_by_label('App').select_option('online-shop')
    page.get_by_label('Severity').select_option('medium')
    page.wait_for_timeout(200)
    asked = parse_qs(urlparse(server.held[-1].request.url).query)
    check('two quick choices and typed text are all sent', [asked.get(name) for name in ('source', 'severity', 'q')] == [['online-shop'], ['medium'], ['sign-in']])
    server.hold = False
    server.handle(server.held[-1])
    expect(page.get_by_role('button', name=re.compile('^Remove filter'))).to_have_count(2)
    go(page, 'Dashboard')
    page.get_by_role('button', name='events in 24 hours').click()
    expect(page.get_by_role('button', name=re.compile('^Remove filter'))).to_have_count(0)
    expect(page.get_by_role('combobox', name='Search events')).to_have_value('')
    check('the dashboard number opens an unfiltered day', not {'q', 'source', 'severity'} & set(listed(server)))
    page.get_by_role('button', name='Details Odd sign-in').click()
    page.get_by_role('dialog').get_by_role('button', name='eve').click()
    expect(page.get_by_role('dialog')).to_have_count(0)
    expect(page.get_by_role('table', name='Matching events, newest first').locator('tbody tr')).to_have_count(1)
    check('a name with a hidden mark is searched as it was stored', listed(server)['q'] == 'eve\u202egpj')

    # Two people on one case: nothing is overwritten without being shown first.
    go(page, 'Cases')
    page.get_by_role('button', name='View Review: Repeated failed sign-ins').click()
    page.get_by_label('Investigation notes').fill('Mine.')
    server.colleague = {'note': 'Written by a colleague.'}
    page.get_by_role('button', name='Save notes').click()
    expect(page.get_by_text('Someone else changed this case first')).to_be_visible()
    expect(page.get_by_text('Written by a colleague.')).to_be_visible()
    check('my text is kept', page.get_by_label('Investigation notes').input_value() == 'Mine.')
    page.get_by_role('button', name='Use theirs instead').click()
    check('their text can be taken over', page.get_by_label('Investigation notes').input_value() == 'Written by a colleague.')
    context.close()

    # A calm screen must be earned: silence, failed checks and an empty workspace never read as "all clear".
    for day, headline in [('calm', 'Nothing needs you today. Last event: 14:19.'), ('silent', 'It has gone quiet.')]:
        for width in [1440, 390]:
            context, page = visit(browser, Server(day), width=width)
            expect(page.get_by_role('heading', name=re.compile('^' + headline))).to_be_visible()
            inspect(page, day, width)
            context.close()
    server = Server('calm')
    server.broken = {'/uptime'}
    context, page = visit(browser, server)
    expect(page.get_by_role('heading', name=re.compile('^Nothing needs you in what could be checked. Your websites could not be checked'))).to_be_visible()
    server.broken = {'/source-health'}
    page.get_by_role('button', name='Refresh').click()
    expect(page.get_by_role('heading', name=re.compile('^Nothing needs you in what could be checked. Your apps'))).to_be_visible()
    server.broken = {'/analytics', '/endpoints'}
    page.get_by_role('button', name='Refresh').click()
    page.get_by_text('More charts', exact=True).click()
    expect(page.get_by_text('Findings could not be counted. Refresh to try again.')).to_be_visible()
    check('a failed count is never drawn as zero', page.get_by_text('No findings in the last 7 days.').count() == 0)
    server.broken = {'/event-counts'}
    go(page, 'Events')
    expect(page.get_by_text('The chart could not be drawn.')).to_be_visible()
    check('the list works without the chart', page.get_by_role('table', name='Matching events, newest first').is_visible())
    server.signed_out = True
    page.get_by_role('button', name='Search', exact=True).click()
    expect(page.get_by_role('heading', name='Sign in again')).to_be_visible()
    check('nothing private stays after the session ends', page.get_by_text('shop.example.test').count() == 0)
    context.close()

    # One failed request must not take away what is already on the screen, and a refused one must take away all of it.
    server = Server()
    server.unloaded = 40
    context, page = visit(browser, server)
    expect(page.get_by_role('button', name='Review the first one')).to_be_visible()
    server.broken = {'/audit'}
    page.get_by_role('button', name='Refresh').click()
    page.wait_for_timeout(500)
    go(page, 'Operations')
    expect(page.get_by_text('The log could not be refreshed, so newer entries may be missing.')).to_be_visible()
    check('an activity log that could not be refreshed keeps its entries and says so', page.get_by_text('Finding emails turned off').is_visible())
    go(page, 'Dashboard')
    server.broken = {'/summary', '/findings', '/operations', '/audit'}
    page.get_by_role('button', name='Refresh').click()
    page.wait_for_timeout(500)
    go(page, 'Findings')
    expect(page.get_by_role('table', name='Findings').locator('strong').get_by_text('Unusual script on a computer')).to_be_visible()
    expect(page.get_by_text('Showing 4 of 44 findings')).to_be_visible()
    check('a list that stops early says so', True)
    server.signed_out = True
    go(page, 'Uptime')
    page.wait_for_timeout(500)
    go(page, 'Findings')
    expect(page.get_by_role('heading', name='Sign in again')).to_be_visible()
    check('a refused background check clears every list', page.get_by_text('Unusual script on a computer').count() == 0)
    context.close()

    # Nothing is clicked or reloaded here until the news is on the screen.
    for width, height in [(1440, 900), (320, 700)]:
        server = Server()
        context, page = visit(browser, server, width=width, height=height)
        go(page, 'Events')
        expect(page.get_by_role('table', name='Matching events, newest first')).to_be_visible()
        check('nothing is called new before anything arrives', page.get_by_text('since you opened this list').count() == 0)
        server.news(events=3)
        expect(page.get_by_text('3 new events since you opened this list.')).to_be_visible(timeout=15000)
        inspect(page, 'events-arrived', width, full=False)
        page.get_by_role('button', name='Show them').click()
        expect(page.get_by_text('since you opened this list')).to_have_count(0)
        server.findings.insert(0, finding(5, 'VC-006', 'Audit log cleared', 'high', 'db-01.example.test', 'accounts-server', 'A log was cleared.', technique='T1070.001', minutes=1))
        alert = {'id': key(61), 'ruleId': 'VC-006', 'name': 'Audit log cleared', 'severity': 'high', 'source': 'accounts-server', 'firstSeenAt': ago(minutes=1), 'count': 2, 'lastSeenAt': ago(seconds=30), 'unread': True, 'emailedAt': ago(seconds=20), 'emailCount': 2}
        server.alerts = [alert]
        server.news(events=1, work=1)
        page.get_by_role('button', name='Alerts, 1 new').click(timeout=15000)
        bell = page.get_by_role('region', name='Alerts', exact=True)
        expect(page.get_by_role('button', name='Alerts', exact=True)).to_be_visible()
        expect(bell.get_by_text('High: Audit log cleared')).to_be_visible()
        expect(bell.get_by_text('accounts-server, 2 findings. Emailed to 2 administrators.')).to_be_visible()
        inspect(page, 'alerts-open', width, full=False)
        bell.get_by_role('button', name='Open Findings').click()
        expect(page.get_by_role('button', name='Review Audit log cleared')).to_be_visible(timeout=15000)
        expect(page.get_by_role('button', name='Alerts', exact=True)).to_be_visible()
        if width == 1440:
            page.get_by_role('button', name='Settings', exact=True).click()
            page.get_by_label('Email administrators about findings').select_option('high')
            expect(page.get_by_text('Saved.')).to_be_visible()
            check('the email setting is saved', server.level == 'high')
            weekly = page.get_by_role('switch', name='Weekly summary for administrators'); weekly.click()
            expect(weekly).to_have_attribute('aria-checked', 'false')
            check('the weekly summary can be turned off by itself', server.weekly is False and server.level == 'high')
            inspect(page, 'settings-alerts', width)
            page.get_by_role('switch', name='Live updates').click()
            server.findings.insert(0, finding(6, 'VC-005', 'Unapproved scheduled task creation', 'medium', 'db-01.example.test', 'accounts-server', 'A task was created.', minutes=1))
            server.alerts = [{**alert, 'id': key(62), 'name': 'Unapproved scheduled task creation', 'lastSeenAt': ago(seconds=5), 'unread': True}]
            server.news(work=1)
            expect(page.get_by_role('button', name='Alerts, 1 new')).to_be_visible(timeout=20000)
            go(page, 'Findings')
            check('with live updates off, only the bell changes by itself', page.get_by_role('button', name='Review Unapproved scheduled task creation').count() == 0)
        server.signed_out = True
        server.news(work=1)
        expect(page.get_by_role('heading', name='Sign in again')).to_be_visible(timeout=20000)
        context.close()

    server = Server()
    context, page = visit(browser, server, hurry=True)
    go(page, 'Cases')
    page.get_by_role('button', name=re.compile('Repeated failed sign-ins')).first.click()
    page.get_by_label('Investigation notes').fill('Half a sentence')
    server.cases = [{**CASE, 'id': key(82), 'title': 'A newer case'}]
    server.news(work=1)
    expect(page.get_by_role('button', name='View A newer case')).to_be_visible(timeout=30000)
    check('news never takes away a note someone is writing', page.get_by_label('Investigation notes').input_value() == 'Half a sentence')
    context.close()
    server = Server()
    context, page = visit(browser, server, hurry=True)
    go(page, 'Findings')
    expect(page.get_by_role('button', name='Review Unusual script on a computer')).to_be_visible()
    server.broken = {'/findings'}
    server.findings.insert(0, finding(7, 'VC-006', 'Audit log cleared', 'high', 'db-01.example.test', 'accounts-server', 'A log was cleared.', minutes=1))
    with page.expect_response(lambda response: response.url.endswith('/findings') and response.status == 503):
        server.news(work=1)
    server.broken = set()
    expect(page.get_by_role('button', name='Review Audit log cleared')).to_be_visible(timeout=30000)
    check('a failed live read is tried again without more news', True)
    context.close()
    server = Server('quiet')
    context, page = visit(browser, server, hurry=True)
    expect(page.get_by_text('Nothing needs you today.')).to_be_visible()
    server.day, server.latest, server.hours = 'silent', ago(days=2), [0] * 24
    expect(page.get_by_text('It has gone quiet.')).to_be_visible(timeout=30000)
    check('silence shows on an open dashboard', True)
    context.close()

    # Connected apps are managed where they are listed. A question names its app, so the wrong one is never ended.
    server = Server()
    context, page = visit(browser, server)
    go(page, 'Sources')
    panel = page.get_by_role('region', name='Connections and keys')
    expect(panel.get_by_role('button', name='Disconnect online-shop')).to_be_visible()
    check('an expired key an app has replaced is history', panel.get_by_role('button', name=re.compile('office-login$')).count() == 2)
    panel.get_by_role('button', name='Disconnect online-shop').click()
    expect(panel.get_by_role('heading', name='Disconnect online-shop?')).to_be_visible()
    panel.get_by_role('button', name='Replace key for office-login').click()
    check('replacing one key closes the question about another', panel.get_by_role('heading', name=re.compile('^Disconnect')).count() == 0)
    panel.get_by_label('Current authenticator code').fill('123456')
    panel.get_by_role('button', name='Create replacement key').click()
    expect(panel.get_by_label('One-time source key')).to_have_value('synthetic-token')
    panel.get_by_role('button', name='I updated the app, end the old key').click()
    panel.get_by_label('Current authenticator code').fill('123456')
    panel.get_by_role('button', name='End this key', exact=True).click()
    expect(panel.get_by_text('The old key has ended.')).to_be_visible()
    panel.get_by_role('button', name='I saved it').click()
    check('the replacement still works', [item['source'] for item in server.keys if not item['revokedAt']].count('office-login') == 2)
    panel.get_by_role('button', name='Disconnect old-website').click()
    panel.get_by_label('Current authenticator code').fill('123456')
    panel.get_by_role('button', name='Disconnect', exact=True).last.click()
    expect(panel.get_by_text('old-website is disconnected.')).to_be_visible()
    check('an app with an expired key can be removed', panel.get_by_role('button', name='Disconnect old-website').count() == 0 and next(item for item in server.keys if item['source'] == 'old-website')['revokedAt'])
    page.get_by_role('button', name='Create a key', exact=True).click()
    page.get_by_label('Name of the app').fill('My Shop')
    check('an app name becomes a safe name the browser accepts', page.get_by_label('Name of the app').input_value() == 'my-shop' and page.get_by_label('Name of the app').evaluate('field => field.checkValidity() && !new RegExp("^(?:" + field.pattern + ")$", "v").test("a b")'))
    page.locator('.source-create').get_by_role('button', name='Cancel').click()
    context.close()
    context, page = visit(browser, Server(), 'viewer')
    go(page, 'Sources')
    expect(page.get_by_role('table', name='Apps and tools that send events')).to_be_visible()
    check('a viewer is not offered keys', page.get_by_role('region', name='Connections and keys').count() == 0)
    context.close()

    context, page = visit(browser, Server('empty'), 'viewer')
    expect(page.get_by_role('heading', name=re.compile('^Nothing is connected yet'))).to_be_visible()
    check('a viewer is not asked to connect anything', page.get_by_role('button', name='Connect an app').count() == 0)
    context.close()
    context, page = visit(browser, Server(), 'viewer')
    page.get_by_role('button', name='Review the first one').click()
    check('a viewer cannot change a finding', page.get_by_role('button', name='Resolve', exact=True).is_disabled() and page.get_by_role('button', name='Open case').is_enabled())
    page.keyboard.press('Escape')
    page.get_by_role('button', name='Review Unusual script on a computer').click()
    check('a viewer cannot make a case', page.get_by_role('button', name='Create case').is_disabled())
    context.close()
    browser.close()

check(f'no page errors: {errors}', not errors)
print(f'Workspace audit passed: {checks} checks')
