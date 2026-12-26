#define _GNU_SOURCE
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
    if (argc != 5 || argv[1][0] != '/' || argv[2][0] != '/' ||
        !canonical_directory(argv[3]) || !canonical_directory(argv[4])) {
        fputs("Usage: screen-mock-launch <absolute-node> <absolute-private-cli> <project> <approved-directory>\n", stderr);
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
        close(root);
        if (granted >= 0) {
            const int inherited = 3;
            // If openat2 chose fd 3, dup2 would leave FD_CLOEXEC unchanged.
            if (dup2(granted, inherited) >= 0 && fcntl(inherited, F_SETFD, 0) == 0) {
                if (granted != inherited) close(granted);
                char *grant = NULL;
                if (asprintf(&grant, "EMVIZ_PRIVATE_MOCK_FOLDER=%s", argv[4]) >= 0) {
                    char *const args[] = { argv[1], argv[2], "serve", argv[3], NULL };
                    char *const env[] = { grant, "PATH=/usr/bin:/bin", NULL };
                    execve(argv[1], args, env);
                    free(grant);
                }
            }
            fputs("Could not start the private Screen Mock CLI.\n", stderr);
            return 1;
        }
    }
#endif
    fputs("Could not acquire the approved directory.\n", stderr);
    return 1;
}
