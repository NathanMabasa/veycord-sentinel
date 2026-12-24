"""Ask for the sign-up settings and write them into a runtime file. Secrets are typed hidden and never printed."""
import getpass, json, os, re, sys, tempfile, urllib.parse, urllib.request
from pathlib import Path

FIELDS = [
    ('SENTINEL_CLOUDFLARE_ACCOUNT_ID', 'Cloudflare account ID', False, r'[a-fA-F0-9]{32}'),
    ('SENTINEL_CLOUDFLARE_EMAIL_TOKEN', 'Email Sending API token (hidden)', True, r'[A-Za-z0-9_.-]{20,512}'),
    ('SENTINEL_TURNSTILE_SITE_KEY', 'Turnstile site key', False, r'[A-Za-z0-9_-]{20,128}'),
    ('SENTINEL_TURNSTILE_SECRET', 'Turnstile secret key (hidden)', True, r'[A-Za-z0-9_-]{20,128}'),
]
FIXED = {'SENTINEL_EMAIL_FROM': 'security@veycordsentinel.com', 'SENTINEL_OPEN_SIGNUP': 'true'}

def validate(name, value):
    pattern = next(pattern for field, _, _, pattern in FIELDS if field == name)
    return re.fullmatch(pattern, value) is not None

def merge(text, values):
    """Replace each named setting once, keep every other line exactly as it was."""
    kept = [line for line in text.splitlines() if line.split('=', 1)[0].strip() not in values]
    return '\n'.join(kept + [f"{name}='{value}'" for name, value in values.items()]) + '\n'

def write(path, text):
    descriptor, temporary = tempfile.mkstemp(prefix=path.name + '.', dir=str(path.parent))
    try:
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, 'w') as output:
            output.write(text)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise

def turnstile_secret_accepted(secret):
    """A made-up response is always refused; the reason tells us whether Cloudflare knows the secret."""
    body = urllib.parse.urlencode({'secret': secret, 'response': 'setup-check'}).encode()
    with urllib.request.urlopen('https://challenges.cloudflare.com/turnstile/v0/siteverify', body, timeout=15) as response:
        errors = json.load(response).get('error-codes', [])
    return 'invalid-input-secret' not in errors and 'missing-input-secret' not in errors

def switch(text, on):
    """Turn sign-up on or off with the keys already in the file. The keys are checked but never shown."""
    if on:
        found = dict(line.split('=', 1) for line in text.splitlines() if '=' in line and not line.startswith('#'))
        value = lambda name: found.get(name, '').strip().strip('\'"')
        for name, label, _, _ in FIELDS:
            if not validate(name, value(name)):
                raise SystemExit(f'A setting is missing: {label}. Nothing was changed.')
        if not value('SENTINEL_EMAIL_FROM').endswith('@veycordsentinel.com'):
            raise SystemExit('A setting is missing: the sender address. Nothing was changed.')
        return merge(text, {'SENTINEL_OPEN_SIGNUP': 'true'})
    # The app refuses to start with a daily limit while sign-up is closed, so the limit goes too.
    text = '\n'.join(line for line in text.splitlines() if line.split('=', 1)[0].strip() != 'SENTINEL_OPEN_SIGNUP_DAILY_LIMIT')
    return merge(text, {'SENTINEL_OPEN_SIGNUP': 'false'})

def main():
    path = Path(sys.argv[1])
    if path.is_symlink() or not path.is_file():
        raise SystemExit('The runtime settings file is missing. Nothing was changed.')
    if len(sys.argv) > 2:
        write(path, switch(path.read_text(), {'on': True, 'off': False}[sys.argv[2]]))
        return
    values = {}
    for name, label, hidden, _ in FIELDS:
        value = (getpass.getpass if hidden else input)(f'{label}: ').strip()
        if not validate(name, value):
            raise SystemExit(f'That does not look like a valid value for: {label}. Nothing was changed.')
        values[name] = value
    if not turnstile_secret_accepted(values['SENTINEL_TURNSTILE_SECRET']):
        raise SystemExit('Cloudflare does not recognise that Turnstile secret key. Nothing was changed.')
    write(path, merge(path.read_text(), {**values, **FIXED}))
    print('Settings saved.')

if __name__ == '__main__':
    main()
