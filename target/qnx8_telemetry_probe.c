/*
 * qnx8_telemetry_probe.c — QNX OS 8.0 Companion Target Probe
 * Demonstrates real POSIX SCHED_SPORADIC CPU bounding (50 -> 12 -> 50 priority
 * transition under a 6ms CPU burn against a 4ms high-priority budget) and
 * structured slogger2 logging (<sys/slog2.h>) for QNX-Lens host inspection.
 *
 * Build with QNX SDP 8.0:
 *   qcc -Vgcc_ntoaarch64le -O2 -Wall -Wextra -o qnx8_telemetry_probe qnx8_telemetry_probe.c -lslog2
 *   qcc -Vgcc_ntox86_64    -O2 -Wall -Wextra -o qnx8_telemetry_probe qnx8_telemetry_probe.c -lslog2
 *
 * Portable host smoke build (Linux/POSIX):
 *   gcc -O2 -Wall -Wextra -pthread -o qnx8_telemetry_probe qnx8_telemetry_probe.c
 */
#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __QNX__
#include <sys/neutrino.h>
#include <sys/slog2.h>
#include <sys/syspage.h>
#endif

#if defined(__QNX__) || (defined(_POSIX_THREAD_SPORADIC_SERVER) && (_POSIX_THREAD_SPORADIC_SERVER > 0))
#define QNX_LENS_HAS_SPORADIC 1
#else
#define QNX_LENS_HAS_SPORADIC 0
#endif

static uint64_t monotonic_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
}

static void add_ns(struct timespec *ts, uint64_t ns) {
    ts->tv_nsec += (long)(ns % 1000000000ULL);
    ts->tv_sec += (time_t)(ns / 1000000000ULL);
    if (ts->tv_nsec >= 1000000000L) {
        ts->tv_nsec -= 1000000000L;
        ts->tv_sec += 1;
    }
}

/* Actively burn CPU so a 4ms SCHED_SPORADIC budget is genuinely exhausted (50 -> 12) */
static volatile uint64_t g_burn_sink = 0;

static void burn_cpu_ms(uint64_t duration_ms) {
#ifdef __QNX__
    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    uint64_t target_cycles = (cps * duration_ms) / 1000ULL;
    uint64_t t0 = ClockCycles();
    while ((ClockCycles() - t0) < target_cycles) {
        g_burn_sink += 1;
    }
#else
    uint64_t target_ns = duration_ms * 1000000ULL;
    uint64_t t0 = monotonic_ns();
    while ((monotonic_ns() - t0) < target_ns) {
        g_burn_sink += 1;
    }
#endif
}

static void *sporadic_telemetry_worker(void *arg) {
    int cycles = arg ? *(int *)arg : 5;
#ifdef __QNX__
    slog2_buffer_t buf_handle;
    slog2_buffer_set_config_t cfg;
    memset(&cfg, 0, sizeof(cfg));
    cfg.buffer_set_name = "qnx_lens_probe";
    cfg.num_buffers = 1;
    cfg.verbosity_level = SLOG2_INFO;
    cfg.buffer_config[0].buffer_name = "uplink";
    cfg.buffer_config[0].num_pages = 2;

    if (slog2_register(&cfg, &buf_handle, 0) != 0) {
        fprintf(stderr, "slog2_register failed: %s\n", strerror(errno));
        return NULL;
    }
    slog2c(buf_handle, 1001, SLOG2_INFO, "QNX OS 8.0 SCHED_SPORADIC probe started");
#endif

    struct timespec next_wakeup;
    clock_gettime(CLOCK_MONOTONIC, &next_wakeup);

    for (int i = 0; i < cycles; ++i) {
        int pol_before = 0, pol_after = 0;
        struct sched_param sp_before, sp_after;
        memset(&sp_before, 0, sizeof(sp_before));
        memset(&sp_after, 0, sizeof(sp_after));

        pthread_getschedparam(pthread_self(), &pol_before, &sp_before);
        burn_cpu_ms(6); /* 6ms CPU burn > 4ms init_budget triggers 50 -> 12 demotion on QNX */
        pthread_getschedparam(pthread_self(), &pol_after, &sp_after);

        uint64_t now_ns = monotonic_ns();
#ifdef __QNX__
        slog2f(buf_handle, 1003, SLOG2_NOTICE,
               "tick=%d burn_ms=6 prio_before=%d prio_after=%d mono_ns=%llu",
               i + 1, sp_before.sched_priority, sp_after.sched_priority,
               (unsigned long long)now_ns);
#else
        printf("tick=%d burn_ms=6 prio_before=%d prio_after=%d mono_ns=%llu\n",
               i + 1, sp_before.sched_priority, sp_after.sched_priority,
               (unsigned long long)now_ns);
#endif
        add_ns(&next_wakeup, 40ULL * 1000000ULL); /* drift-free 40ms period */
        clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next_wakeup, NULL);
    }
    return NULL;
}

int main(void) {
    pthread_t tid;
    pthread_attr_t attr;
    int cycles = 5;

    if (pthread_attr_init(&attr) != 0) {
        perror("pthread_attr_init");
        return EXIT_FAILURE;
    }

#if QNX_LENS_HAS_SPORADIC
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    /* Bounded per-thread CPU budget via POSIX SCHED_SPORADIC (one replacement pattern for 7.1 APS) */
    sp.sched_priority = 50;
    sp.sched_ss_low_priority = 12;
    sp.sched_ss_max_repl = 4;
    sp.sched_ss_repl_period.tv_sec = 0;
    sp.sched_ss_repl_period.tv_nsec = 40 * 1000 * 1000; /* 40ms replenishment period */
    sp.sched_ss_init_budget.tv_sec = 0;
    sp.sched_ss_init_budget.tv_nsec = 4 * 1000 * 1000;  /* 4ms initial high-prio budget */

    int rc = pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    if (rc == 0) rc = pthread_attr_setschedpolicy(&attr, SCHED_SPORADIC);
    if (rc == 0) rc = pthread_attr_setschedparam(&attr, &sp);
    if (rc != 0) {
        fprintf(stderr, "SCHED_SPORADIC setup skipped (%s); falling back to inherited policy\n",
                strerror(rc));
        pthread_attr_setinheritsched(&attr, PTHREAD_INHERIT_SCHED);
    }
#endif

    int create_rc = pthread_create(&tid, &attr, sporadic_telemetry_worker, &cycles);
    if (create_rc != 0) {
        fprintf(stderr, "Explicit policy pthread_create failed (%s); retrying default attributes\n",
                strerror(create_rc));
        pthread_attr_destroy(&attr);
        pthread_attr_init(&attr);
        if (pthread_create(&tid, &attr, sporadic_telemetry_worker, &cycles) != 0) {
            perror("pthread_create");
            return EXIT_FAILURE;
        }
    }

    pthread_join(tid, NULL);
    pthread_attr_destroy(&attr);
    return EXIT_SUCCESS;
}
