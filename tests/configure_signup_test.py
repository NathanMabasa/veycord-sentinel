import os, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'scripts'))
import configure_signup as setup

class ConfigureSignup(unittest.TestCase):
    def test_merge_replaces_only_named_settings(self):
        before = "# note\nKEEP='a=b'\nSENTINEL_OPEN_SIGNUP=false\nSENTINEL_OPEN_SIGNUP_DAILY_LIMIT=20\n"
        after = setup.merge(before, {'SENTINEL_OPEN_SIGNUP': 'true'})
        self.assertEqual(after, "# note\nKEEP='a=b'\nSENTINEL_OPEN_SIGNUP_DAILY_LIMIT=20\nSENTINEL_OPEN_SIGNUP='true'\n")

    def test_values_cannot_add_lines_or_quotes(self):
        for bad in ("a" * 30 + "\nSENTINEL_AUTH_ENABLED=false", "a" * 30 + "'", "a" * 30 + " b", "short"):
            self.assertFalse(setup.validate('SENTINEL_TURNSTILE_SECRET', bad))
        self.assertTrue(setup.validate('SENTINEL_TURNSTILE_SECRET', '0x' + 'a' * 33))

    def test_switch_uses_the_keys_already_there(self):
        keys = "SENTINEL_CLOUDFLARE_ACCOUNT_ID='" + 'a' * 32 + "'\nSENTINEL_CLOUDFLARE_EMAIL_TOKEN=" + 'b' * 30 + "\nSENTINEL_TURNSTILE_SITE_KEY='" + 'c' * 24 + "'\nSENTINEL_TURNSTILE_SECRET='" + 'd' * 30 + "'\nSENTINEL_EMAIL_FROM='security@veycordsentinel.com'\n"
        self.assertEqual(setup.switch(keys + 'SENTINEL_OPEN_SIGNUP=false\n', True), keys + "SENTINEL_OPEN_SIGNUP='true'\n")
        self.assertEqual(setup.switch('A=1\nSENTINEL_OPEN_SIGNUP=true\nSENTINEL_OPEN_SIGNUP_DAILY_LIMIT=20\n', False), "A=1\nSENTINEL_OPEN_SIGNUP='false'\n")
        with self.assertRaises(SystemExit):
            setup.switch(keys.replace('SENTINEL_EMAIL_FROM', 'OTHER'), True)
        with self.assertRaises(SystemExit) as refused:
            setup.switch(keys.replace('d' * 30, ''), True)
        self.assertNotIn('b' * 30, str(refused.exception))

    def test_write_makes_the_file_private(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'runtime'
            path.write_text('A=1\n')
            path.chmod(0o644)
            setup.write(path, 'A=2\n')
            self.assertEqual((path.read_text(), path.stat().st_mode & 0o777, os.listdir(folder)), ('A=2\n', 0o600, ['runtime']))

if __name__ == '__main__':
    unittest.main()
