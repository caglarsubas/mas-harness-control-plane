from __future__ import annotations

import hashlib
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[2]
PATH = ROOT / "ci/run_packet_argv.py"
SPEC = importlib.util.spec_from_file_location("run_packet_argv", PATH)
assert SPEC and SPEC.loader
runner = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = runner
SPEC.loader.exec_module(runner)

LF_TEXT = 'id: FIXTURE-001\nobjective: "raw byte digest fixture"\noffline: [["make", "fixture"]]\n'
LF_BYTES = LF_TEXT.encode("utf-8")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_refusals(module: ModuleType) -> None:
    """Pin every packet refusal to the given runner's own message and exception class."""

    case = unittest.TestCase()
    refused = module.PacketTransportError
    first = LF_BYTES.index(b"\n")
    reads = (
        ("crlf.yaml", LF_BYTES.replace(b"\n", b"\r\n"), "packet has CRLF line endings"),
        ("bare-cr.yaml", LF_BYTES[:first] + b"\r" + LF_BYTES[first + 1 :], "packet has a bare carriage return"),
        ("bom.yaml", b"\xef\xbb\xbf" + LF_BYTES, "packet starts with a UTF-8 byte order mark"),
        ("invalid.yaml", LF_BYTES[:4] + b"\xff" + LF_BYTES[4:], "packet is not strict UTF-8"),
    )
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        for name, data, message in reads:
            case.assertNotEqual(sha256(data), sha256(LF_BYTES), name)
            path = root / name
            path.write_bytes(data)
            with case.assertRaisesRegex(refused, message):
                module.read_packet_text(path)
        path = root / "packet.yaml"
        path.write_bytes(LF_BYTES)
        digest = sha256(LF_BYTES)
        module.verify_packet_digest(path, digest)
        path.write_bytes(LF_BYTES.replace(b"\n", b"\r\n"))
        with case.assertRaisesRegex(refused, "packet has CRLF line endings"):
            module.verify_packet_digest(path, digest)
        path.write_bytes(LF_BYTES + b"\n")
        with case.assertRaisesRegex(refused, "packet authority changed during execution"):
            module.verify_packet_digest(path, digest)


class PacketRawDigestTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)

    def tearDown(self) -> None:
        self.temporary.cleanup()

    def write(self, name: str, data: bytes) -> Path:
        path = self.root / name
        path.write_bytes(data)
        return path

    def test_lf_packet_digest_is_raw_sha256(self) -> None:
        path = self.write("lf.yaml", LF_BYTES)
        text, digest = runner.read_packet_text(path)
        self.assertEqual(text, LF_TEXT)
        self.assertEqual(digest, sha256(path.read_bytes()))

    def test_bare_cr_fixture_keeps_the_lf_length(self) -> None:
        first = LF_BYTES.index(b"\n")
        bare_cr = LF_BYTES[:first] + b"\r" + LF_BYTES[first + 1 :]
        self.assertEqual(len(bare_cr), len(LF_BYTES))

    def test_every_refusal_is_pinned_to_the_runner_message(self) -> None:
        check_refusals(runner)


if __name__ == "__main__":
    unittest.main()
