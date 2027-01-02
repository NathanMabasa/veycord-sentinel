"""Sign-in and sign-up page checks. The identity API and Turnstile are simulated; nothing leaves this machine."""
import json, os, re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
from form_layout import form_faults

origin = os.environ.get('VEYCORD_APP_AUDIT_URL', 'http://127.0.0.1:5173')
if urlparse(origin).hostname not in ('127.0.0.1', 'localhost'):
    raise SystemExit('The account page audit runs against a local app only')
output = Path(os.environ.get('VEYCORD_ACCOUNT_EVIDENCE', '.data/account-page'))
output.mkdir(parents=True, exist_ok=True)
checks, errors = [], []
def check(name, passed):
    checks.append(name)
    assert passed, name

PASSWORD = 'synthetic words for this test'
TURNSTILE = '''window.turnstile={render:(el,o)=>{window.__turnstile={action:o.action,appearance:o.appearance};setTimeout(()=>o.callback('synthetic-token'),60);return 'w'},remove:()=>{}}'''
OPEN = {'signupEnabled': True, 'openSignup': True, 'passwordResetEnabled': True, 'termsVersion': 'synthetic', 'turnstileSiteKey': 'synthetic-site-key-0000'}
CLOSED = {'signupEnabled': False, 'openSignup': False, 'passwordResetEnabled': False, 'termsVersion': 'synthetic', 'turnstileSiteKey': None}
SESSION = {'name': 'Thandi', 'email': 'thandi@example.test', 'enrolled': False, 'mfa': False, 'role': None, 'workspaceId': None, 'workspaces': [{'workspaceId': '11111111-1111-4111-8111-111111111111', 'workspaceName': 'Synthetic shop', 'role': 'admin'}]}

def open_page(browser, config, width=1440, height=900, motion='reduce', turnstile='ok', fail=(), session=None, invited=False):
    context = browser.new_context(viewport={'width': width, 'height': height}, reduced_motion=motion)
    page = context.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    state = {'session': session, 'posts': []}
    def reply(route, data, status=200):
        route.fulfill(status=status, content_type='application/json', body=json.dumps(data))
    def auth(route):
        path = urlparse(route.request.url).path.removeprefix('/api/auth')
        if path == '/config': return reply(route, {'data': config})
        state['posts'].append((path, route.request.post_data_json))
        if path == '/sign-in/email': state['session'] = SESSION
        if path == '/two-factor/enable':
            return reply(route, {'totpURI': 'otpauth://totp/Veycord%20Sentinel:thandi@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Veycord%20Sentinel', 'backupCodes': [f'synth-code{n}' for n in range(8)]})
        if invited and path == '/confirm-email' and not {'newPassword', 'decline'} & set(route.request.post_data_json):
            return reply(route, {'error': {'code': 'PASSWORD_REQUIRED', 'message': 'Choose a password.', 'invitation': {'workspace': 'Example Traders', 'invitedBy': 'lerato@example.test'}}}, 400)
        if path in fail: return reply(route, {'error': {'message': 'This link has expired.'}}, 400)
        reply(route, {'ok': True})
    page.route('**/api/auth/**', auth)
    page.route('**/api/session/v1*', lambda route: reply(route, {'data': state['session']}))
    page.route('https://challenges.cloudflare.com/**', lambda route: route.abort() if turnstile == 'blocked' else route.fulfill(content_type='text/javascript', body=TURNSTILE))
    return page, state

def fits(page, width):
    return page.evaluate('document.documentElement.scrollWidth') <= width + 1

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)

    page, state = open_page(browser, OPEN)
    page.goto(origin + '/account', wait_until='networkidle')
    expect(page.get_by_role('heading', level=1, name='Welcome back. Sign in to your workspace.', exact=True)).to_be_visible()
    check('no sample findings on the sign-in page', 'VC-002' not in page.locator('body').inner_text())
    page.screenshot(path=str(output / 'login-1440.png'))
    page.get_by_role('button', name='Create an account', exact=True).click()
    page.get_by_label('Your name', exact=True).fill('Thandi')
    page.get_by_label('Work email address', exact=True).fill('thandi@example.test')
    page.get_by_label('Create a password', exact=True).fill(PASSWORD)
    page.get_by_role('checkbox').check()
    create = page.get_by_role('button', name='Create account', exact=True)
    expect(create).to_be_enabled()
    page.screenshot(path=str(output / 'signup-1440.png'))
    check(f'sign-up fields and tick box line up {form_faults(page)}', form_faults(page) == [])
    # Fonts differ between computers, so there must be room to spare: with wider text it still fits.
    wider = page.add_style_tag(content='.auth-form * { letter-spacing: .02em !important; }')
    bottom = create.bounding_box()['y'] + create.bounding_box()['height']
    check(f'the sign-up button is on a laptop screen without scrolling ({bottom:.0f} of 900)', bottom <= 900)
    wider.evaluate('style => style.remove()')
    check('the bot check stays hidden unless it needs a person', page.evaluate('window.__turnstile.appearance') == 'interaction-only')
    check('the bot check is bound to sign-up', page.evaluate('window.__turnstile.action') == 'signup')
    create.click()
    expect(page.get_by_role('heading', level=1, name='Enter your code. It comes by email.', exact=True)).to_be_visible()
    check('focus moves to the new step', page.evaluate("document.activeElement.classList.contains('auth-heading')"))
    path, body = state['posts'][-1]
    check('sign-up sends the bot-check token', path == '/sign-up/email' and body['turnstileToken'] == 'synthetic-token')
    check('sign-up sends the accepted Terms version', body['acceptedTerms'] == 'synthetic')
    check('an empty team name gets a sensible default', body['workspaceName'] == "Thandi's workspace")
    page.screenshot(path=str(output / 'inbox-1440.png'))
    page.get_by_label('Confirmation code', exact=True).fill('0123 4567')
    page.get_by_role('button', name='Confirm and continue', exact=True).click()
    expect(page.get_by_role('img', name='Authenticator setup code', exact=True)).to_be_visible()
    check('setting up the authenticator does not ask for a workspace', page.get_by_role('combobox').count() == 0)
    confirmed, signed_in, enrolled = state['posts'][-3:]
    check('the code confirms the address that signed up', confirmed == ('/confirm-email', {'email': 'thandi@example.test', 'code': '01234567'}))
    check('confirming goes straight on to the authenticator', signed_in[0] == '/sign-in/email' and signed_in[1]['password'] == PASSWORD and enrolled[0] == '/two-factor/enable')
    page.context.close()

    page, state = open_page(browser, OPEN, 320, 844, fail=('/confirm-email',))
    page.goto(origin + '/account', wait_until='networkidle')
    page.get_by_role('button', name='Enter a confirmation code', exact=True).click()
    page.get_by_label('Email address', exact=True).fill('thandi@example.test')
    page.get_by_label('Confirmation code', exact=True).fill('11111111')
    page.get_by_role('button', name='Confirm and continue', exact=True).click()
    expect(page.get_by_role('alert')).to_be_visible()
    check('a refused code stays on the same step', page.get_by_label('Confirmation code', exact=True).input_value() == '')
    check('the code step fits 320px', fits(page, 320))
    page.screenshot(path=str(output / 'code-320.png'), full_page=True)
    page.evaluate((Path(__file__).resolve().parents[1] / 'node_modules/axe-core/axe.min.js').read_text())
    found = page.evaluate("async () => (await axe.run('.auth-form', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => v.id)")
    check(f'the code step has no axe violations: {found}', not found)
    page.get_by_role('button', name='Send a new code', exact=True).click()
    expect(page.get_by_role('status')).to_contain_text('a new code is on its way')
    check('a new code can be sent without signing up again', state['posts'][-1][0] == '/send-verification-email' and state['posts'][-1][1]['email'] == 'thandi@example.test')
    page.context.close()

    page, state = open_page(browser, OPEN)

    page.goto(origin + '/account', wait_until='networkidle')
    page.get_by_label('Email address', exact=True).fill('thandi@example.test')
    page.get_by_label('Password', exact=True).fill(PASSWORD)
    page.keyboard.press('Enter')
    expect(page.get_by_role('img', name='Authenticator setup code', exact=True)).to_be_visible()
    check('authenticator setup reuses the password just entered', state['posts'][-1][0] == '/two-factor/enable' and state['posts'][-1][1]['password'] == PASSWORD)
    page.screenshot(path=str(output / 'authenticator-1440.png'), full_page=True)
    page.get_by_role('button', name='I scanned it', exact=True).click()
    onward = page.get_by_role('button', name='Continue', exact=True)
    check('recovery codes must be saved first', onward.is_disabled())
    page.get_by_label('I have saved these recovery codes privately').check()
    onward.click()
    expect(page.get_by_role('heading', level=1, name='Enter the code. From your authenticator app.', exact=True)).to_be_focused()
    check('saving the codes unlocks the last part', page.get_by_role('button', name='Finish', exact=True).is_enabled())
    page.context.close()

    for width in (1024, 768, 390, 320):
        for mode in ('login', 'signup'):
            page, _ = open_page(browser, OPEN, width, 844)
            page.goto(f'{origin}/account?mode={mode}', wait_until='networkidle')
            check(f'{mode} fits {width}px', fits(page, width))
            page.screenshot(path=str(output / f'{mode}-{width}.png'), full_page=True)
            page.context.close()

    page, state = open_page(browser, OPEN)
    page.goto(origin + '/account#invite=' + 'A' * 43, wait_until='networkidle')
    page.get_by_label('Your name', exact=True).fill('Thandi')
    page.get_by_label('Invited email address', exact=True).fill('thandi@example.test')
    expect(page.get_by_label('Create a password', exact=True)).to_have_count(0)
    page.get_by_role('button', name='Accept invitation', exact=True).click()
    expect(page.get_by_role('heading', level=1, name='Check your inbox. Confirm your email to continue.', exact=True)).to_be_visible()
    check('an invited person also sees what to do next', state['posts'][-1][1]['inviteToken'] == 'A' * 43)
    check('accepting an invitation sends no password', 'password' not in state['posts'][-1][1])
    page.context.close()

    page, state = open_page(browser, OPEN, 320, 844, invited=True)
    page.goto(origin + '/account#confirm-email=synthetic-token', wait_until='networkidle')
    page.get_by_role('button', name='Confirm email', exact=True).click()
    expect(page.get_by_role('heading', level=1, name='Choose your password. Then sign in.', exact=True)).to_be_visible()
    check('focus moves to the password step', page.evaluate("document.activeElement.classList.contains('auth-heading')"))
    check('the password step fits 320px', fits(page, 320))
    page.screenshot(path=str(output / 'choose-password-320.png'), full_page=True)
    check('the person invited sees who invited them, and to what', page.get_by_text('lerato@example.test').is_visible() and page.get_by_text('Example Traders').is_visible())
    page.get_by_label('Create a password', exact=True).fill(PASSWORD)
    page.get_by_role('button', name='Set password and confirm', exact=True).click()
    expect(page.get_by_role('heading', level=1, name='Welcome back. Sign in to your workspace.', exact=True)).to_be_visible()
    check('the person who confirms chooses the password', state['posts'][-1][1]['newPassword'] == PASSWORD)
    page.context.close()

    page, _ = open_page(browser, OPEN, fail=('/confirm-email',))
    page.goto(origin + '/account#confirm-email=synthetic-token', wait_until='networkidle')
    page.get_by_role('button', name='Confirm email', exact=True).click()
    expect(page.get_by_role('alert')).to_contain_text('expired')
    page.get_by_role('button', name='Sign up again', exact=True).click()
    expect(page.get_by_label('Work email address', exact=True)).to_be_visible()
    check('an expired confirmation link has a way out', True)
    page.context.close()

    page, state = open_page(browser, OPEN, fail=('/confirm-email',))
    page.goto(origin + '/account#confirm-email=synthetic-token', wait_until='networkidle')
    page.get_by_role('button', name='Send a new link', exact=True).click()
    page.get_by_label('Email address', exact=True).fill('thandi@example.test')
    page.get_by_role('button', name='Resend confirmation email', exact=True).click()
    expect(page.get_by_role('status')).to_contain_text('fresh confirmation email')
    check('an expired link can be replaced without signing up again', state['posts'][-1][0] == '/send-verification-email')
    page.context.close()

    member = {**SESSION, 'enrolled': True, 'mfa': True}
    page, _ = open_page(browser, OPEN, fail=('/reset-password',), session=member)
    page.goto(origin + '/account#reset-password=synthetic-token', wait_until='networkidle')
    page.get_by_label('New password', exact=True).fill(PASSWORD)
    check('a reset link opens even while signed in', True)
    page.get_by_role('button', name='Set new password', exact=True).click()
    expect(page.get_by_role('alert')).to_contain_text('expired')
    page.get_by_role('button', name='sign in', exact=True).click()
    expect(page.get_by_label('New password', exact=True)).to_have_count(0)
    check('an expired reset link has a way out', True)
    page.context.close()

    page, state = open_page(browser, OPEN)
    page.goto(origin + '/account#reset-password=synthetic-token', wait_until='networkidle')
    page.get_by_label('New password', exact=True).fill(PASSWORD)
    page.get_by_role('button', name='Set new password', exact=True).click()
    expect(page.get_by_label('New password', exact=True)).to_have_count(0)
    check('the reset form sends the password that was typed', state['posts'][-1] == ('/reset-password', {'token': 'synthetic-token', 'newPassword': PASSWORD}))
    page.context.close()

    page, _ = open_page(browser, CLOSED)
    page.goto(origin + '/account?mode=signup', wait_until='networkidle')
    expect(page.get_by_role('heading', level=1, name='Sign-up is closed. For now.', exact=True)).to_be_visible()
    page.get_by_role('button', name='Sign in', exact=True).click()
    expect(page.get_by_label('Password', exact=True)).to_be_visible()
    check('closed sign-up still leads to sign-in', True)
    page.context.close()

    page, _ = open_page(browser, OPEN, turnstile='blocked')
    page.goto(origin + '/account?mode=signup', wait_until='networkidle')
    expect(page.get_by_role('alert')).to_contain_text('The security check could not load.')
    check('a blocked bot check explains itself and cannot be skipped', page.locator('form button.button-primary').first.is_disabled())
    page.get_by_role('button', name='Sign in', exact=True).click()
    page.get_by_role('button', name='Create an account', exact=True).click()
    expect(page.get_by_role('alert')).to_contain_text('The security check could not load.')
    check('returning to the form retries the bot check', True)
    page.context.close()

    page, _ = open_page(browser, OPEN, motion='no-preference')
    page.goto(origin + '/account', wait_until='networkidle')
    check('no animation loops', page.evaluate("document.getAnimations().every(a=>Number.isFinite(a.effect.getComputedTiming().endTime))"))
    page.get_by_role('button', name='Create an account', exact=True).click()
    check('the picture rearranges when the step changes', page.evaluate("document.getAnimations().some(a=>a.animationName==='auth-dot-lit')"))
    page.context.close()
    page, _ = open_page(browser, OPEN)
    page.goto(origin + '/account', wait_until='networkidle')
    page.get_by_role('button', name='Create an account', exact=True).click()
    check('reduced motion stops the picture moving', page.evaluate("document.getAnimations().filter(a=>(a.animationName||'').startsWith('auth-dot')).length") == 0)
    page.context.close()
    check('no browser errors', not errors)
    # The team panel: the real rules are covered by tests/two-accounts.test.ts.
    WORKSPACE = '00000000-0000-4000-8000-000000000001'
    signed_in = {**SESSION, 'enrolled': True, 'mfa': True, 'role': 'admin', 'workspaceId': WORKSPACE, 'workspaces': [{'workspaceId': WORKSPACE, 'workspaceName': 'Synthetic shop', 'role': 'admin'}]}
    page, state = open_page(browser, CLOSED, session=signed_in)
    team = {'members': [{'id': 'a', 'name': 'Thandi', 'email': 'thandi@example.test', 'role': 'admin', 'you': True}, {'id': 'b', 'name': 'Sipho', 'email': 'sipho@example.test', 'role': 'analyst', 'you': False}, {'id': 'c', 'name': 'Lerato', 'email': 'lerato@example.test', 'role': 'removed', 'you': False}],
            'invitations': [{'email': 'guest@example.test', 'role': 'viewer', 'expiresAt': '2027-01-02T00:00:00.000Z'}, {'email': 'guest@example.test', 'role': 'analyst', 'expiresAt': '2027-01-02T00:00:00.000Z'}]}
    def workspace(route):
        path, sent = urlparse(route.request.url).path.removeprefix('/api/workspace/v1'), route.request
        if sent.method == 'POST' and path.startswith('/team/'):
            body = sent.post_data_json; state['posts'].append((path, body))
            if path == '/team/invitations/cancel': team['invitations'].clear()
            for person in team['members']: person['role'] = body['role'] if person['id'] == body.get('memberId') else person['role']
        data = team if path == '/team' else {'enabled': True, 'sources': []} if path == '/sources' else {}
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': data}))
    page.route('**/api/workspace/v1/**', workspace)
    page.goto(origin + '/account', wait_until='networkidle')
    panel = page.locator('.team'); expect(panel.get_by_text('sipho@example.test')).to_be_visible()
    check('the page is in five parts', page.get_by_role('heading', level=2).all_inner_texts() == ['You', 'Team', 'Sign-in and security', 'Privacy', 'Leave or delete'] and page.get_by_role('heading', level=1).inner_text() == 'Account' and page.title() == 'Account | Veycord Sentinel')
    check('it says who is signed in, where and as what', all(value in page.locator('#you').inner_text() for value in ('thandi@example.test', 'Administrator')))
    check('the way back is the dashboard', page.get_by_role('link', name='Back to dashboard').get_attribute('href') == '/workspace')
    check('every form is closed at first', page.locator('details[open]').count() == 0)
    first = page.locator('#security > summary'); first.focus(); page.keyboard.press('Enter')
    check('a row opens with the keyboard, and only that one', page.locator('details[open]').count() == 1 and page.get_by_label('New password', exact=True).is_visible())
    page.keyboard.press('Enter')
    check('nobody is offered a change to their own access', panel.get_by_label('Access for Thandi').count() == 0)
    def confirm(button, done):
        panel.get_by_label('Current authenticator code').fill('123456'); panel.get_by_role('button', name=button, exact=True).click()
        expect(panel.get_by_text(done)).to_be_visible()
    panel.get_by_label('Access for Sipho').select_option('viewer')
    check('the question is asked next to the person', panel.locator('li').filter(has_text='sipho@example.test').get_by_label('Current authenticator code').is_visible())
    page.evaluate((Path(__file__).resolve().parents[1] / 'node_modules/axe-core/axe.min.js').read_text())
    found = page.evaluate("async () => (await axe.run('.team', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ') + ' ' + n.failureSummary)])")
    check(f'the team panel has no axe violations: {found}', not found)
    for width in (1440, 390, 320):
        page.set_viewport_size({'width': width, 'height': 900}); wide = page.evaluate('w => [...document.querySelectorAll("body *")].filter(e => e.getBoundingClientRect().right > w + 1).slice(-6).map(e => e.tagName + "." + e.className + " " + Math.round(e.getBoundingClientRect().right))', width); check(f'team fits {width}px: {wide}', fits(page, width)); panel.screenshot(path=str(output / f'team-{width}.png'))
    confirm('Change access', 'Sipho is now a viewer.')
    panel.get_by_role('button', name='Remove Sipho', exact=True).click(); panel.get_by_role('button', name='Keep as it is').click()
    check('keeping changes nothing', state['posts'][-1] == ('/team/members', {'memberId': 'b', 'role': 'viewer'}))
    panel.get_by_role('button', name='Remove Sipho', exact=True).click(); confirm('Remove person', 'Sipho was removed.')
    panel.get_by_role('button', name='Give access to Lerato', exact=True).click(); confirm('Give access', 'Lerato can view this workspace again.')
    panel.get_by_role('button', name='Cancel the invitation for guest@example.test').first.click()
    check('an address invited twice is asked about once', panel.get_by_label('Current authenticator code').count() == 1)
    confirm('Cancel invitation', 'was cancelled')
    page.context.close()

    # A link in an alert email still opens its page after signing in.
    page, state = open_page(browser, OPEN)
    page.route('**/api/workspace/v1/**', workspace)
    page.route('**/api/auth/sign-in/email', lambda route: route.fulfill(status=200, content_type='application/json', body='{"twoFactorRedirect": true}'))
    def second_step(route):
        state['session'] = signed_in
        route.fulfill(status=200, content_type='application/json', body='{}')
    page.route('**/api/auth/two-factor/verify-totp', second_step)
    page.goto(origin + '/workspace#findings', wait_until='networkidle')
    page.get_by_label('Email address').fill('thandi@example.test'); page.get_by_label('Password', exact=True).fill(PASSWORD)
    page.locator('.auth-form form button.button-primary, form button.button-primary').first.click()
    page.locator('input[autocomplete=one-time-code]').fill('123456')
    page.locator('form button.button-primary').first.click()
    page.wait_for_url('**/workspace*')
    check(f'signing in returns to the page that was asked for: {page.url}', page.url.endswith('/workspace#findings'))
    page.context.close()

    # Someone with one recovery code left and no phone lands where a new phone is set up, and is not asked for another code.
    page, state = open_page(browser, OPEN)
    page.route('**/api/workspace/v1/**', workspace)
    page.route('**/api/auth/sign-in/email', lambda route: route.fulfill(status=200, content_type='application/json', body='{"twoFactorRedirect": true}'))
    page.route('**/api/auth/two-factor/verify-backup-code', second_step)
    page.goto(origin + '/account', wait_until='networkidle')
    page.get_by_label('Email address').fill('thandi@example.test'); page.get_by_label('Password', exact=True).fill(PASSWORD)
    page.locator('form button.button-primary').first.click()
    page.get_by_role('button', name=re.compile('recovery code')).click()
    page.locator('input[autocomplete=one-time-code]').fill('synth-last1')
    page.locator('form button.button-primary').first.click()
    lost = page.locator('#authenticator')
    expect(lost.get_by_role('button', name='Replace authenticator')).to_be_visible()
    check('the last recovery code is enough to replace a phone', lost.get_by_label('Authenticator code or recovery code').count() == 0 and page.get_by_text('You are signed in.').is_visible())
    page.context.close()

    # One form changes the password: the code is checked first, then the change is sent.
    refused = set()
    page, state = open_page(browser, OPEN, session=signed_in, fail=refused)
    page.route('**/api/workspace/v1/**', workspace)
    page.goto(origin + '/account#security', wait_until='networkidle')
    security = page.locator('#security')
    check('a link from Settings opens the section it names', security.get_by_label('New password', exact=True).is_visible() and security.evaluate('box => box.getBoundingClientRect().top < innerHeight'))
    security.get_by_label('Current authenticator code', exact=True).fill('123456')
    security.get_by_label('Current password', exact=True).fill(PASSWORD)
    security.get_by_label('New password', exact=True).fill(PASSWORD + ' new')
    refused.add('/change-password')
    security.get_by_role('button', name='Change password', exact=True).click()
    expect(security.get_by_role('alert')).not_to_be_empty()
    check('the code is confirmed before the password changes', [path for path, _ in state['posts'][-2:]] == ['/two-factor/verify-totp', '/change-password'])
    check('a refused change keeps no password on the page', all(security.get_by_label(name, exact=True).input_value() == '' for name in ('Current password', 'New password')))
    refused.clear()
    security.get_by_label('Current password', exact=True).fill(PASSWORD)
    security.get_by_label('New password', exact=True).fill(PASSWORD + ' new')
    security.get_by_role('button', name='Change password', exact=True).click()
    expect(security.get_by_text('Password changed.')).to_be_visible()
    check('a mistyped password does not cost a second code', [path for path, _ in state['posts'][-3:]] == ['/two-factor/verify-totp', '/change-password', '/change-password'])
    check('nothing typed stays in the form', all(security.get_by_label(name, exact=True).input_value() == '' for name in ('Current authenticator code', 'Current password', 'New password')))
    others = page.locator('#sessions'); others.locator('summary').click()
    others.get_by_label('Current authenticator code').fill('123456')
    others.get_by_role('button', name='Sign out other browsers', exact=True).click()
    expect(others.get_by_text('Other browsers are signed out.', exact=True)).to_be_visible()
    check('other sessions end', state['posts'][-1][0] == '/revoke-other-sessions')

    # A lost phone: a recovery code and the password start the change, and only a code from the new phone finishes it.
    NEW = [f'fresh-code{n}' for n in range(10)]
    answers = {'/authenticator/start': [(401, 'PASSWORD_REJECTED'), (200, {'uri': 'otpauth://totp/Veycord%20Sentinel:thandi@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Veycord%20Sentinel', 'change': 'sealed'})],
               '/authenticator/confirm': [(400, 'CODE_REJECTED'), (200, {'codes': NEW})], '/recovery-codes': [(200, {'codes': NEW})]}
    sent = []
    def authenticator(route):
        path = urlparse(route.request.url).path.removeprefix('/api/auth'); sent.append((path, route.request.post_data_json))
        status, answer = answers[path].pop(0)
        route.fulfill(status=status, content_type='application/json', body=json.dumps({'data': answer} if status == 200 else {'error': {'code': answer, 'message': 'That was not accepted.'}}))
    for path in answers: page.route(f'**/api/auth{path}', authenticator)
    phone = page.locator('#authenticator'); phone.locator('summary').click()
    proof, secret = phone.get_by_label('Authenticator code or recovery code'), phone.get_by_label('Password', exact=True)
    def looks_right(name, box=phone):
        page.evaluate((Path(__file__).resolve().parents[1] / 'node_modules/axe-core/axe.min.js').read_text())
        found = page.evaluate("async () => (await axe.run('#authenticator', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' '))])")
        check(f'{name} has no axe violations: {found}', not found)
        for width in (1440, 390, 320):
            page.set_viewport_size({'width': width, 'height': 900}); faults = form_faults(page)
            check(f'{name} fits {width} and its fields line up: {faults}', fits(page, width) and not faults)
            if width != 320: box.screenshot(path=str(output / f'{name}-{width}.png'))
        page.set_viewport_size({'width': 1440, 'height': 900})
    looks_right('authenticator-start')
    proof.fill('synth-code1'); secret.fill('wrong'); phone.get_by_role('button', name='Replace authenticator').click()
    expect(phone.get_by_role('alert')).to_have_text('That was not accepted.')
    check('a recovery code counts as proof', state['posts'][-1] == ('/two-factor/verify-backup-code', {'code': 'synth-code1', 'trustDevice': False}))
    check('a mistyped password costs no second recovery code', proof.count() == 0 and secret.input_value() == '')
    secret.fill(PASSWORD); phone.get_by_role('button', name='Replace authenticator').click()
    expect(phone.get_by_role('heading', name='Add Veycord to your new phone')).to_be_visible()
    check('the key can be typed instead of scanned', phone.get_by_label('Cannot scan it? Type this key').input_value() == 'JBSWY3DPEHPK3PXP')
    looks_right('authenticator-new')
    for _ in range(2):
        phone.get_by_label('Code from the new authenticator').fill('123456'); phone.get_by_role('button', name='Use this authenticator').click()
        if _ == 0: expect(phone.get_by_role('alert')).to_be_visible()
    expect(phone.get_by_role('heading', name='Save your new recovery codes')).to_be_visible()
    check('the change is finished with what the first step returned', sent[-1] == ('/authenticator/confirm', {'change': 'sealed', 'code': '123456'}))
    check('all new recovery codes are shown', phone.locator('code').all_inner_texts() == NEW)
    looks_right('authenticator-codes')
    done = phone.get_by_role('button', name='Done')
    check('the codes stay until they are saved', done.is_disabled())
    phone.get_by_label('I have saved these recovery codes privately').check(); done.click()
    check('saved codes leave the page', phone.locator('code').count() == 0)
    codes = page.locator('#recovery-codes'); codes.locator('summary').click()
    codes.get_by_label('Authenticator code or recovery code').fill('123456')
    codes.get_by_label('Password', exact=True).fill(PASSWORD); codes.get_by_role('button', name='Get new recovery codes', exact=True).click()
    expect(codes.get_by_text('The old ones no longer work.')).to_be_visible()
    check('new codes are shown where they were asked for', codes.locator('code').all_inner_texts() == NEW and phone.locator('code').count() == 0)
    # Replacing the authenticator ends these codes too, so the old list must not stay on the page.
    answers['/authenticator/start'].append((200, {'uri': 'otpauth://totp/Veycord%20Sentinel:thandi@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Veycord%20Sentinel', 'change': 'sealed'}))
    answers['/authenticator/confirm'].append((200, {'codes': NEW}))
    phone.locator('summary').click()
    proof.fill('123456'); secret.fill(PASSWORD); phone.get_by_role('button', name='Replace authenticator').click()
    phone.get_by_label('Code from the new authenticator').fill('123456'); phone.get_by_role('button', name='Use this authenticator').click()
    expect(phone.get_by_role('heading', name='Save your new recovery codes')).to_be_visible()
    check('only the newest recovery codes are on the page', codes.locator('code').count() == 0 and phone.locator('code').count() == len(NEW))
    answers['/recovery-codes'].append((200, {'codes': NEW}))
    if not codes.evaluate('row => row.open'): codes.locator('summary').click()
    codes.get_by_label('Authenticator code or recovery code').fill('123456'); codes.get_by_label('Password', exact=True).fill(PASSWORD)
    codes.get_by_role('button', name='Get new recovery codes', exact=True).click()
    expect(codes.get_by_text('The old ones no longer work.')).to_be_visible()
    check('the same holds the other way round', phone.locator('code').count() == 0 and codes.locator('code').count() == len(NEW))
    codes.get_by_label('I have saved these recovery codes privately').check(); codes.get_by_role('button', name='Done').click()
    page.evaluate("document.querySelectorAll('.account-home details').forEach(row => { row.open = true })")
    page.evaluate((Path(__file__).resolve().parents[1] / 'node_modules/axe-core/axe.min.js').read_text())
    found = page.evaluate("async () => (await axe.run('.account-home', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' '))])")
    check(f'the whole page with every form open has no axe violations: {found}', not found)
    page.evaluate("document.querySelectorAll('.account-home details').forEach(row => { row.open = false })")
    check('new codes alone leave the authenticator as it is', sent[-1][0] == '/recovery-codes')

    check('the account page leads to the connected apps', page.get_by_role('link', name='Connected apps and keys').get_attribute('href') == '/workspace#sources')
    for width in (1440, 390, 320):
        page.set_viewport_size({'width': width, 'height': 900}); check(f'the account page fits {width}', fits(page, width))
        page.screenshot(path=str(output / f'account-{width}.png'), full_page=True)
    page.context.close()

    page, state = open_page(browser, OPEN, session=signed_in)
    page.route('**/api/workspace/v1/**', workspace)
    # Leaving: a refusal explains itself and keeps the person where they are.
    refused.add('/workspace/leave')
    leaving, leave_state = open_page(browser, OPEN, session=signed_in, fail=refused)
    leaving.route('**/api/workspace/v1/**', workspace)
    leaving.goto(origin + '/account', wait_until='networkidle')
    row = leaving.locator('#delete details').filter(has_text='Leave Synthetic shop'); row.locator('summary').click()
    check('leaving the only workspace says so', 'It is your only workspace' in row.inner_text())
    for width in (1440, 390, 320):
        leaving.set_viewport_size({'width': width, 'height': 900}); faults = form_faults(leaving); check(f'leaving fits {width}: {faults}', fits(leaving, width) and not faults)
    def leave():
        row.get_by_label('Current authenticator code').fill('123456'); row.get_by_role('button', name='Leave workspace', exact=True).click()
    leave(); expect(row.get_by_role('alert')).to_be_visible()
    check('a refused code is not left in the field', row.get_by_label('Current authenticator code').input_value() == '')
    refused.clear(); leave_state['session'] = {**signed_in, 'role': None, 'workspaceId': None, 'workspaces': []}
    leave(); expect(leaving.get_by_text('You left Synthetic shop.')).to_be_visible()
    check('the open workspace is the one that is left', leave_state['posts'][-1] == ('/workspace/leave', {'workspaceId': WORKSPACE}))
    check('someone without a workspace is told so', 'No workspace' in leaving.get_by_role('heading', level=1).inner_text())
    leaving.context.close()

    OTHER = '00000000-0000-4000-8000-0000000000bb'
    plan = [{'workspaceId': WORKSPACE, 'name': 'Synthetic shop', 'deletes': True, 'members': 0, 'events': 1200, 'cases': 1}, {'workspaceId': OTHER, 'name': 'Shared team', 'deletes': False, 'members': 1, 'events': 5, 'cases': 0}]
    attempts = []
    def deletion(route):
        path, sent = urlparse(route.request.url).path, route.request.post_data_json
        if path.endswith('/preview'): return route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': {'workspaces': plan}}))
        attempts.append(sent)
        if sent['password'] != PASSWORD: return route.fulfill(status=401, content_type='application/json', body=json.dumps({'error': {'code': 'PASSWORD_REJECTED', 'message': 'That password was not accepted. Nothing was deleted.'}}))
        state['session'] = None
        route.fulfill(status=200, content_type='application/json', body=json.dumps({'data': {'deleted': True}}))
    page.route('**/api/auth/delete-account**', deletion)
    page.goto(origin + '/account', wait_until='networkidle')
    box = page.locator('.account-delete'); box.locator('summary').click()
    check('the password is asked only after the list', box.get_by_label('Password', exact=True).count() == 0)
    def show_plan():
        box.get_by_label('Current authenticator code').fill('123456'); box.get_by_role('button', name='Show what will be deleted').click()
        expect(box.get_by_role('heading', name='What happens')).to_be_visible()
    show_plan()
    text = box.inner_text()
    check('the list says what goes and what stays', 'Synthetic shop is deleted' in text and '1 case.' in text and 'Shared team stays, because 1 other person uses it' in text)
    box.get_by_role('button', name='Keep my account').click()
    check('keeping the account sends nothing', attempts == [] and box.get_by_label('Current authenticator code').is_visible())
    show_plan()
    remove = box.get_by_role('button', name='Delete my account', exact=True)
    check('deleting waits for the tick', remove.is_disabled())
    page.evaluate((Path(__file__).resolve().parents[1] / 'node_modules/axe-core/axe.min.js').read_text())
    found = page.evaluate("async () => (await axe.run('.account-delete', {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v => [v.id, v.nodes.map(n => n.target.join(' '))])")
    check(f'the deletion steps have no axe violations: {found}', not found)
    for width in (1440, 390, 320):
        page.set_viewport_size({'width': width, 'height': 900}); check(f'the deletion steps fit {width}', fits(page, width))
        faults = form_faults(page); check(f'fields and tick boxes on the account page line up at {width}: {faults}', not faults)
        if width != 320: box.screenshot(path=str(output / f'delete-{width}.png'))
    state['session'] = {**state['session'], 'role': 'viewer'}; page.reload(wait_until='networkidle')
    check('someone who is no administrator sees no team', page.get_by_role('heading', level=2).all_inner_texts() == ['You', 'Sign-in and security', 'Privacy', 'Leave or delete'])
    box.locator('summary').click(); show_plan()
    box.get_by_label('I understand that this cannot be undone').check(); box.get_by_label('Password', exact=True).fill('wrong'); remove.click()
    expect(box.get_by_role('alert')).to_contain_text('Nothing was deleted')
    check('a wrong password keeps the list', box.get_by_role('heading', name='What happens').is_visible())
    box.get_by_label('Password', exact=True).fill(PASSWORD); remove.click()
    expect(page.get_by_text('Your account was deleted.')).to_be_visible()
    check('only the listed workspace is approved', attempts[-1] == {'password': PASSWORD, 'workspaces': [WORKSPACE]})
    check('the person is signed out', page.get_by_role('heading', level=1).inner_text().startswith('Welcome back.'))
    page.context.close()
    browser.close()
print(json.dumps({'passed': True, 'checks': len(checks)}))
