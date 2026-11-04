"""Exercise the private Finance UI using a disposable verified MFA session."""
import json
import os
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

origin = os.environ['VEYCORD_AUDIT_URL']
assert urlparse(origin).hostname == '127.0.0.1'
fixture = Path(os.environ['SENTINEL_FINANCE_BROWSER_FIXTURE'])
assert fixture.stat().st_mode & 0o077 == 0
output = Path('.data/finance-browser')
output.mkdir(parents=True, exist_ok=True)
axe_source = Path('node_modules/axe-core/axe.min.js').read_text()
audits = {}

def audit_accessibility(page, state):
    page.evaluate(axe_source)
    audits[state] = page.evaluate('''async () => {
        const result = await axe.run(document, {
            runOnly: {type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']}
        });
        return result.violations.map(item => ({id: item.id, targets: item.nodes.map(node => node.target)}));
    }''')
    (output / 'accessibility.json').write_text(json.dumps(audits, indent=2) + '\n')
    assert not audits[state], audits[state]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(viewport={'width': 1440, 'height': 950}, reduced_motion='reduce')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda _: errors.append('page error'))
    page.goto(origin + '/financials')
    expect(page.get_by_role('link', name='Sign in to your workspace')).to_be_visible()
    expect(page.get_by_role('heading', name='Transaction monitoring')).to_have_count(0)
    audit_accessibility(page, 'anonymous')
    context.add_cookies([
        {'name': name, 'value': value, 'url': origin, 'httpOnly': True, 'sameSite': 'Lax'}
        for name, value in json.loads(fixture.read_text())
    ])
    page.goto(origin + '/workspace')
    product = page.get_by_role('navigation', name='Workspace product')
    product.get_by_role('link', name='Finance', exact=True).click()
    expect(page).to_have_url(origin + '/financials')
    expect(page.get_by_role('heading', name='Transaction monitoring')).to_be_visible()
    expect(product.get_by_role('link', name='Finance', exact=True)).to_have_attribute('aria-current', 'page')
    audit_accessibility(page, 'desktop workspace')
    for width in [1440, 768, 320]:
        page.set_viewport_size({'width': width, 'height': 950})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'{width}px overflow'
        page.screenshot(path=str(output / f'finance-{width}.png'))
    page.get_by_role('checkbox', name='Only flagged transactions').check()
    expect(page.get_by_role('button', name='Investigate TX-1042')).to_have_count(0)
    page.get_by_role('button', name='Investigate TX-1041').press('Enter')
    heading = page.get_by_role('heading', name='Investigation · TX-1041')
    expect(heading).to_be_focused()
    assert heading.evaluate("heading => heading.getBoundingClientRect().top >= document.querySelector('.site-header').getBoundingClientRect().bottom")
    page.screenshot(path=str(output / 'investigation-320.png'))
    expect(page.get_by_role('heading', name='Suggested next check')).to_be_visible()
    expect(page.get_by_text('First payment to this beneficiary', exact=True)).to_be_visible()
    audit_accessibility(page, 'mobile investigation')
    page.get_by_label('Investigation notes').fill('Synthetic review note')
    page.get_by_role('button', name='Mark reviewed', exact=True).click()
    expect(page.get_by_text('Review complete for this session.', exact=True)).to_be_visible()
    page.reload()
    expect(page.get_by_role('heading', name='Transaction monitoring')).to_be_visible()
    expect(page.get_by_label('Investigation notes')).to_have_count(0)
    product.get_by_role('link', name='Security', exact=True).click()
    expect(page).to_have_url(origin + '/workspace')
    assert not errors
    browser.close()
print(json.dumps({'passed': True, 'viewports': [1440, 768, 320], 'scope': 'anonymous gate, workspace switch, keyboard investigation, in-memory disposition'}))
