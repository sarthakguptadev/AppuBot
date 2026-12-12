// appubot-spawn: runs a command as a program of its own in macOS's eyes, not as part of AppuBot, so it doesn't share
// AppuBot's privacy permissions (Screen Recording, Accessibility, Input Monitoring). macOS gives a program the
// permissions of the app that started it (its "responsible" process) unless it is started disclaiming that; this
// replaces itself with the command so started (same pid, stdio and environment).
//
//   appubot-spawn <command> [args...]
//
// Exits 126 when this macOS can't start a program that way and 127 when the command can't be run; either way the
// command never runs with AppuBot's permissions.
#include <dlfcn.h>
#include <spawn.h>
#include <stdio.h>
#include <string.h>

extern char **environ;

#ifndef POSIX_SPAWN_SETEXEC
#define POSIX_SPAWN_SETEXEC 0x0040
#endif

typedef int (*disclaim_fn)(posix_spawnattr_t *attrs, int disclaim);

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: appubot-spawn <command> [args...]\n");
    return 64;
  }
  disclaim_fn disclaim = (disclaim_fn)dlsym(RTLD_DEFAULT, "responsibility_spawnattrs_setdisclaim");
  posix_spawnattr_t attr;
  if (!disclaim || posix_spawnattr_init(&attr) != 0 || disclaim(&attr, 1) != 0) {
    fprintf(stderr, "appubot-spawn: this macOS can't start %s apart from AppuBot\n", argv[1]);
    return 126;
  }
  posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETEXEC);
  int rc = posix_spawnp(NULL, argv[1], NULL, &attr, argv + 1, environ);
  fprintf(stderr, "appubot-spawn: %s: %s\n", argv[1], strerror(rc));
  return 127;
}
