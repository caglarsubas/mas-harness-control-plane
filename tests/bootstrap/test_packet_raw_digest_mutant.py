from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "ci/run_packet_argv.py"
PINS = ROOT / "tests/bootstrap/test_packet_raw_digest.py"
CRLF_GUARD = '    if b"\\r\\n" in raw:\n        raise PacketTransportError("packet has CRLF line endings")\n'
PRIVATE_NAMES = ("_ctrl_console_honest_pins", "_ctrl_console_honest_control_runner", "_ctrl_console_honest_mutant_runner")


def load(name: str, path: Path) -> ModuleType:
    """Import a file under a private name; any failure is an error, never a red result."""

    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"cannot load {path.name}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class RefusalPinMutantTests(unittest.TestCase):
    def tearDown(self) -> None:
        for name in PRIVATE_NAMES:
            sys.modules.pop(name, None)

    def test_the_crlf_pin_fails_by_name_only_when_its_guard_is_removed(self) -> None:
        pins = load(PRIVATE_NAMES[0], PINS)
        source = RUNNER.read_text(encoding="utf-8")
        self.assertEqual(source.count(CRLF_GUARD), 1, "the CRLF guard must be found exactly once")
        mutant_source = source.replace(CRLF_GUARD, "", 1)
        self.assertNotIn("packet has CRLF line endings", mutant_source)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            control_path = root / "control_runner.py"
            mutant_path = root / "mutant_runner.py"
            control_path.write_text(source, encoding="utf-8")
            mutant_path.write_text(mutant_source, encoding="utf-8")
            control = load(PRIVATE_NAMES[1], control_path)
            mutant = load(PRIVATE_NAMES[2], mutant_path)
            pins.check_refusals(control)
            with self.assertRaises(AssertionError) as caught:
                pins.check_refusals(mutant)
        self.assertIn("packet has CRLF line endings", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
