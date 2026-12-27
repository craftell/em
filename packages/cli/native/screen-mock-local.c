#define _GNU_SOURCE
#include <stdio.h>

#if defined(__linux__) && __has_include(<linux/openat2.h>)
#include <errno.h>
#include <fcntl.h>
#include <linux/magic.h>
#include <linux/openat2.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/vfs.h>
#include <unistd.h>
#endif

enum { unreadable = 1, unavailable = 2, missing = 3, file_limit = 4, invalid_image = 5 };

#if defined(SYS_openat2)
// Descriptor 3 comes from the caller's approval, not from the model reference.
static const int approved_directory = 3;
static unsigned char bytes[2 * 1024 * 1024 + 1];

static int open_regular(int entry) {
    struct stat selected;
    if (fstat(entry, &selected) < 0 || !S_ISREG(selected.st_mode)) return -1;

    // Reopen the pinned regular inode, not the path that originally named it.
    int descriptors = open("/proc/self/fd", O_PATH | O_DIRECTORY | O_CLOEXEC);
    if (descriptors < 0) return -1;
    struct statfs filesystem;
    int file = -1;
    if (fstatfs(descriptors, &filesystem) == 0 && filesystem.f_type == PROC_SUPER_MAGIC) {
        char descriptor[32];
        snprintf(descriptor, sizeof descriptor, "%d", entry);
        file = openat(descriptors, descriptor, O_RDONLY | O_NONBLOCK | O_NOCTTY | O_CLOEXEC);
    }
    close(descriptors);
    if (file < 0) return -1;

    struct stat reopened;
    if (fstat(file, &reopened) == 0 && S_ISREG(reopened.st_mode) &&
        reopened.st_dev == selected.st_dev && reopened.st_ino == selected.st_ino) return file;
    close(file);
    return -1;
}

static int copy_image(int file) {
    size_t size = 0;
    while (size < sizeof bytes) {
        ssize_t count = read(file, bytes + size, sizeof bytes - size);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) return unreadable;
        if (count == 0) break;
        size += (size_t)count;
    }
    if (size == 0) return invalid_image;
    if (size == sizeof bytes) return file_limit;
    return fwrite(bytes, 1, size, stdout) == size && fflush(stdout) == 0 ? 0 : unreadable;
}

static int read_from_approval(const char *reference) {
    struct stat directory;
    if (fstat(approved_directory, &directory) < 0 || !S_ISDIR(directory.st_mode)) return unreadable;

    const struct open_how how = {
        .flags = O_PATH | O_CLOEXEC,
        .resolve = RESOLVE_BENEATH | RESOLVE_NO_SYMLINKS | RESOLVE_NO_XDEV,
    };
    int entry = (int)syscall(SYS_openat2, approved_directory, reference, &how, sizeof how);
    if (entry < 0) {
        // A runtime that cannot enforce the lookup must not retry without the policy.
        if (errno == ENOSYS || errno == EINVAL || errno == EPERM) return unavailable;
        return errno == ENOENT ? missing : unreadable;
    }
    int file = open_regular(entry);
    close(entry);
    if (file < 0) return unreadable;
    int status = copy_image(file);
    close(file);
    return status;
}
#endif

int main(int argc, char **argv) {
#if defined(SYS_openat2)
    if (argc != 2 || !argv[1][0]) return unreadable;
    return read_from_approval(argv[1]);
#else
    (void)argc;
    (void)argv;
    return unavailable;
#endif
}
