import base64
import fcntl
import http.server
import json
import os
import pathlib
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time


repo = pathlib.Path(__file__).resolve().parents[4]
evidence = pathlib.Path(os.environ["EMVIZ_EVIDENCE_DIR"]).resolve()
if evidence == repo or repo in evidence.parents:
    raise SystemExit("Evidence must be outside the checkout.")
evidence.mkdir(parents=True, exist_ok=True)

ipv4 = pathlib.Path("/proc/net/route").read_text().splitlines()[1:]
ipv6 = pathlib.Path("/proc/net/ipv6_route").read_text().splitlines()
if any(line.split()[0] != "lo" for line in ipv4) or any(line.split()[-1] != "lo" for line in ipv6):
    raise SystemExit("Run inside a network namespace without non-loopback routes.")

codex = shutil.which("codex")
if not codex:
    raise SystemExit("Codex CLI 0.159.2 is required.")
version = subprocess.run(
    [codex, "--version"], capture_output=True, text=True, check=True,
    env={"HOME": "/nonexistent", "CODEX_HOME": "/nonexistent", "PATH": os.environ.get("PATH", "")},
)
if version.stdout.strip() != "codex-cli 0.159.2":
    raise SystemExit("Codex CLI 0.159.2 is required.")


def jwt(payload):
    def encode(value):
        data = json.dumps(value, separators=(",", ":")).encode()
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

    return f"{encode({'alg': 'none', 'typ': 'JWT'})}.{encode(payload)}.c2ln"


sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
fcntl.ioctl(sock.fileno(), 0x8914, struct.pack("16sH14s", b"lo", 0x41, b""))
sock.close()
state = {"refresh": 0, "model": 0, "tool_names": set()}


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/oauth/token":
            state["refresh"] += 1
        else:
            state["model"] += 1
            state["tool_names"].update(
                tool.get("name", "") for tool in payload.get("tools", []) if isinstance(tool, dict)
            )
        data = b'{"error":{"code":"unauthorized"}}'
        self.send_response(401)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    for token_case in ("expired", "fresh"):
        state.update(refresh=0, model=0, tool_names=set())
        with tempfile.TemporaryDirectory(prefix="isolated-refresh-") as directory:
            root = pathlib.Path(directory)
            home = root / "home"
            home.mkdir()
            auth = root / "fake-auth.json"
            original = {
                "OPENAI_API_KEY": None,
                "tokens": {
                    "id_token": jwt({"sub": "fake-user"}),
                    "access_token": jwt({"sub": "fake-user", "exp": int(time.time()) + (3600 if token_case == "fresh" else -3600)}),
                    "refresh_token": "fake-old-refresh",
                    "account_id": "fake-account",
                },
                "last_refresh": "2026-01-01T00:00:00Z",
            }
            auth.write_text(json.dumps(original))
            auth.chmod(0o600)
            helper = (repo / "packages/cli/src/consultation-sandbox.py").read_text()
            needle = "'--config', 'web_search=\"disabled\"', '-']"
            model = (
                "'-c', 'model_provider=\"localstub\"', '-c', 'model=\"gpt-5\"', "
                "'-c', 'model_providers.localstub.name=\"localstub\"', "
                f"'-c', 'model_providers.localstub.base_url=\"http://127.0.0.1:{server.server_port}/v1\"', "
                "'-c', 'model_providers.localstub.wire_api=\"responses\"', "
                "'-c', 'model_providers.localstub.requires_openai_auth=true', "
            )
            assert helper.count(needle) == 1
            helper = helper.replace(needle, "'--config', 'web_search=\"disabled\"', " + model + "'-']")
            if "--break-refresh" in sys.argv:
                blocked = "'CODEX_REFRESH_TOKEN_URL_OVERRIDE': 'http://127.0.0.1:0/oauth/token'"
                assert helper.count(blocked) == 1
                fake_endpoint = f"'CODEX_REFRESH_TOKEN_URL_OVERRIDE': 'http://127.0.0.1:{server.server_port}/oauth/token'"
                helper = helper.replace(blocked, fake_endpoint)
            script = root / "sandbox.py"
            script.write_text(helper)
            run = subprocess.run(
                ["python3", "-I", "-S", str(script), os.path.realpath(codex), str(home), str(auth)],
                input="Review C-17 payment status.",
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                timeout=90,
                env={"PATH": os.environ.get("PATH", "")},
            )
            result = {
                "case": token_case,
                "exit": run.returncode,
                "refreshEndpointCalls": state["refresh"],
                "modelEndpointCalls": state["model"],
                "toolNames": sorted(state["tool_names"]),
                "fakeAuthUnchanged": json.loads(auth.read_text()) == original,
                "symlinkRetained": (home / ".codex/auth.json").is_symlink(),
                "blockedEndpointMentioned": "127.0.0.1:0/oauth/token" in run.stderr,
                "http401": "401" in run.stderr,
                "stderrContainsFakeRefresh": "fake-old-refresh" in run.stderr,
                "stdoutContainsFakeRefresh": "fake-old-refresh" in run.stdout,
            }
            (evidence / f"isolated-no-refresh-{token_case}.json").write_text(json.dumps(result, indent=2))
            print(json.dumps(result))
            assert result["exit"] != 0 and result["modelEndpointCalls"] > 0
            assert result["refreshEndpointCalls"] == 0 and result["fakeAuthUnchanged"]
            assert result["symlinkRetained"] and result["blockedEndpointMentioned"]
            assert result["toolNames"] == ["request_user_input"]
            assert not result["stderrContainsFakeRefresh"] and not result["stdoutContainsFakeRefresh"]
finally:
    server.shutdown()
    thread.join()
    server.server_close()
