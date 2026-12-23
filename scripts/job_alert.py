"""Emails the operator when a scheduled server job fails. systemd starts it through OnFailure."""
import json
import re
import sys
import time
import urllib.request

SETTINGS = ('SENTINEL_CLOUDFLARE_ACCOUNT_ID', 'SENTINEL_CLOUDFLARE_EMAIL_TOKEN', 'SENTINEL_EMAIL_FROM')
RETRY_AFTER_SECONDS = (30, 120, 300)


def read_settings(path):
    """Reads only the three email settings; every other line is ignored."""
    found = {}
    with open(path, encoding='utf-8') as lines:
        for line in lines:
            name, separator, value = line.strip().partition('=')
            if separator and name in SETTINGS:
                if len(value) >= 2 and value[0] == value[-1] and value[0] in '"\'':
                    value = value[1:-1]
                found[name] = value
    if any(not found.get(name) for name in SETTINGS) or not re.fullmatch(r'[a-fA-F0-9]{32}', found[SETTINGS[0]]):
        raise ValueError('email settings are missing')
    return found


def build_message(job, sender, recipient, now):
    if not re.fullmatch(r'[A-Za-z0-9@_.-]{1,100}', job):
        raise ValueError('unexpected job name')
    text = (
        f'The scheduled job "{job}" failed on the Veycord server.\n\n'
        f'Time: {now} (UTC)\n\n'
        'What to do: ask for the job to be checked today. On the server, this shows what happened:\n'
        f'sudo journalctl -u {job} -n 50 --no-pager\n\n'
        'The app itself may still be running normally. No log text is included here, because logs can hold private details.\n'
    )
    return {'from': sender, 'to': recipient, 'subject': f'Veycord server: {job} failed', 'text': text}


def send(settings, message, opener=urllib.request.urlopen):
    request = urllib.request.Request(
        f'https://api.cloudflare.com/client/v4/accounts/{settings[SETTINGS[0]]}/email/sending/send',
        data=json.dumps(message).encode(),
        headers={
            'authorization': f'Bearer {settings[SETTINGS[1]]}',
            'content-type': 'application/json',
            'user-agent': 'veycord-job-alert',
        },
        method='POST',
    )
    with opener(request, timeout=15) as response:
        body = json.load(response)
    result = body.get('result') or {}
    accepted = [address.lower() for address in (result.get('delivered') or []) + (result.get('queued') or [])]
    if body.get('success') is not True or message['to'].lower() not in accepted:
        raise RuntimeError('the email service did not accept the message')


def main(arguments, opener=urllib.request.urlopen, sleep=time.sleep):
    settings_path, recipient, job = arguments
    settings = read_settings(settings_path)
    message = build_message(job, settings[SETTINGS[2]], recipient, time.strftime('%Y-%m-%d %H:%M', time.gmtime()))
    for wait in (*RETRY_AFTER_SECONDS, None):
        try:
            send(settings, message, opener)
            print(f'ALERT-SENT for {job}')
            return 0
        except Exception as error:
            # Only the kind of error is logged: its text could repeat request details.
            print(f'Alert attempt failed: {type(error).__name__}', file=sys.stderr)
            if wait is None:
                return 1
            sleep(wait)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
