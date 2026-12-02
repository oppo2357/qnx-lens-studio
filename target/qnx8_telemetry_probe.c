/*
 * qnx8_telemetry_probe.c — QNX OS 8.0 Companion Target Probe
 * Demonstrates POSIX SCHED_SPORADIC CPU bounding (replacing legacy QNX 7.1 APS)
 * and structured slogger2 logging (<sys/slog2.h>) for QNX-Lens host inspection.
 *
 * Build with QNX SDP 8.0:
 *   qcc -Vgcc_ntoaarch64le -O2 -Wall -Wextra -o qnx8_telemetry_probe qnx8_telemetry_probe.c -lslog2
 *   qcc -Vgcc_ntox86_64    -O2 -Wall -Wextra -o qnx8_telemetry_probe qnx8_telemetry_probe.c -lslog2
 */
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __QNX__
#include <sys/neutrino.h>
#include <sys/slog2.h>
#endif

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

    for (int i = 0; i < cycles; ++i) {
        struct timespec ts;
        clock_gettime(CLOCK_MONOTONIC, &ts);
#ifdef __QNX__
        slog2f(buf_handle, 1002, SLOG2_INFO,
               "telemetry_tick=%d mono_sec=%ld mono_nsec=%ld",
               i + 1, (long)ts.tv_sec, (long)ts.tv_nsec);
#else
        printf("telemetry_tick=%d mono_sec=%ld mono_nsec=%ld\n",
               i + 1, (long)ts.tv_sec, (long)ts.tv_nsec);
#endif
        usleep(40000); /* 40ms period */
    }
    return NULL;
}

int main(void) {
    pthread_t tid;
    pthread_attr_t attr;
    struct sched_param sp;
    int cycles = 5;

    pthread_attr_init(&attr);
    memset(&sp, 0, sizeof(sp));

#if defined(_POSIX_THREAD_SPORADIC_SERVER) || defined(__QNX__)
    /* Replace legacy QNX 7.1 APS bandwidth partition with POSIX SCHED_SPORADIC */
    sp.sched_priority = 50;
    sp.sched_ss_low_priority = 12;
    sp.sched_ss_max_repl = 4;
    sp.sched_ss_repl_period.tv_sec = 0;
    sp.sched_ss_repl_period.tv_nsec = 40 * 1000 * 1000; /* 40ms */
    sp.sched_ss_init_budget.tv_sec = 0;
    sp.sched_ss_init_budget.tv_nsec = 4 * 1000 * 1000;  /* 4ms high-prio budget */

    pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&attr, SCHED_SPORADIC);
    pthread_attr_setschedparam(&attr, &sp);
#endif

    if (pthread_create(&tid, &attr, sporadic_telemetry_worker, &cycles) != 0) {
        /* Fallback when running unprivileged on non-root target shell */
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
