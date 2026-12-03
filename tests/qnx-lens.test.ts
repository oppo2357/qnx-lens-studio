import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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
    expect(rules.has('QNX014')).toBe(true); // non-instr procnto-smp in QNX 8.0
    expect(rules.has('QNX015')).toBe(true); // [module=aps] removed in QNX 8.0
    expect(res.errorCount).toBeGreaterThanOrEqual(8);
    expect(res.score).toBe(0);
  });

  it('auto-fixes the broken QNX 7.1 buildfile to 100/100 QNX 8.0 readiness', () => {
    const broken = BUILDFILE_PRESETS.find((p) => p.id === 'broken-qnx71')!;
    const { fixed, changes } = autoFixBuildfile(broken.source);
    const after = lintBuildfile(fixed);

    expect(changes.length).toBeGreaterThanOrEqual(7);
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

  it('handles leading attributes, inline file blocks, quoted #, and 32-bit QNX013 accurately', () => {
    const src = `[virtual=armle-v7,raw] .boot = {
  startup-legacy -v
  procnto-smp-instr -v
}
[+script] .script = {
  PATH=/proc/boot
  LD_LIBRARY_PATH=/proc/boot
  display_msg "Build #42 ready"
  slogger2 &
  waitfor /dev/slog 5
}
/etc/profile = {
  export PS1="qnx8# "
}
[type=link] /usr/lib/ldqnx-64.so.2=/proc/boot/ldqnx-64.so.2
[perms=0666] etc/config.ini
`;
    const res = lintBuildfile(src);
    const rules = new Set(res.diagnostics.map((d) => d.ruleId));
    expect(rules.has('QNX013')).toBe(true); // 32-bit armle-v7 error
    expect(rules.has('QNX008')).toBe(true); // octal 0666 world-writable caught
    expect(rules.has('QNX004')).toBe(false); // [type=link] ldqnx-64.so.2 NOT falsely flagged
    expect(res.filesListed).toContain('/etc/profile');
    expect(res.filesListed).toContain('etc/config.ini');
  });

  it('flags missing procnto microkernel (QNX005) and invalid/missing waitfor barriers (QNX007)', () => {
    const src = `[virtual=x86_64,multiboot] .boot = {
  startup-x86 -v
}
[+script] .script = {
  PATH=/proc/boot
  LD_LIBRARY_PATH=/proc/boot
  slogger2 &
  waitfor /dev/slogger2 5
  io-sock -d e1000 &
  waitfor /dev/io-sock 5
}
/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2
`;
    const res = lintBuildfile(src);
    const rules = res.diagnostics.map((d) => d.ruleId);
    expect(rules).toContain('QNX005');
    expect(rules.filter((r) => r === 'QNX007').length).toBe(2);
  });

  it('emits valid SARIF 2.1.0 structure with driver rules[] and QNX 8.0 helpUri', () => {
    const broken = BUILDFILE_PRESETS.find((p) => p.id === 'broken-qnx71')!;
    const sarif = toSarif('target/legacy.build', lintBuildfile(broken.source)) as {
      version: string;
      runs: Array<{ tool: { driver: { rules: Array<{ id: string; helpUri: string }> } }; results: unknown[] }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0].results.length).toBeGreaterThanOrEqual(8);
    expect(sarif.runs[0].tool.driver.rules.length).toBeGreaterThanOrEqual(8);
    expect(sarif.runs[0].tool.driver.rules[0].helpUri).toContain('qnx.com/developers/docs/8.0');
  });
});

describe('QNX OS 8.0 POSIX SCHED_SPORADIC & Exact RTA Simulator', () => {
  it('bounds bursty telemetry with POSIX replenishment and computes exact RTA with 0 deadline misses', () => {
    const sim = simulateQnxSchedule(DEFAULT_THREADS, 100);
    expect(sim.slots.length).toBe(100);
    expect(sim.deadlineMisses).toBe(0);
    expect(sim.budgetDrops).toBeGreaterThanOrEqual(2);
    expect(sim.priorityBoosts).toBeGreaterThanOrEqual(1);
    expect(sim.utilizationPct).toBeLessThan(100);
    const brake = sim.perThreadSummary.find((t) => t.id === 'brake-ctrl')!;
    expect(brake.rtaMs).toBe(3);
    expect(brake.rtaSchedulable).toBe(true);
  });

  it('detects deadline misses when overloaded beyond 100% CPU', () => {
    const overloaded = DEFAULT_THREADS.map((t) => ({ ...t, wcetMs: t.periodMs - 2 }));
    const sim = simulateQnxSchedule(overloaded, 100);
    expect(sim.deadlineMisses).toBeGreaterThan(0);
  });
});

describe('QNX slog2info & pidin Host Log Inspector', () => {
  it('parses 16-bit slog2 event codes, correlates REPLY->MUTEX stalls, and detects QNX016 priority anomaly', () => {
    const report = inspectQnxLogs(SAMPLE_SLOG2_CAPTURE, SAMPLE_PIDIN_CAPTURE);
    expect(report.slogEntries.length).toBe(8);
    expect(report.pidinThreads.length).toBe(7);
    expect(report.criticalCount).toBe(1);
    expect(report.errorCount).toBe(2);
    expect(report.slogEntries[7].eventCode).toBe(1003);
    expect(report.findings.some((f) => f.title.includes('Chained IPC'))).toBe(true);
    expect(report.findings.some((f) => f.title.includes('Packet Drop'))).toBe(true);
    expect(report.findings.some((f) => f.title.includes('SCHED_SPORADIC Demotion Verified'))).toBe(true);

    // Explicit QNX016 test: server stuck at prio 18 while client at prio 42 is REPLY-blocked
    const brokenPiPidin = `     pid tid name               prio STATE       Blocked
   16385   1 bin/can_resmgr      18r RECEIVE     1
   20482   2 bin/lidar_fusion    42f NET_REPLY   16385`;
    const piReport = inspectQnxLogs('', brokenPiPidin);
    expect(piReport.findings.some((f) => f.title.includes('QNX016'))).toBe(true);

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

  it('exits 0 on clean target/rpi5-robotics.build and outputs SARIF with relative URI', () => {
    const cleanFile = path.resolve(process.cwd(), 'target/rpi5-robotics.build');
    const out = execFileSync(process.execPath, [cliPath, 'lint', cleanFile, '--format', 'sarif'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out);
    expect(parsed.version).toBe('2.1.0');
    expect(parsed.runs[0].results.length).toBe(0);
  });

  it('supports --fix and inspect-logs end-to-end via shared core bundle', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qnx-lens-'));
    const tmpBuild = path.join(tmpDir, 'legacy.build');
    const tmpSlog = path.join(tmpDir, 'slog2.log');
    const tmpPidin = path.join(tmpDir, 'pidin.log');
    fs.copyFileSync(path.resolve(process.cwd(), 'target/legacy-qnx71-broken.build'), tmpBuild);
    fs.writeFileSync(tmpSlog, SAMPLE_SLOG2_CAPTURE, 'utf8');
    fs.writeFileSync(tmpPidin, SAMPLE_PIDIN_CAPTURE, 'utf8');

    const fixOut = execFileSync(process.execPath, [cliPath, 'lint', tmpBuild, '--fix', '--format', 'json'], {
      encoding: 'utf8',
    });
    const fixParsed = JSON.parse(fixOut);
    expect(fixParsed.score).toBe(100);
    expect(fixParsed.errorCount).toBe(0);

    let logExit = 0;
    let logOut = '';
    try {
      execFileSync(process.execPath, [cliPath, 'inspect-logs', tmpSlog, tmpPidin, '--format', 'json'], {
        encoding: 'utf8',
      });
    } catch (err: unknown) {
      const e = err as { status?: number; stdout?: string };
      logExit = e.status ?? 0;
      logOut = e.stdout ?? '';
    }
    expect(logExit).toBe(1); // Error findings detected in sample capture
    const logParsed = JSON.parse(logOut);
    expect(logParsed.slogEntries.length).toBe(8);
    expect(logParsed.findings.some((f: { title: string }) => f.title.includes('Chained IPC'))).toBe(true);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
