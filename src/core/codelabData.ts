import type { BuildfileAnalysis } from './buildfileLinter';
import type { ScheduleResult } from './schedulerSim';
import type { LogInspectionReport } from './logInspector';

export interface CodelabStep {
  id: string;
  number: number;
  title: string;
  durationMin: number;
  targetTab: 'linter' | 'scheduler' | 'logs' | 'codelab';
  objective: string;
  whyQnx8: string;
  instructions: string[];
  cliCommand: string;
  checkLabel: string;
}

export const CODELAB_STEPS: CodelabStep[] = [
  {
    id: 'lab-1-migrate',
    number: 1,
    title: 'Migrate a QNX 7.1 mkifs Buildfile to QNX OS 8.0',
    durationMin: 4,
    targetTab: 'linter',
    objective: 'Eliminate all QNX 7.1 -> 8.0 breaking directives (APS removal, io-pkt -> io-sock, libc.so.6, standalone ldqnx-64.so.2).',
    whyQnx8: 'QNX OS 8.0 removed the Adaptive Partitioning Scheduler (APS), standardized on io-sock, bumped libc to libc.so.6, and decoupled ldqnx-64.so.2 from libc.so.',
    instructions: [
      'Open the mkifs Linter tab and load the "Legacy QNX 7.1 Migration (Broken)" preset.',
      'Inspect diagnostics QNX001, QNX002, QNX003, and QNX004 with exact line numbers.',
      'Fix the errors manually or click "Apply QNX 8.0 Auto-Fix" until Error Count reaches 0.',
    ],
    cliCommand: 'node cli/qnx-lens.mjs lint target/legacy-qnx71-broken.build --fix',
    checkLabel: 'Buildfile passes with 0 errors and includes standalone ldqnx-64.so.2 + io-sock',
  },
  {
    id: 'lab-2-boot-barriers',
    number: 2,
    title: 'Guarantee Deterministic Boot & Kernel Instrumentation',
    durationMin: 3,
    targetTab: 'linter',
    objective: 'Verify procnto-smp-instr, early slogger2 startup, and waitfor /dev/* synchronization barriers.',
    whyQnx8: 'Launching io-sock or sensors before slogger2 is ready drops early boot fault logs, and tracelogger requires procnto-smp-instr.',
    instructions: [
      'Confirm your buildfile boots procnto-smp-instr inside the .boot block.',
      'Confirm slogger2 starts before io-sock with waitfor /dev/slogger2 and waitfor /dev/io-sock barriers.',
      'Confirm Readiness Score reaches 100/100 (0 errors, 0 warnings).',
    ],
    cliCommand: 'node cli/qnx-lens.mjs lint target/rpi5-robotics.build --format sarif',
    checkLabel: 'Readiness Score is 100/100 with procnto-smp-instr and slogger2 active',
  },
  {
    id: 'lab-3-sporadic',
    number: 3,
    title: 'Replace Legacy APS Budgets with POSIX SCHED_SPORADIC',
    durationMin: 4,
    targetTab: 'scheduler',
    objective: 'Cap bursty telemetry threads with sched_ss_init_budget and sched_ss_repl_period so hard real-time tasks never miss deadlines.',
    whyQnx8: 'Because APS was removed in QNX OS 8.0, POSIX SCHED_SPORADIC combined with QNX Neutrino MsgSend priority inheritance provides deterministic CPU bounding.',
    instructions: [
      'Open the Real-Time Scheduler tab and observe TelemetryUpload_SS running at priority 50.',
      'Observe the amber budget-drop markers where TelemetryUpload_SS drops from prio 50 to prio 12 after exhausting initBudgetMs.',
      'Confirm BrakeActuator_IST and LidarFusion_Task complete with 0 deadline misses and CAN_ResMgr_Server receives MsgSend priority inheritance.',
    ],
    cliCommand: 'node cli/qnx-lens.mjs simulate --horizon 100',
    checkLabel: '0 deadline misses, >=1 SCHED_SPORADIC budget drop, and >=1 MsgSend priority boost',
  },
  {
    id: 'lab-4-slog2-pidin',
    number: 4,
    title: 'Triage a Chained IPC + MUTEX Stall with slog2info & pidin',
    durationMin: 3,
    targetTab: 'logs',
    objective: 'Correlate a live slog2info packet drop and MsgSend timeout with a pidin REPLY -> MUTEX dependency chain.',
    whyQnx8: 'Host-side correlation of slog2info + pidin snapshots lets teams diagnose field crashes offline without blocking the target console.',
    instructions: [
      'Open the slog2info & pidin Inspector tab with the captured Raspberry Pi 5 fault dump.',
      'Inspect the automated Root-Cause Finding linking lidar_fusion (REPLY) to can_resmgr (MUTEX).',
      'Export the Markdown Incident Brief for your engineering ticket.',
    ],
    cliCommand: 'node cli/qnx-lens.mjs inspect-logs target/sample.slog2 target/sample.pidin',
    checkLabel: 'Chained REPLY -> MUTEX stall and io-sock packet drop both detected',
  },
  {
    id: 'lab-5-ci-gate',
    number: 5,
    title: 'Enforce QNX 8.0 Readiness in GitHub Actions with SARIF 2.1.0',
    durationMin: 3,
    targetTab: 'linter',
    objective: 'Export a SARIF 2.1.0 report from QNX-Lens so every PR touching a .build file is checked on Windows, macOS, or Linux.',
    whyQnx8: 'Host-side static verification catches broken IFS buildfiles in seconds before cross-compiling or flashing an SD card / QEMU image.',
    instructions: [
      'Click "Export SARIF 2.1.0" in the mkifs Linter tab to generate a GitHub Code Scanning compatible report.',
      'Inspect target/qnx8_telemetry_probe.c and target/Makefile for the qcc aarch64le / x86_64 companion target build.',
    ],
    cliCommand: 'node cli/qnx-lens.mjs lint target/qemu-x86_64-dev.build --format sarif > qnx-lens.sarif',
    checkLabel: 'SARIF 2.1.0 report exported or verified in this session',
  },
];

export function evaluateCodelabProgress(
  analysis: BuildfileAnalysis,
  sim: ScheduleResult,
  logs: LogInspectionReport,
  sarifExported: boolean
): Record<string, boolean> {
  return {
    'lab-1-migrate': analysis.errorCount === 0 && analysis.hasStandaloneLinker && analysis.hasIoSock,
    'lab-2-boot-barriers': analysis.score === 100 && analysis.hasInstrumentedKernel && analysis.hasSlogger2,
    'lab-3-sporadic': sim.deadlineMisses === 0 && sim.budgetDrops >= 1 && sim.priorityBoosts >= 1,
    'lab-4-slog2-pidin':
      logs.findings.some((f) => f.title.includes('Chained IPC')) &&
      logs.findings.some((f) => f.title.includes('Packet Drop')),
    'lab-5-ci-gate': sarifExported,
  };
}
