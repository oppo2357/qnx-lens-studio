export type Severity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  ruleId: string;
  severity: Severity;
  line: number;
  title: string;
  message: string;
  fixHint: string;
  qnx8Ref: string;
}

export interface BuildfileAnalysis {
  diagnostics: Diagnostic[];
  score: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  detectedArch: string;
  hasInstrumentedKernel: boolean;
  hasSlogger2: boolean;
  hasIoSock: boolean;
  hasStandaloneLinker: boolean;
  filesListed: string[];
}

export interface BuildfilePreset {
  id: string;
  label: string;
  target: string;
  description: string;
  source: string;
}

export const BUILDFILE_PRESETS: BuildfilePreset[] = [
  {
    id: 'broken-qnx71',
    label: 'Legacy QNX 7.1 Migration (Broken)',
    target: 'x86_64 / Migration Trap',
    description: 'Contains 8 real QNX 7.1 -> 8.0 breakage traps: APS, io-pkt, libc.so.5 symlink, race conditions, and 0777 perms.',
    source: `# Legacy QNX 7.1 Robotics IFS - needs QNX OS 8.0 migration
[virtual=x86_64,elf] .boot = {
    startup-x86 -v
    procnto-smp -v
}

[+script] .script = {
    display_msg "Booting legacy robotics image..."
    sched_aps CONTROL 55 15
    aps create -b 30 TELEMETRY
    io-pkt-v6-hc -d e1000 &
    tracelogger -n 8 -f /dev/shmem/trace.kev &
    [+session] ksh &
}

[type=link] /bin/sh=/bin/ksh
[type=link] /usr/lib/ldqnx-64.so.2=/proc/boot/libc.so

[perms = 0777]
bin/ksh
sbin/io-pkt-v6-hc
lib/libc.so.5
bin/ksh
`,
  },
  {
    id: 'rpi5-robotics',
    label: 'Raspberry Pi 5 Robotics (QNX 8.0 Clean)',
    target: 'aarch64le (Raspberry Pi 5)',
    description: 'Clean QNX OS 8.0 buildfile with procnto-smp-instr, slogger2 barrier, io-sock, and decoupled ldqnx-64.so.2.',
    source: `# QNX OS 8.0 Raspberry Pi 5 Robotics IFS
[virtual=aarch64le,raw] .boot = {
    startup-bcm2712 -v
    procnto-smp-instr -v
}

[+script] .script = {
    PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin
    LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll
    display_msg "Starting QNX OS 8.0 Raspberry Pi 5 Robotics Node..."

    slogger2 -s 64k &
    waitfor /dev/slogger2 5

    io-sock -m phy -m fdt -d genet &
    waitfor /dev/io-sock 5

    qnx8_telemetry_probe &
    [+session] ksh &
}

[type=link] /bin/sh=/bin/ksh
[type=link] /tmp=/dev/shmem

[perms=0755]
/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2
lib/libc.so.6
lib/libgcc_s.so.1
sbin/slogger2
sbin/io-sock
bin/ksh
bin/slog2info
bin/pidin
bin/tracelogger
bin/qnx8_telemetry_probe
`,
  },
  {
    id: 'qemu-x86-64',
    label: 'QEMU x86_64 Dev Image (QNX 8.0 Clean)',
    target: 'x86_64 (QEMU Virtual Target)',
    description: 'Deterministic QEMU x86_64 QNX 8.0 image for host-side CI testing with virtio/e1000 io-sock and slogger2.',
    source: `# QNX OS 8.0 QEMU x86_64 Virtual Target IFS
[virtual=x86_64,elf] .boot = {
    startup-x86 -v
    procnto-smp-instr -v
}

[+script] .script = {
    PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin
    LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll
    display_msg "Starting QNX OS 8.0 QEMU x86_64 Dev Image..."

    slogger2 -s 128k &
    waitfor /dev/slogger2 5

    pci-server --bus-scan-limit=1 &
    waitfor /dev/pci 5

    io-sock -m pci -m phy -d e1000 &
    waitfor /dev/io-sock 5

    [+session] ksh &
}

[type=link] /bin/sh=/bin/ksh
[type=link] /tmp=/dev/shmem

[perms=0755]
/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2
lib/libc.so.6
lib/libgcc_s.so.1
sbin/slogger2
sbin/pci-server
sbin/io-sock
bin/ksh
bin/slog2info
bin/pidin
`,
  },
];

export function lintBuildfile(source: string): BuildfileAnalysis {
  const lines = source.split(/\r?\n/);
  const diagnostics: Diagnostic[] = [];

  let inBoot = false;
  let inScript = false;
  let detectedArch = 'unknown';
  let hasBootKernel = false;
  let hasInstrumentedKernel = false;
  let hasNonInstrumentedKernelLine = -1;
  let hasTracelogger = false;
  let traceloggerLine = -1;
  let hasSlogger2 = false;
  let slogger2Line = -1;
  let hasWaitforSlogger2 = false;
  let hasIoSock = false;
  let ioSockLine = -1;
  let hasWaitforIoSock = false;
  let hasPciServer = false;
  let pciServerLine = -1;
  let hasWaitforPci = false;
  let hasPathEnv = false;
  let hasLdLibPath = false;
  let hasStandaloneLinker = false;
  let scriptStartLine = -1;

  const filesListed: string[] = [];
  const seenFiles = new Map<string, number>();

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const lineNum = idx + 1;
    const stripped = raw.replace(/#.*$/, '').trim();
    if (!stripped) continue;

    // Detect architecture from [virtual=...]
    const virtMatch = stripped.match(/\[virtual=([a-zA-Z0-9_+-]+)/);
    if (virtMatch) {
      detectedArch = virtMatch[1];
    }

    // QNX012: spaces around '=' inside attribute brackets [attr = val]
    const bracketMatches = stripped.match(/\[[^\]]+\]/g);
    if (bracketMatches) {
      for (const b of bracketMatches) {
        if (/\s=\s|\s=|=\s/.test(b)) {
          diagnostics.push({
            ruleId: 'QNX012',
            severity: 'info',
            line: lineNum,
            title: 'mkifs attribute whitespace hazard',
            message: `Attribute block "${b}" contains spaces around "=". QNX mkifs expects tight key=value syntax.`,
            fixHint: `Remove spaces around "=" (e.g., ${b.replace(/\s*=\s*/g, '=')}).`,
            qnx8Ref: 'QNX SDP 8.0 mkifs Buildfile Syntax',
          });
        }
      }
    }

    if (/\.boot\s*=/.test(stripped) && stripped.includes('{')) {
      inBoot = true;
      continue;
    }
    if (/\.script\s*=/.test(stripped) && stripped.includes('{')) {
      inScript = true;
      scriptStartLine = lineNum;
      continue;
    }
    if (stripped === '}') {
      inBoot = false;
      inScript = false;
      continue;
    }

    // QNX001: Removed APS directives in QNX OS 8.0
    if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX001',
        severity: 'error',
        line: lineNum,
        title: 'Removed QNX 7.1 APS directive in QNX 8.0',
        message: `Adaptive Partitioning Scheduler command "${stripped}" is not supported in QNX OS 8.0.`,
        fixHint: 'Remove sched_aps/aps directives and enforce CPU budgets using POSIX SCHED_SPORADIC or SCHED_FIFO priorities.',
        qnx8Ref: 'QNX OS 8.0 Microkernel Migration Guide (APS Removal)',
      });
    }

    // QNX002: Legacy io-pkt* stack replaced by io-sock
    if (/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX002',
        severity: 'error',
        line: lineNum,
        title: 'Deprecated io-pkt networking stack',
        message: `"${stripped}" references legacy io-pkt, which QNX OS 8.0 replaces with io-sock.`,
        fixHint: 'Replace io-pkt-* with "io-sock -m pci -m phy -d <driver> &" and bundle sbin/io-sock.',
        qnx8Ref: 'QNX OS 8.0 Networking (io-sock)',
      });
    }

    // QNX003: Legacy libc.so.5 / libc.so.4 or legacy ldqnx-64 symlink pointing to libc.so
    if (/\blibc\.so\.[45]\b/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX003',
        severity: 'error',
        line: lineNum,
        title: 'Incompatible legacy libc SONAME (libc.so.4/5)',
        message: `Line references "${stripped}". QNX OS 8.0 uses libc.so.6 and requires recompilation with SDP 8.0 qcc.`,
        fixHint: 'Replace with lib/libc.so.6 (or libc.so) from QNX SDP 8.0 target sysroot.',
        qnx8Ref: 'QNX OS 8.0 C Library Versioning (libc.so.6)',
      });
    }
    if (/ldqnx-64\.so\.2\s*=\s*\/proc\/boot\/libc\.so/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX003',
        severity: 'error',
        line: lineNum,
        title: 'Legacy runtime linker symlink to libc.so',
        message: 'QNX OS 8.0 decoupled ldqnx-64.so.2 from libc.so. Symlinking ldqnx-64.so.2 to /proc/boot/libc.so fails at boot.',
        fixHint: 'Bundle standalone linker directly: /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2',
        qnx8Ref: 'QNX OS 8.0 Standalone Dynamic Linker (ldqnx-64.so.2)',
      });
    }

    // QNX008: World-writable perms=0777 or perms=777
    if (/perms\s*=\s*0?777\b/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX008',
        severity: 'warning',
        line: lineNum,
        title: 'Overly permissive world-writable IFS permissions',
        message: `Found "${stripped}". World-writable binaries violate QNX least-privilege security posture.`,
        fixHint: 'Use [perms=0755] for executables and [perms=0644] for read-only config files.',
        qnx8Ref: 'QNX OS 8.0 System Security Hardening',
      });
    }

    if (inBoot) {
      if (/\bprocnto-smp-instr\b/.test(stripped)) {
        hasBootKernel = true;
        hasInstrumentedKernel = true;
      } else if (/\bprocnto-smp\b|\bprocnto\b/.test(stripped)) {
        hasBootKernel = true;
        hasNonInstrumentedKernelLine = lineNum;
      }
      continue;
    }

    if (inScript) {
      if (/\bPATH=/.test(stripped)) hasPathEnv = true;
      if (/\bLD_LIBRARY_PATH=/.test(stripped)) hasLdLibPath = true;
      if (/\bslogger2\b/.test(stripped)) {
        hasSlogger2 = true;
        slogger2Line = lineNum;
      }
      if (/\bwaitfor\s+\/dev\/slogger2\b/.test(stripped)) hasWaitforSlogger2 = true;
      if (/\bio-sock\b/.test(stripped)) {
        hasIoSock = true;
        ioSockLine = lineNum;
      }
      if (/\bwaitfor\s+\/dev\/io-sock\b/.test(stripped)) hasWaitforIoSock = true;
      if (/\bpci-server\b/.test(stripped)) {
        hasPciServer = true;
        pciServerLine = lineNum;
      }
      if (/\bwaitfor\s+\/dev\/pci\b/.test(stripped)) hasWaitforPci = true;
      if (/\btracelogger\b/.test(stripped)) {
        hasTracelogger = true;
        traceloggerLine = lineNum;
      }
      continue;
    }

    // File list entries outside .boot and .script
    if (!stripped.startsWith('[')) {
      const targetPath = stripped.split('=')[0].trim();
      if (targetPath) {
        filesListed.push(targetPath);
        if (/ldqnx-64\.so\.2|ldqnx\.so\.2/.test(stripped) && !/\/proc\/boot\/libc\.so/.test(stripped)) {
          hasStandaloneLinker = true;
        }
        if (/\btracelogger\b/.test(targetPath)) {
          hasTracelogger = true;
          if (traceloggerLine === -1) traceloggerLine = lineNum;
        }
        const prevLine = seenFiles.get(targetPath);
        if (prevLine !== undefined) {
          diagnostics.push({
            ruleId: 'QNX010',
            severity: 'error',
            line: lineNum,
            title: 'Duplicate IFS file entry',
            message: `Path "${targetPath}" is already declared on line ${prevLine}. Duplicate paths cause mkifs conflicts or silent overrides.`,
            fixHint: `Remove duplicate entry "${targetPath}" on line ${lineNum}.`,
            qnx8Ref: 'QNX SDP 8.0 mkifs Image Integrity',
          });
        } else {
          seenFiles.set(targetPath, lineNum);
        }
      }
    }
  }

  // QNX004: Standalone linker check for 64-bit targets
  const is64Bit = /64|aarch64|x86_64/i.test(detectedArch) || detectedArch === 'unknown';
  if (is64Bit && !hasStandaloneLinker) {
    diagnostics.push({
      ruleId: 'QNX004',
      severity: 'error',
      line: Math.max(1, lines.length),
      title: 'Missing standalone QNX 8.0 runtime linker (ldqnx-64.so.2)',
      message: 'No standalone /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2 entry found. Dynamically linked 64-bit ELF binaries cannot start.',
      fixHint: 'Add "/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2" under your [perms=0755] file list.',
      qnx8Ref: 'QNX OS 8.0 Runtime Linker Decoupling',
    });
  }

  // QNX005: Missing procnto kernel
  if (!hasBootKernel) {
    diagnostics.push({
      ruleId: 'QNX005',
      severity: 'error',
      line: 1,
      title: 'Missing QNX microkernel in .boot block',
      message: 'No procnto-smp-instr or procnto-smp binary declared in [virtual=...] .boot block.',
      fixHint: 'Add "procnto-smp-instr -v" inside the .boot block after your board startup binary.',
      qnx8Ref: 'QNX OS 8.0 Boot Sequence',
    });
  }

  // QNX006: Missing slogger2 early startup
  if (scriptStartLine > 0 && !hasSlogger2) {
    diagnostics.push({
      ruleId: 'QNX006',
      severity: 'warning',
      line: scriptStartLine,
      title: 'slogger2 not started in boot script',
      message: 'Boot script launches services without starting slogger2 first; early driver and io-sock faults will be lost.',
      fixHint: 'Start "slogger2 -s 64k &" followed by "waitfor /dev/slogger2 5" before other daemons.',
      qnx8Ref: 'QNX OS 8.0 slogger2 Logging Architecture',
    });
  }

  // QNX007: Missing waitfor barriers
  if (hasSlogger2 && !hasWaitforSlogger2) {
    diagnostics.push({
      ruleId: 'QNX007',
      severity: 'warning',
      line: slogger2Line,
      title: 'Boot race condition: missing waitfor /dev/slogger2',
      message: 'slogger2 is launched asynchronously (&) without a waitfor /dev/slogger2 synchronization barrier.',
      fixHint: 'Add "waitfor /dev/slogger2 5" immediately after launching slogger2.',
      qnx8Ref: 'QNX OS 8.0 Deterministic Boot Ordering',
    });
  }
  if (hasIoSock && !hasWaitforIoSock) {
    diagnostics.push({
      ruleId: 'QNX007',
      severity: 'warning',
      line: ioSockLine,
      title: 'Boot race condition: missing waitfor /dev/io-sock',
      message: 'io-sock is launched asynchronously without waiting for /dev/io-sock before network setup.',
      fixHint: 'Add "waitfor /dev/io-sock 5" immediately after io-sock.',
      qnx8Ref: 'QNX OS 8.0 Deterministic Boot Ordering',
    });
  }
  if (hasPciServer && !hasWaitforPci) {
    diagnostics.push({
      ruleId: 'QNX007',
      severity: 'warning',
      line: pciServerLine,
      title: 'Boot race condition: missing waitfor /dev/pci',
      message: 'pci-server is started without waiting for /dev/pci before PCI drivers initialize.',
      fixHint: 'Add "waitfor /dev/pci 5" immediately after pci-server.',
      qnx8Ref: 'QNX OS 8.0 Deterministic Boot Ordering',
    });
  }

  // QNX009: tracelogger requires instrumented kernel
  if (hasTracelogger && !hasInstrumentedKernel && hasNonInstrumentedKernelLine > 0) {
    diagnostics.push({
      ruleId: 'QNX009',
      severity: 'warning',
      line: hasNonInstrumentedKernelLine,
      title: 'tracelogger used with non-instrumented kernel',
      message: `Buildfile includes tracelogger (line ${traceloggerLine}) while .boot uses non-instrumented procnto-smp.`,
      fixHint: 'Switch .boot kernel to "procnto-smp-instr -v" so kernel trace instrumentation events are emitted.',
      qnx8Ref: 'QNX OS 8.0 System Analysis & tracelogger',
    });
  }

  // QNX011: Missing PATH / LD_LIBRARY_PATH in .script
  if (scriptStartLine > 0 && (!hasPathEnv || !hasLdLibPath)) {
    diagnostics.push({
      ruleId: 'QNX011',
      severity: 'warning',
      line: scriptStartLine,
      title: 'Incomplete runtime environment in .script',
      message: `Missing ${!hasPathEnv ? 'PATH' : ''}${!hasPathEnv && !hasLdLibPath ? ' and ' : ''}${!hasLdLibPath ? 'LD_LIBRARY_PATH' : ''} declaration in .script block.`,
      fixHint: 'Declare PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin and LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll at top of .script.',
      qnx8Ref: 'QNX OS 8.0 IFS Script Environment',
    });
  }

  diagnostics.sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const infoCount = diagnostics.filter((d) => d.severity === 'info').length;
  const score = Math.max(0, 100 - errorCount * 18 - warningCount * 8 - infoCount * 3);

  return {
    diagnostics,
    score,
    errorCount,
    warningCount,
    infoCount,
    detectedArch,
    hasInstrumentedKernel,
    hasSlogger2,
    hasIoSock,
    hasStandaloneLinker,
    filesListed,
  };
}

export function autoFixBuildfile(source: string): { fixed: string; changes: string[] } {
  const changes: string[] = [];
  let out = source;

  if (/\bprocnto-smp\b(?!-instr)/.test(out)) {
    out = out.replace(/\bprocnto-smp\b(?!-instr)/g, 'procnto-smp-instr');
    changes.push('Upgraded kernel to procnto-smp-instr for QNX 8.0 trace instrumentation (QNX009).');
  }

  if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(out)) {
    out = out
      .split(/\r?\n/)
      .filter((line) => !/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(line.replace(/#.*$/, '')))
      .join('\n');
    changes.push('Removed QNX 7.1 APS directives (replaced by POSIX SCHED_SPORADIC in QNX 8.0, QNX001).');
  }

  if (/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/.test(out)) {
    out = out.replace(/sbin\/io-pkt(?:-[a-zA-Z0-9_-]+)?/g, 'sbin/io-sock');
    out = out.replace(/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\s+([^\n&]+)&/g, 'io-sock -m pci -m phy $1&\n    waitfor /dev/io-sock 5');
    out = out.replace(/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/g, 'io-sock');
    changes.push('Migrated legacy io-pkt* networking stack to QNX 8.0 io-sock with waitfor barrier (QNX002/QNX007).');
  }

  if (/\blibc\.so\.[45]\b/.test(out)) {
    out = out.replace(/\blibc\.so\.[45]\b/g, 'libc.so.6');
    changes.push('Updated legacy libc.so.4/5 reference to QNX 8.0 libc.so.6 (QNX003).');
  }

  if (/\[type=link\]\s*\/usr\/lib\/ldqnx-64\.so\.2=\/proc\/boot\/libc\.so/.test(out)) {
    out = out.replace(/\[type=link\]\s*\/usr\/lib\/ldqnx-64\.so\.2=\/proc\/boot\/libc\.so\r?\n?/g, '');
    changes.push('Removed legacy ldqnx-64.so.2 -> libc.so symlink (QNX003).');
  }

  if (/\[perms\s*=\s*0?777\]/.test(out)) {
    out = out.replace(/\[perms\s*=\s*0?777\]/g, '[perms=0755]');
    changes.push('Hardened [perms=0777] to [perms=0755] and normalized attribute spacing (QNX008/QNX012).');
  } else if (/\[[^\]]*\s=\s[^\]]*\]/.test(out)) {
    out = out.replace(/\[([^\]]+)\]/g, (_m, inner: string) => `[${inner.replace(/\s*=\s*/g, '=')}]`);
    changes.push('Normalized whitespace around "=" inside mkifs attribute brackets (QNX012).');
  }

  // Ensure PATH, LD_LIBRARY_PATH, and slogger2 + waitfor inside .script
  if (/\[\+script\]\s*\.script\s*=\s*\{/.test(out)) {
    if (!/\bPATH=/.test(out) || !/\bLD_LIBRARY_PATH=/.test(out)) {
      out = out.replace(
        /(\[\+script\]\s*\.script\s*=\s*\{)/,
        '$1\n    PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin\n    LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll'
      );
      changes.push('Added explicit PATH and LD_LIBRARY_PATH to .script block (QNX011).');
    }
    if (!/\bslogger2\b/.test(out)) {
      out = out.replace(
        /(LD_LIBRARY_PATH=[^\n]*)/,
        '$1\n    slogger2 -s 64k &\n    waitfor /dev/slogger2 5'
      );
      changes.push('Added early slogger2 startup and waitfor /dev/slogger2 synchronization barrier (QNX006/QNX007).');
    }
  }

  // Ensure standalone linker & slogger2 binary in file list
  if (!/\/usr\/lib\/ldqnx-64\.so\.2=ldqnx-64\.so\.2/.test(out)) {
    out = out.trimEnd() + '\n/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2\n';
    changes.push('Bundled standalone QNX 8.0 dynamic linker /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2 (QNX004).');
  }
  if (!/sbin\/slogger2/.test(out)) {
    out = out.trimEnd() + '\nsbin/slogger2\n';
  }

  // Deduplicate file entries outside .boot and .script
  const dedupLines: string[] = [];
  const seen = new Set<string>();
  let inBlock = false;
  let removedDup = false;
  for (const line of out.split(/\r?\n/)) {
    const trimmed = line.replace(/#.*$/, '').trim();
    if (/(\.boot|\.script)\s*=\s*\{/.test(trimmed)) {
      inBlock = true;
      dedupLines.push(line);
      continue;
    }
    if (trimmed === '}') {
      inBlock = false;
      dedupLines.push(line);
      continue;
    }
    if (!inBlock && trimmed && !trimmed.startsWith('[')) {
      const target = trimmed.split('=')[0].trim();
      if (seen.has(target)) {
        removedDup = true;
        continue;
      }
      seen.add(target);
    }
    dedupLines.push(line);
  }
  if (removedDup) {
    changes.push('Removed duplicate IFS file path entry (QNX010).');
  }

  return { fixed: dedupLines.join('\n').trimEnd() + '\n', changes };
}

export function toSarif(fileName: string, analysis: BuildfileAnalysis): Record<string, unknown> {
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [
      {
        tool: {
          driver: {
            name: 'QNX-Lens',
            version: '1.0.0',
            informationUri: 'https://github.com/oppo2357/qnx-lens-studio',
          },
        },
        results: analysis.diagnostics.map((d) => ({
          ruleId: d.ruleId,
          level: d.severity === 'info' ? 'note' : d.severity,
          message: { text: `${d.title}: ${d.message} Fix: ${d.fixHint}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: fileName },
                region: { startLine: d.line },
              },
            },
          ],
        })),
      },
    ],
  };
}
