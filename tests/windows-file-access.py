"""Run on Windows by .github/workflows/windows-file-access.yml: the client's setup of ChatGPT's file access, for real. What it finds is
written as notices, which anyone can read on the run's page."""
import importlib.util
import os
import pathlib
import subprocess
import shutil
import sys
import traceback

spec = importlib.util.spec_from_file_location("oq", pathlib.Path(__file__).resolve().parent.parent / "client" / "oq.py")
oq = importlib.util.module_from_spec(spec)
spec.loader.exec_module(oq)


def tell(kind, text):
    print(f"::{kind}::" + str(text).replace("%", "%25").replace("\r", "").replace("\n", "%0A")[:3000], flush=True)


KEY = oq.config_path()
KEY.parent.mkdir(parents=True, exist_ok=True)
KEY.write_text("KEEP-OUT", encoding="utf-8")
codex = shutil.which("codex")
tell("notice", f"codex: {codex} {subprocess.run([codex, '--version'], capture_output=True, text=True).stdout}")
try:
    assert oq.codex_files() == "off", "before the setup, the client says that files cannot be opened"
    tell("notice", f"check before the setup: {oq.codex_files_check(codex)}")
    oq.allow_codex_files()
    assert oq.codex_files() == "on"
    assert oq.codex_files_check(codex) is None
    config = (oq.codex_home() / "config.toml").read_text(encoding="utf-8")
    tell("notice", f"the setup works. Settings of Codex: {config}")
    # A task's folder is readable at once, without waiting for Codex: it inherits the permission of the work folder.
    with oq.ai_folder("inherit-") as folder:
        rights = subprocess.run(["icacls", folder], capture_output=True, text=True).stdout
        assert "CodexSandboxUsers:(I)(OI)(CI)(RX)" in rights, f"a new folder is closed to the accounts of Codex: {rights}"
    # The client's own key must stay out of reach, and stay readable by the client.
    def read(path):
        p = subprocess.run([codex, "sandbox", "--", "cmd.exe", "/d", "/c", "type", str(path)], capture_output=True, text=True, stdin=subprocess.DEVNULL, cwd=oq.ai_work_root())
        return "KEEP-OUT" in p.stdout
    new, near = oq.data_dir() / "later.txt", oq.data_dir().parent / "elsewhere.txt"
    for path in (new, near):
        path.write_text("KEEP-OUT", encoding="utf-8")
    assert not read(KEY), "the key, there before the setup, can be read from the sandbox"
    assert not read(new), "a file written later in the client's folder can be read from the sandbox"
    assert KEY.read_text(encoding="utf-8") == "KEEP-OUT", "the client reads its own key"
    KEY.write_text("KEEP-OUT 2", encoding="utf-8")
    tell("notice", f"the client's folder {oq.data_dir()} is out of reach; a file beside it is {'read' if read(near) else 'refused too'}")
    p = subprocess.run([codex, "sandbox", "uninstall"], capture_output=True, text=True, stdin=subprocess.DEVNULL)
    tell("notice", f"uninstall: {p.returncode} {p.stdout} {p.stderr}")
    tell("notice", f"check after uninstall: {oq.codex_files_check(codex)}")
except Exception:
    log = oq.data_dir() / "file-access.log"
    tell("error", traceback.format_exc() + "\nLOG: " + (log.read_text(encoding="utf-8", errors="replace") if log.exists() else "none"))
    sys.exit(1)
