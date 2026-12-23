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

    def test_write_keeps_private_permissions(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'runtime'
            path.write_text('A=1\n')
            path.chmod(0o600)
            setup.write(path, 'A=2\n')
            self.assertEqual((path.read_text(), path.stat().st_mode & 0o777, os.listdir(folder)), ('A=2\n', 0o600, ['runtime']))

if __name__ == '__main__':
    unittest.main()
