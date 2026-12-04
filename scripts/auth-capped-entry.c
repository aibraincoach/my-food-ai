/* Local test tooling only. Build on aarch64; no libc or dynamic loader.
 * crun resets inherited affinity. Confine before exec; fail closed on any error.
 * Linux raw getpriority returns 20 - nice, so nice 19 reads back as 1.
 */
#include <asm/unistd.h>
#if !defined(__aarch64__)
#error This launcher is for the aarch64 test host only.
#endif
static long call(long nr, long a, long b, long c) {
    register long x8 __asm__("x8") = nr;
    register long x0 __asm__("x0") = a;
    register long x1 __asm__("x1") = b;
    register long x2 __asm__("x2") = c;
    __asm__ volatile("svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2) : "memory", "cc");
    return x0;
}
__attribute__((noreturn)) static void fail(void) {
    call(__NR_exit_group, 121, 0, 0);
    __builtin_unreachable();
}
__attribute__((used,noreturn)) void launch(long *stack) {
    unsigned long mask = 3, observed = 0;
    if (call(__NR_sched_setaffinity, 0, sizeof(mask), (long)&mask) != 0) fail();
    /* 19 is the lowest scheduling priority: this never increases priority. */
    if (call(__NR_setpriority, 0, 0, 19) != 0) fail();
    if (call(__NR_sched_getaffinity, 0, sizeof(observed), (long)&observed) <= 0 || observed != 3) fail();
    if (call(__NR_getpriority, 0, 0, 0) != 1) fail();
    long argc = stack[0];
    if (argc < 2) fail();
    char **argv = (char **)(stack + 1);
    char **envp = argv + argc + 1;
    call(__NR_execve, (long)"/usr/local/bin/auth", (long)(argv + 1), (long)envp);
    fail();
}
/* Read the original Linux process stack before C creates its own frame. */
__asm__(".global _start\n_start:\nmov x0, sp\nb launch\n");
