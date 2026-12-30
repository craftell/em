#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

static int canonical_directory(const char *name) {
    if (name[0] != '/') return 0;
    const char *part = name + 1;
    for (const char *scan = part;; scan++) {
        unsigned char c = (unsigned char)*scan;
        if (c == '/' || c == 0) {
            size_t n = (size_t)(scan - part);
            if (!n || (n == 1 && part[0] == '.') || (n == 2 && part[0] == '.' && part[1] == '.')) return 0;
            if (!c) return 1;
            part = scan + 1;
        } else if (c == '\\' || c < 32 || c == 127) return 0;
    }
}

int main(int argc, char **argv) {
    const int urls = argc == 7 && strcmp(argv[6], "--screen-mock-https") == 0;
    if ((argc != 6 && !urls) || argv[1][0] != '/' || argv[2][0] != '/' ||
        !canonical_directory(argv[3]) || !canonical_directory(argv[4])) {
        fputs("Usage: screen-mock-launch <absolute-node> <absolute-cli> <project> <approved-directory> <host> [--screen-mock-https]\n", stderr);
        return 1;
    }
#if defined(SYS_openat2)
    // The operator selects this directory, including its mount. The Reader forbids mount crossings below it.
    const struct open_how how = {
        .flags = O_PATH | O_DIRECTORY | O_CLOEXEC,
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS,
    };
    int root = open("/", O_PATH | O_DIRECTORY | O_CLOEXEC);
    if (root >= 0) {
        int granted = (int)syscall(SYS_openat2, root, argv[4] + 1, &how, sizeof how);
        int lookup_error = errno;
        close(root);
        if (granted >= 0) {
            const int inherited = 3;
            // If openat2 chose fd 3, dup2 would leave FD_CLOEXEC unchanged.
            if (dup2(granted, inherited) >= 0 && fcntl(inherited, F_SETFD, 0) == 0) {
                if (granted != inherited) close(granted);
                char *grant = NULL;
                // The one variable the server inherits: it keeps drafts where a plain `serve` of the project does.
                const char *state = getenv("XDG_STATE_HOME");
                char *kept = NULL;
                if (asprintf(&grant, "EMVIZ_SCREEN_MOCK_GRANT=%s", argv[4]) >= 0 &&
                    (!state || state[0] != '/' || asprintf(&kept, "XDG_STATE_HOME=%s", state) >= 0)) {
                    char *const args[] = { argv[1], argv[2], "--internal-screen-mock-serve", argv[3], argv[5], urls ? argv[6] : NULL, NULL };
                    char *const env[] = { grant, "PATH=/usr/bin:/bin", kept, NULL };
                    execve(argv[1], args, env);
                    free(grant);
                    free(kept);
                }
            }
            fputs("Could not start the Screen Mock CLI.\n", stderr);
            return 1;
        }
        if (lookup_error == ENOSYS || lookup_error == EINVAL || lookup_error == EPERM) return 69;
    }
    return 78;
#else
    return 69;
#endif
}
