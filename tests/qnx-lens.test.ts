import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  BUILDFILE_PRESETS,
  lintBuildfile,
  autoFixBuildfile,
  toSarif,
} from '../src/core/buildfileLinter';
import { DEFAULT_THREADS, simulateQnxSchedule } from '../src/core/schedulerSim';
import {
  SAMPLE_SLOG2_CAPTURE,
  SAMPLE_PIDIN_CAPTURE,
  inspectQnxLogs,
  buildIncidentMarkdown,
} from '../src/core/logInspector';
import { evaluateCodelabProgress } from '../src/core/codelabData';

describe('QNX-Lens Buildfile Linter (QNX OS 8.0)', () => {
  it('flags all QNX 7.1 -> 8.0 migration traps in the broken preset', () => {
    const broken = BUILDFILE_PRESETS.find((p) => p.id === 'broken-qnx71')!;
    const res = lintBuildfile(broken.source);
    const rules = new Set(res.diagnostics.map((d) => d.ruleId));

    expect(rules.has('QNX001')).toBe(true); // APS removed in QNX 8.0
    expect(rules.has('QNX002')).toBe(true); // io-pkt -> io-sock
    expect(rules.has('QNX003')).toBe(true); // libc.so.5 & legacy ldqnx symlink
    expect(rules.has('QNX004')).toBe(true); // missing standalone ldqnx-64.so.2
    expect(rules.has('QNX006')).toBe(true); // missing slogger2
    expect(rules.has('QNX008')).toBe(true); // 0777 perms
    expect(rules.has('QNX009')).toBe(true); // tracelogger without procnto-smp-instr
    expect(rules.has('QNX010')).toBe(true); // duplicate bin/ksh
    expect(rules.has('QNX011')).toBe(true); // missing PATH / LD_LIBRARY_PATH
    expect(rules.has('QNX012')).toBe(true); // [perms = 0777] whitespace
    expect(res.errorCount).toBeGreaterThanOrEqual(6);
    expect(res.score).toBe(0);
  });

  it('auto-fixes the broken QNX 7.1 buildfile to 100/100 QNX 8.0 readiness', () => {
    const broken = BUILDFILE_PRESETS.find((p) => p.id === 'broken-qnx71')!;
    const { fixed, changes } = autoFixBuildfile(broken.source);
    const after = lintBuildfile(fixed);

    expect(changes.length).toBeGreaterThanOrEqual(6);
    expect(after.errorCount).toBe(0);
    expect(after.warningCount).toBe(0);
    expect(after.score).toBe(100);
    expect(after.hasIoSock).toBe(true);
    expect(after.hasSlogger2).toBe(true);
    expect(after.hasStandaloneLinker).toBe(true);
    expect(after.hasInstrumentedKernel).toBe(true);
  });

  it('scores both clean QNX 8.0 reference presets at 100/100', () => {
    for (const id of ['rpi5-robotics', 'qemu-x86-64']) {
      const preset = BUILDFILE_PRESETS.find((p) => p.id === id)!;
      const res = lintBuildfile(preset.source);
      expect(res.score).toBe(100);
      expect(res.errorCount).toBe(0);
      expect(res.warningCount).toBe(0);
    }
  });

  it('flags missing procnto microkernel (QNX005) and boot waitfor races (QNX007)', () => {
    const src = `[virtual=x86_64,elf] .boot = {
  startup-x86 -v
}
[+script] .script = {
  PATH=/proc/boot
  LD_LIBRARY_PATH=/proc/boot
  slogger2 &
  io-sock -d e1000 &
}
/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2
`;
    const res = lintBuildfile(src);
    const rules = res.diagnostics.map((d) => d.ruleId);
    expect(rules).toContain('QNX005');
    expect(rules.filter((r) => r === 'QNX007').length).toBe(2);
  });

  it('emits valid SARIF 2.1.0 structure', () => {
    const broken = BUILDFILE_PRESETS.find((p) => p.id === 'broken-qnx71')!;
    const sarif = toSarif('legacy.build', lintBuildfile(broken.source)) as {
      version: string;
      runs: Array<{ results: unknown[] }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0].results.length).toBeGreaterThanOrEqual(8);
  });
});

describe('QNX OS 8.0 SCHED_SPORADIC & Priority Inheritance Simulator', () => {
  it('bounds bursty telemetry with SCHED_SPORADIC and applies MsgSend priority boost with 0 deadline misses', () => {
    const sim = simulateQnxSchedule(DEFAULT_THREADS, 100);
    expect(sim.slots.length).toBe(100);
    expect(sim.deadlineMisses).toBe(0);
    expect(sim.budgetDrops).toBeGreaterThanOrEqual(2);
    expect(sim.priorityBoosts).toBeGreaterThanOrEqual(1);
    expect(sim.utilizationPct).toBeLessThan(100);
  });

  it('detects deadline misses when overloaded beyond 100% CPU', () => {
    const overloaded = DEFAULT_THREADS.map((t) => ({ ...t, wcetMs: t.periodMs - 2 }));
    const sim = simulateQnxSchedule(overloaded, 100);
    expect(sim.deadlineMisses).toBeGreaterThan(0);
  });
});

describe('QNX slog2info & pidin Host Log Inspector', () => {
  it('correlates REPLY -> MUTEX chained stall and io-sock mbuf packet drops', () => {
    const report = inspectQnxLogs(SAMPLE_SLOG2_CAPTURE, SAMPLE_PIDIN_CAPTURE);
    expect(report.slogEntries.length).toBe(8);
    expect(report.pidinThreads.length).toBe(7);
    expect(report.criticalCount).toBe(1);
    expect(report.errorCount).toBe(2);
    expect(report.findings.some((f) => f.title.includes('Chained IPC'))).toBe(true);
    expect(report.findings.some((f) => f.title.includes('Packet Drop'))).toBe(true);

    const md = buildIncidentMarkdown(report);
    expect(md).toContain('# QNX OS 8.0 Host Diagnostic Brief');
    expect(md).toContain('Chained IPC + MUTEX Stall');
  });
});

describe('Interactive 5-Lab Codelab Verification', () => {
  it('reaches 5/5 verified labs once buildfile is migrated and SARIF exported', () => {
    const broken = BUILDFILE_PRESETS.find((p) => p.id === 'broken-qnx71')!;
    const { fixed } = autoFixBuildfile(broken.source);
    const analysis = lintBuildfile(fixed);
    const sim = simulateQnxSchedule(DEFAULT_THREADS, 100);
    const logs = inspectQnxLogs(SAMPLE_SLOG2_CAPTURE, SAMPLE_PIDIN_CAPTURE);

    const progress = evaluateCodelabProgress(analysis, sim, logs, true);
    expect(Object.values(progress).every(Boolean)).toBe(true);
  });
});

describe('Cross-Platform CLI (cli/qnx-lens.mjs)', () => {
  const cliPath = path.resolve(process.cwd(), 'cli/qnx-lens.mjs');

  it('exits 0 on clean target/rpi5-robotics.build and outputs SARIF', () => {
    const cleanFile = path.resolve(process.cwd(), 'target/rpi5-robotics.build');
    const out = execFileSync(process.execPath, [cliPath, 'lint', cleanFile, '--format', 'sarif'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out);
    expect(parsed.version).toBe('2.1.0');
    expect(parsed.runs[0].results.length).toBe(0);
  });

  it('exits 1 on broken target/legacy-qnx71-broken.build with JSON diagnostics', () => {
    const brokenFile = path.resolve(process.cwd(), 'target/legacy-qnx71-broken.build');
    let exitCode = 0;
    let stdout = '';
    try {
      execFileSync(process.execPath, [cliPath, 'lint', brokenFile, '--format', 'json'], {
        encoding: 'utf8',
      });
    } catch (err: unknown) {
      const e = err as { status?: number; stdout?: string };
      exitCode = e.status ?? 0;
      stdout = e.stdout ?? '';
    }
    expect(exitCode).toBe(1);
    const parsed = JSON.parse(stdout);
    expect(parsed.errorCount).toBeGreaterThanOrEqual(6);
  });
});
