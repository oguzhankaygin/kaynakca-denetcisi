import unittest

from parite_uret import FIXTURE, generate


class ParityFixtureTests(unittest.TestCase):
    def test_fixture_is_current(self):
        self.assertTrue(FIXTURE.read_text(encoding="utf-8") == generate(),
                        "Parite dosyasını python3 tests/parite_uret.py ile yenileyin.")
