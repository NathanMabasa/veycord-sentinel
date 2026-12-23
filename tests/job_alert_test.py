import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import job_alert

TOKEN = 'synthetic-token-for-tests-only'
ACCOUNT = 'a' * 32
JOB = 'vps-db-backup@veycord.service'
TO = 'operator@example.com'


class JobAlertTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'settings'
        self.write(f'DATABASE_URL=postgresql://synthetic-database-secret\nSENTINEL_CLOUDFLARE_ACCOUNT_ID={ACCOUNT}\n'
                   f'SENTINEL_CLOUDFLARE_EMAIL_TOKEN="{TOKEN}"\n# note\nSENTINEL_EMAIL_FROM=security@example.com\n')
        self.requests = []
        self.waits = []

    def write(self, text):
        self.path.write_text(text)

    def opener(self, *answers):
        queue = list(answers)

        def open_request(request, timeout):
            self.requests.append(request)
            answer = queue.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return io.BytesIO(json.dumps(answer).encode())
        return open_request

    def run_alert(self, *answers, job=JOB):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = job_alert.main([str(self.path), TO, job], self.opener(*answers), self.waits.append)
        return code, out.getvalue() + err.getvalue()

    def test_sends_one_message_without_other_settings(self):
        code, output = self.run_alert({'success': True, 'result': {'queued': [TO.upper()]}})
        self.assertEqual(code, 0)
        self.assertEqual(output, f'ALERT-SENT for {JOB}\n')
        request = self.requests[0]
        self.assertEqual(request.full_url, f'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/email/sending/send')
        self.assertEqual(request.get_header('Authorization'), f'Bearer {TOKEN}')
        body = json.loads(request.data)
        self.assertEqual((body['to'], body['from']), (TO, 'security@example.com'))
        self.assertIn(JOB, body['subject'])
        self.assertNotIn('synthetic', request.data.decode())

    def test_tries_again_and_never_prints_error_text(self):
        code, output = self.run_alert(OSError(TOKEN), {'success': False}, {'success': True, 'result': {'delivered': [TO]}})
        self.assertEqual((code, self.waits), (0, [30, 120]))
        self.assertNotIn(TOKEN, output)

    def test_gives_up_with_a_failure(self):
        refused = {'success': True, 'result': {'permanent_bounces': [TO]}}
        code, _ = self.run_alert(refused, refused, refused, refused)
        self.assertEqual((code, len(self.requests)), (1, 4))

    def test_rejects_missing_settings_and_odd_job_names(self):
        with self.assertRaises(ValueError):
            self.run_alert(job='bad\nSubject: x')
        self.write(f'SENTINEL_CLOUDFLARE_ACCOUNT_ID=../../other\nSENTINEL_CLOUDFLARE_EMAIL_TOKEN={TOKEN}\nSENTINEL_EMAIL_FROM=a@example.com\n')
        with self.assertRaises(ValueError):
            self.run_alert()
        self.assertEqual(self.requests, [])


if __name__ == '__main__':
    unittest.main()
