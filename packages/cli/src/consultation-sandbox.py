import ctypes
import os
import sys

if sys.platform != 'linux' or os.uname().machine not in ('x86_64', 'aarch64') or len(sys.argv) < 4:
    raise SystemExit('The consultation sandbox requires Linux, an Agent executable, and a scratch home.')

agent, home, auth = sys.argv[1:4]
libc = ctypes.CDLL(None, use_errno=True)
create, add, restrict = 444, 445, 446
abi = libc.syscall(create, 0, 0, 1)
if abi < 3:
    raise SystemExit('The consultation sandbox requires Landlock ABI 3 or later.')

execute, write_file, read_file, read_dir = 1, 2, 4, 8
handled = (1 << 14) - 1

class Ruleset(ctypes.Structure):
    _fields_ = [('handled_access_fs', ctypes.c_uint64)]

class PathBeneath(ctypes.Structure):
    _fields_ = [('allowed_access', ctypes.c_uint64), ('parent_fd', ctypes.c_int32)]

rules = Ruleset(handled)
fd = libc.syscall(create, ctypes.byref(rules), ctypes.sizeof(rules), 0)
if fd < 0:
    raise OSError(ctypes.get_errno(), 'Cannot create the consultation sandbox')

def allow(path, rights):
    pathfd = os.open(path, os.O_PATH | os.O_CLOEXEC)
    try:
        rule = PathBeneath(rights, pathfd)
        if libc.syscall(add, fd, 1, ctypes.byref(rule), 0) < 0:
            raise OSError(ctypes.get_errno(), 'Cannot configure the consultation sandbox')
    finally:
        os.close(pathfd)

codex_home = os.path.join(home, '.codex')
os.makedirs(codex_home, mode=0o700, exist_ok=True)
if auth and os.path.isfile(auth):
    os.symlink(auth, os.path.join(codex_home, 'auth.json'))
    allow(auth, read_file)
allow(agent, execute | read_file)
allow(home, handled & ~execute)
for path in ['/etc/ssl/certs', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf', '/dev/null', '/dev/urandom']:
    if os.path.exists(path):
        allow(path, read_file | (write_file if path == '/dev/null' else 0) | (read_dir if os.path.isdir(path) else 0))
if libc.prctl(38, 1, 0, 0, 0) != 0 or libc.syscall(restrict, fd, 0) != 0:
    raise OSError(ctypes.get_errno(), 'Cannot enforce the consultation sandbox')
os.close(fd)
os.chdir(home)
if len(sys.argv) == 5 and sys.argv[4] == '--version':
    os.execve(agent, [agent, '--version'], {'HOME': home, 'CODEX_HOME': codex_home, 'TMPDIR': home, 'PATH': ''})
# Codex 0.159.2 uses this override for refresh; port zero cannot contact the token service.
os.execve(agent, [agent, 'exec', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--sandbox', 'read-only',
                  '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'browser_use',
                  '--disable', 'browser_use_external', '--disable', 'browser_use_full_cdp_access',
                  '--disable', 'computer_use', '--disable', 'in_app_browser', '--disable', 'image_generation',
                  '--disable', 'code_mode_host', '--disable', 'skill_search', '--disable', 'tool_suggest',
                  '--disable', 'sleep_tool', '--disable', 'view_image', '--disable', 'goals',
                  '--disable', 'plugins', '--disable', 'apps', '--disable', 'remote_plugin', '--config', 'web_search="disabled"', '-'], {
    'HOME': home, 'CODEX_HOME': codex_home, 'TMPDIR': home, 'PATH': '',
    'CODEX_REFRESH_TOKEN_URL_OVERRIDE': 'http://127.0.0.1:0/oauth/token'
})
