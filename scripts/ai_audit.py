"""Veycord AI and AI Firewall pages with invented answers: on and off, each role, blocked answers, hostile text, axe rules and small screens.
The API is replaced by a fixture. tests/ai-db.test.ts and tests/ai-firewall.test.ts cover the real one.
"""
import json, os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from audit_session import synthetic_session

ROOT = Path(__file__).resolve().parents[1]
BASE = os.environ.get('VEYCORD_APP_AUDIT_URL', 'http://127.0.0.1:5173')
if urlparse(BASE).hostname not in ['localhost', '127.0.0.1', '::1']:
    raise SystemExit('This fixture audit only runs against a local application')
SHOTS = Path(os.environ['VEYCORD_AI_SHOTS']) if os.environ.get('VEYCORD_AI_SHOTS') else None
checks, errors = 0, []

def check(name, passed):
    global checks
    assert passed, name
    checks += 1

def ago(**parts):
    return (datetime.now(timezone.utc) - timedelta(**parts)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')

ID = '00000000-0000-4000-8000-0000000000%02d'
HOSTILE = '<img src=x onerror="window.hacked=1"> [click](https://bad.example)'
FINDING = {'id': ID % 1, 'ruleId': 'VC-001', 'ruleVersion': 1, 'name': 'Repeated failed sign-ins', 'severity': 'high', 'techniqueId': 'T1110', 'reason': '14 failed sign-ins for one account in 6 minutes, then one that worked.', 'evidence': ['user: thandi@example.test'], 'eventId': 'synthetic-1', 'timestamp': ago(minutes=40), 'host': 'web-01', 'source': 'online-shop', 'status': 'new'}
CASE = {'id': ID % 2, 'title': 'Review: Repeated failed sign-ins', 'note': 'Asked the account owner.', 'status': 'open', 'disposition': 'undetermined', 'assigneeId': None, 'assigneeName': None, 'version': 1, 'findingId': ID % 1, 'createdAt': ago(hours=1), 'updatedAt': ago(minutes=20)}
EXPLAIN = {'answer': {'lead': 'Someone tried to sign in to thandi@example.test 14 times and then got in.',
    'what': [{'text': '203.0.113.9 failed to sign in 14 times on online-shop.', 'evidence': [1]}, {'text': 'The next attempt from the same address worked.', 'evidence': [2]}],
    'why': [{'text': 'Many failures followed by a success can mean that a password was guessed.', 'evidence': [1, 2]}],
    'next': ['Ask thandi@example.test whether this was them.', 'If it was not, change the password and sign the account out everywhere.']},
    'evidence': [{'number': 1, 'title': 'auth.login.failure (14 times)', 'detail': 'online-shop, thandi@example.test, 203.0.113.9', 'at': ago(minutes=46)}, {'number': 2, 'title': 'auth.login.success', 'detail': 'online-shop, thandi@example.test, 203.0.113.9', 'at': ago(minutes=40)}, {'number': 3, 'title': 'Same address, last 30 days', 'detail': '15 events, 1 account, 1 app', 'at': None}], 'at': ago(minutes=1)}
BRIEFING = {'answer': {'lead': 'Start with the sign-ins on online-shop. The booking website was also down for part of the night.',
    'what': [{'text': 'An account on online-shop had many failed sign-ins and then one that worked.', 'evidence': [1]}, {'text': 'booking.example.test went down and came back.', 'evidence': [2]}],
    'why': [], 'next': ['Open the sign-in finding first.', 'Ask your hosting provider about the outage.']},
    'evidence': [{'number': 1, 'title': 'Repeated failed sign-ins', 'detail': 'online-shop', 'at': ago(minutes=40), 'item': {'kind': 'finding', 'id': ID % 1}}, {'number': 2, 'title': 'booking.example.test', 'detail': '', 'at': ago(hours=6), 'item': {'kind': 'outage', 'id': ID % 3}}], 'at': ago(minutes=1)}

class Server:
    def __init__(self, enabled=True, connected=True):
        self.enabled, self.connected, self.calls, self.refuse, self.answer = enabled, connected, [], None, EXPLAIN

    def handle(self, route):
        request, path = route.request, urlparse(route.request.url).path.removeprefix('/api/workspace/v1')
        def reply(data, status=200, **more):
            route.fulfill(status=status, content_type='application/json', body=json.dumps({'data': data, **more} if status < 400 else {'error': data}))
        assert request.headers.get('x-veycord-workspace-id') == synthetic_session()['workspaceId'], 'every request names the chosen workspace'
        page = {'nextCursor': None, 'from': ago(days=1), 'to': ago()}
        fixed = {'/summary': {'eventCount': 1204, 'findingCount': 1, 'openCaseCount': 1, 'latestEventAt': ago(minutes=2)}, '/findings': [FINDING], '/cases': [CASE], '/events': [], '/audit': [], '/rules': [], '/operations': None,
            '/source-health': {'enabled': True, 'windowHours': 24, 'sources': [{'source': 'online-shop', 'eventsLast24Hours': 1204, 'lastReceivedAt': ago(minutes=2), 'credentialStatus': 'active', 'credentialExpiresAt': ago(days=-60)}]},
            '/analytics': {'from': ago(days=1), 'to': ago(), 'buckets': [{'timestamp': ago(hours=hour), 'count': 30 + hour * 3} for hour in range(23, -1, -1)], 'sources': [{'source': 'online-shop', 'count': 1204}], 'severities': [{'severity': 'high', 'count': 1}, {'severity': 'low', 'count': 1203}]},
            '/endpoints': {'enabled': False, 'endpoints': []}, '/uptime': {'enabled': True, 'emailAlerts': True, 'monitors': [], 'alerts': [], 'unread': 0}}
        if path == '/ai':
            recent = [(1, 'explain', 'allowed', None, 4, 1), (2, 'briefing', 'allowed', None, 3, 0), (3, 'report', 'blocked', 'evidence', 4, 1), (4, 'case', 'failed', 'unavailable', 6, 0)]
            return reply({'connected': self.connected, 'enabled': self.enabled, 'limits': {'person': 25, 'workspace': 50}, 'today': {'person': 6, 'workspace': 14}, 'week': {'requests': 38, 'hidden': 147, 'removed': 5, 'answers': 37, 'falseEvidence': 2, 'unsafe': 1},
                'recent': [{'id': ID % number, 'kind': kind, 'state': state, 'reason': reason, 'hidden': hidden, 'removed': removed, 'at': ago(minutes=9 * number)} for number, kind, state, reason, hidden, removed in recent]})
        if path.startswith('/ai/'):
            self.calls.append((path, request.post_data_json))
            if path == '/ai/switch':
                self.enabled = request.post_data_json['enabled']
                return reply({'enabled': self.enabled})
            if self.refuse:
                return reply({'code': self.refuse[1], 'message': self.refuse[2]}, self.refuse[0])
            return reply(BRIEFING if path == '/ai/briefing' else self.answer)
        if path in fixed:
            return reply(fixed[path], page=page)
        reply({'code': 'UNAVAILABLE', 'message': 'Not part of this audit'}, 503)

def visit(browser, server, role='admin', width=1440):
    context = browser.new_context(viewport={'width': width, 'height': 1000}, reduced_motion='reduce')
    context.route('**/api/session/v1', lambda route: route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': synthetic_session(role)})))
    context.route('**/api/workspace/v1/**', server.handle)
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(BASE + '/workspace')
    expect(page.get_by_role('heading', level=1, name='Dashboard', exact=True)).to_be_visible(timeout=20000)
    return context, page

def go(page, name):
    menu = page.get_by_role('button', name='Open navigation')
    if menu.is_visible():
        menu.click()
    if name in ('Veycord AI', 'AI Firewall'):
        page.get_by_role('button', name='Settings', exact=True).click()
        page.locator('.settings').get_by_role('button', name=name).click()
    else:
        page.get_by_role('navigation', name='Main navigation').get_by_role('button', name=name, exact=True).click()

def inspect(page, name, width):
    page.add_script_tag(path=str(ROOT / 'node_modules/axe-core/axe.min.js'))
    found = page.evaluate("""async () => (await axe.run('.workspace-app', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary)])""")
    check(f'{name} at {width}px has no axe violations: {found}', not found)
    check(f'{name} at {width}px does not scroll sideways', page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / f'{name}-{width}.png'), full_page=True)

with sync_playwright() as play:
    browser = play.chromium.launch()
    for width in [1440, 390, 320]:
        server = Server(enabled=False)
        context, page = visit(browser, server, width=width)
        inspect(page, 'dashboard', width)
        go(page, 'Findings')
        page.get_by_role('button', name='Review ' + FINDING['name']).click()
        check('no AI button while AI is off', page.get_by_role('button', name='Explain with AI').count() == 0)
        page.keyboard.press('Escape')
        go(page, 'Veycord AI')
        expect(page.get_by_role('heading', name='See exactly what the AI gets')).to_be_visible()
        check('opening the page sends nothing to the AI', server.calls == [])
        inspect(page, 'turn-on', width)
        page.get_by_role('button', name='Turn on for this workspace').click()
        expect(page.get_by_role('heading', level=1, name='Your briefing')).to_be_visible()
        expect(page.get_by_text(BRIEFING['answer']['lead'])).to_be_visible()
        check('one switch and one briefing', [path for path, _ in server.calls] == ['/ai/switch', '/ai/briefing'])
        inspect(page, 'briefing', width)
        go(page, 'Findings')
        page.get_by_role('button', name='Review ' + FINDING['name']).click()
        page.get_by_role('button', name='Explain with AI').click()
        expect(page.get_by_text(EXPLAIN['answer']['lead'])).to_be_visible()
        check('the first question is fixed', server.calls[-1] == (f"/ai/findings/{ID % 1}", {'ask': 'explain', 'style': 'plain'}))
        inspect(page, 'explain', width)
        page.get_by_role('button', name='Technical', exact=True).click()
        expect(page.get_by_role('button', name='Technical', exact=True)).to_have_attribute('aria-pressed', 'true')
        expect(page.get_by_text(EXPLAIN['answer']['lead'])).to_be_visible()
        check('wording is a fixed choice too', server.calls[-1][1] == {'ask': 'explain', 'style': 'technical'})
        server.refuse = (409, 'AI_BLOCKED', 'The AI Firewall stopped this answer because the evidence did not back it.')
        page.get_by_role('button', name='What does the evidence not show?').click()
        expect(page.get_by_text(server.refuse[2])).to_be_visible()
        check('a blocked answer shows nothing of the old one', page.get_by_text(EXPLAIN['answer']['lead']).count() == 0)
        inspect(page, 'blocked', width)
        server.refuse = None
        go(page, 'AI Firewall')
        expect(page.get_by_role('heading', name='Recent checks')).to_be_visible()
        inspect(page, 'firewall', width)
        page.get_by_role('button', name='Turn off AI').click()
        expect(page.get_by_text('AI is off, and nothing is being sent.')).to_be_visible()
        context.close()

    server = Server()
    server.answer = {**EXPLAIN, 'answer': {'lead': HOSTILE, 'what': [{'text': HOSTILE, 'evidence': [1]}], 'why': [], 'next': [HOSTILE]}}
    context, page = visit(browser, server, 'viewer')
    go(page, 'Findings')
    page.get_by_role('button', name='Review ' + FINDING['name']).click()
    page.get_by_role('button', name='Explain with AI').click()
    expect(page.locator('.ai-lead')).to_have_text(HOSTILE)
    check('hostile text stays text', page.evaluate('window.hacked === undefined') and page.locator('.ai-answer img, .ai-answer a').count() == 0)
    go(page, 'Cases')
    page.get_by_role('button', name='Open ' + CASE['title']).click()
    check('viewers cannot ask about cases', page.get_by_role('button', name='Summarise with AI').count() == 0)
    go(page, 'AI Firewall')
    expect(page.get_by_role('heading', name='Recent checks')).to_be_visible()
    check('viewers cannot turn AI off', page.get_by_role('button', name='Turn off AI').count() == 0)
    context.close()
    context, page = visit(browser, Server(), 'analyst')
    go(page, 'Cases')
    page.get_by_role('button', name='Open ' + CASE['title']).click()
    page.get_by_role('button', name='Summarise with AI').click()
    expect(page.get_by_text(EXPLAIN['answer']['lead'])).to_be_visible()
    context.close()
    context, page = visit(browser, Server(enabled=False), 'viewer')
    go(page, 'Veycord AI')
    expect(page.get_by_text('Ask an administrator of this workspace to turn it on.')).to_be_visible()
    check('viewers cannot turn AI on', page.get_by_role('button', name='Turn on for this workspace').count() == 0)
    context.close()
    context, page = visit(browser, Server(enabled=False, connected=False))
    go(page, 'Veycord AI')
    expect(page.get_by_text('AI is not connected on this installation yet.')).to_be_visible()
    context.close()
    browser.close()
check(f'no page errors: {errors}', not errors)
print(f'AI pages: {checks} checks passed')
