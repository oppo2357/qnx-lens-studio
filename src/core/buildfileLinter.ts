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

const QNX8_DOCS_BASE = 'https://www.qnx.com/developers/docs/8.0/';

const RULE_CATALOG: Record<string, { shortDescription: string; helpUri: string }> = {
  QNX001: {
    shortDescription: 'Removed QNX 7.1 APS command in QNX OS 8.0',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.sys_arch/topic/kernel.html`,
  },
  QNX002: {
    shortDescription: 'Deprecated io-pkt networking stack replaced by io-sock',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.io_sock/topic/about.html`,
  },
  QNX003: {
    shortDescription: 'Incompatible legacy libc SONAME or ldqnx-64 symlink',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.building/topic/load_process.html`,
  },
  QNX004: {
    shortDescription: 'Missing standalone QNX 8.0 dynamic linker (ldqnx-64.so.2)',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.building/topic/load_process.html`,
  },
  QNX005: {
    shortDescription: 'Missing QNX microkernel in .boot block',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`,
  },
  QNX006: {
    shortDescription: 'slogger2 not started early in boot script',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/s/slogger2.html`,
  },
  QNX007: {
    shortDescription: 'Boot race condition or invalid waitfor barrier path',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/w/waitfor.html`,
  },
  QNX008: {
    shortDescription: 'Insecure world-writable or setuid IFS file permissions',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.security/topic/about.html`,
  },
  QNX009: {
    shortDescription: 'tracelogger requires instrumented procnto-smp-instr kernel',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/t/tracelogger.html`,
  },
  QNX010: {
    shortDescription: 'Duplicate IFS file path entry',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`,
  },
  QNX011: {
    shortDescription: 'Missing explicit PATH or LD_LIBRARY_PATH in .script',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`,
  },
  QNX012: {
    shortDescription: 'Whitespace around "=" inside mkifs attribute brackets',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`,
  },
  QNX013: {
    shortDescription: 'Unsupported 32-bit target architecture (QNX OS 8.0 is 64-bit only)',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.sys_arch/topic/about.html`,
  },
  QNX014: {
    shortDescription: 'Non-instrumented procnto binary in QNX OS 8.0 .boot block',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/p/procnto.html`,
  },
  QNX015: {
    shortDescription: 'Removed [module=aps] / [sched_aps=...] buildfile attribute in QNX OS 8.0',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.sys_arch/topic/kernel.html`,
  },
};

export const BUILDFILE_PRESETS: BuildfilePreset[] = [
  {
    id: 'broken-qnx71',
    label: 'Legacy QNX 7.1 Migration (Broken)',
    target: 'x86_64 / Migration Trap',
    description:
      'Contains real QNX 7.1 -> 8.0 breakage traps: [module=aps], sched_aps, io-pkt, libc.so.5, legacy ldqnx symlink, missing slogger2/barriers, and 0777 perms.',
    source: `# Legacy QNX 7.1 Robotics IFS - needs QNX OS 8.0 migration
[virtual=x86_64,elf] .boot = {
    startup-x86 -v
    [module=aps] procnto-smp -v
}

[+script] .script = {
    display_msg "Booting legacy robotics image #7..."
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
    target: 'aarch64le (Raspberry Pi 5 / BCM2712)',
    description:
      'Clean QNX OS 8.0 Pi 5 buildfile with procnto-smp-instr, slogger2 (/dev/slog), io-sock Cadence GEM (devs-cgem.so + if_up -p cgem0), and standalone ldqnx-64.so.2.',
    source: `# QNX OS 8.0 Raspberry Pi 5 (BCM2712) Robotics IFS
[virtual=aarch64le,raw] .boot = {
    startup-bcm2712 -v
    procnto-smp-instr -v
}

[+script] .script = {
    PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin
    LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll
    display_msg "Starting QNX OS 8.0 Raspberry Pi 5 (BCM2712) Robotics Node..."

    slogger2 -s 64k &
    waitfor /dev/slog 5

    io-sock -m phy -m fdt -d cgem &
    if_up -p cgem0

    qnx8_telemetry_probe &
    [+session] ksh &
}

[type=link] /bin/sh=/bin/ksh
[type=link] /tmp=/dev/shmem

[perms=0755]
/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2
lib/libc.so.6
lib/libgcc_s.so.1
lib/libslog2.so
lib/libsocket.so
lib/dll/devs-cgem.so
lib/dll/mods-phy.so
lib/dll/mods-fdt.so
lib/dll/mods-phy_fdt.so
sbin/slogger2
sbin/io-sock
sbin/if_up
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
    description:
      'Deterministic QEMU x86_64 QNX 8.0 multiboot image for host-side CI testing with pci-server, io-sock e1000 (if_up -p em0), and slogger2.',
    source: `# QNX OS 8.0 QEMU x86_64 Virtual Target IFS
[virtual=x86_64,multiboot] .boot = {
    startup-x86 -v
    procnto-smp-instr -v
}

[+script] .script = {
    PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin
    LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll
    display_msg "Starting QNX OS 8.0 QEMU x86_64 Dev Image..."

    slogger2 -s 128k &
    waitfor /dev/slog 5

    pci-server --bus-scan-limit=1 &
    waitfor /dev/pci 5

    io-sock -m pci -m phy -d e1000 &
    if_up -p em0

    [+session] ksh &
}

[type=link] /bin/sh=/bin/ksh
[type=link] /tmp=/dev/shmem

[perms=0755]
/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2
lib/libc.so.6
lib/libgcc_s.so.1
lib/libslog2.so
lib/libsocket.so
lib/dll/devs-em.so
lib/dll/mods-pci.so
lib/dll/mods-phy.so
sbin/slogger2
sbin/pci-server
sbin/io-sock
sbin/if_up
bin/ksh
bin/slog2info
bin/pidin
`,
  },
];

/** Strip '#' comments only outside single/double quotes so strings like `display_msg "Build #3"` stay intact. */
function stripUnquotedComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      return line.slice(0, i).trim();
    }
  }
  return line.trim();
}

function countBracesOutsideQuotes(line: string): { open: number; close: number } {
  let inSingle = false;
  let inDouble = false;
  let open = 0;
  let close = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '{') open++;
      else if (ch === '}') close++;
    }
  }
  return { open, close };
}

export function lintBuildfile(source: string): BuildfileAnalysis {
  const lines = source.split(/\r?\n/);
  const diagnostics: Diagnostic[] = [];

  let blockMode: 'none' | 'boot' | 'script' | 'inline' = 'none';
  let braceDepth = 0;
  let detectedArch = 'unknown';
  let detectedArchLine = 1;
  let hasBootKernel = false;
  let hasInstrumentedKernel = false;
  let hasNonInstrumentedKernelLine = -1;
  let hasTracelogger = false;
  let traceloggerLine = -1;
  let hasSlogger2 = false;
  let slogger2Line = -1;
  let hasWaitforSlog = false;
  let hasIoSock = false;
  let ioSockLine = -1;
  let hasIoSockReadiness = false;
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
    const stripped = stripUnquotedComment(raw);
    if (!stripped) continue;

    // Detect architecture from [virtual=...]
    const virtMatch = stripped.match(/\[virtual=([a-zA-Z0-9_+-]+)/);
    if (virtMatch) {
      detectedArch = virtMatch[1];
      detectedArchLine = lineNum;
      // QNX013: 32-bit architectures are unsupported in QNX OS 8.0 (64-bit only)
      if (/^(x86|armle|armle-v7|armv7|mips|ppc|sh)(?:$|,)/i.test(detectedArch)) {
        diagnostics.push({
          ruleId: 'QNX013',
          severity: 'error',
          line: detectedArchLine,
          title: 'Unsupported 32-bit target architecture in QNX OS 8.0',
          message: `Detected [virtual=${detectedArch},...]. QNX OS 8.0 is strictly 64-bit (aarch64le or x86_64 only).`,
          fixHint: 'Migrate buildfile and target binaries to aarch64le or x86_64 with QNX SDP 8.0.',
          qnx8Ref: RULE_CATALOG.QNX013.helpUri,
        });
      }
    }

    // QNX015: [module=aps] or [sched_aps=...] attribute removed in QNX OS 8.0
    if (/\[[^\]]*\b(module\s*=\s*aps|sched_aps\s*=)[^\]]*\]/i.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX015',
        severity: 'error',
        line: lineNum,
        title: 'Removed APS buildfile attribute ([module=aps])',
        message: `Found "${stripped}". Adaptive Partitioning Scheduler (APS) module attributes are removed in QNX OS 8.0.`,
        fixHint:
          'Remove [module=aps] / [sched_aps=...] and isolate CPU load via priority architecture, CPU runmask (on -C / ThreadCtl(_NTO_TCTL_RUNMASK)), or per-thread POSIX SCHED_SPORADIC.',
        qnx8Ref: RULE_CATALOG.QNX015.helpUri,
      });
    }

    // QNX008: Parse octal mode from [perms=...] for world-writable (0o002) or setuid (0o4000)
    let flaggedPermOnLine = false;
    const permMatch = stripped.match(/\[[^\]]*\bperms\s*=\s*([0-7]{3,4})\b[^\]]*\]/);
    if (permMatch) {
      const mode = Number.parseInt(permMatch[1], 8);
      if ((mode & 0o002) !== 0 || (mode & 0o4000) !== 0) {
        flaggedPermOnLine = true;
        diagnostics.push({
          ruleId: 'QNX008',
          severity: 'warning',
          line: lineNum,
          title:
            (mode & 0o4000) !== 0
              ? 'Setuid IFS permission bit detected'
              : 'Overly permissive world-writable IFS permissions',
          message: `Found [perms=${permMatch[1]}]. World-writable or setuid image entries violate QNX least-privilege posture.`,
          fixHint: 'Use [perms=0755] for executables and [perms=0644] for read-only config files.',
          qnx8Ref: RULE_CATALOG.QNX008.helpUri,
        });
      }
    }

    // QNX012: spaces around '=' inside attribute brackets [attr = val] (avoid double-penalizing QNX008 on same line)
    if (!flaggedPermOnLine) {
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
              qnx8Ref: RULE_CATALOG.QNX012.helpUri,
            });
          }
        }
      }
    }

    const braces = countBracesOutsideQuotes(stripped);

    // Block transitions with proper nested brace depth tracking
    if (blockMode === 'none') {
      if (/\.boot\s*=/.test(stripped) && braces.open > 0) {
        blockMode = 'boot';
        braceDepth = braces.open - braces.close;
        if (braceDepth <= 0) blockMode = 'none';
        continue;
      }
      if (/\.script\s*=/.test(stripped) && braces.open > 0) {
        blockMode = 'script';
        scriptStartLine = lineNum;
        braceDepth = braces.open - braces.close;
        if (braceDepth <= 0) blockMode = 'none';
        continue;
      }
      if (/=\s*\{/.test(stripped) && braces.open > 0) {
        // Inline embedded file content block e.g. /etc/profile = { ... }
        const body = stripped.replace(/^(\[[^\]]*\]\s*)+/, '');
        const inlineTarget = body.split('=')[0].trim();
        if (inlineTarget) {
          filesListed.push(inlineTarget);
          const prevLine = seenFiles.get(inlineTarget);
          if (prevLine !== undefined) {
            diagnostics.push({
              ruleId: 'QNX010',
              severity: 'error',
              line: lineNum,
              title: 'Duplicate IFS file entry',
              message: `Path "${inlineTarget}" is already declared on line ${prevLine}.`,
              fixHint: `Remove duplicate entry "${inlineTarget}" on line ${lineNum}.`,
              qnx8Ref: RULE_CATALOG.QNX010.helpUri,
            });
          } else {
            seenFiles.set(inlineTarget, lineNum);
          }
        }
        blockMode = 'inline';
        braceDepth = braces.open - braces.close;
        if (braceDepth <= 0) blockMode = 'none';
        continue;
      }
    } else {
      braceDepth += braces.open - braces.close;
      if (braceDepth <= 0) {
        blockMode = 'none';
        braceDepth = 0;
        continue;
      }
      if (blockMode === 'inline') {
        continue;
      }
    }

    // QNX001: Removed APS CLI directives in QNX OS 8.0
    if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX001',
        severity: 'error',
        line: lineNum,
        title: 'Removed QNX 7.1 APS directive in QNX 8.0',
        message: `Adaptive Partitioning Scheduler command "${stripped}" is not supported in QNX OS 8.0.`,
        fixHint:
          'Remove sched_aps/aps directives. Migrate group budgets using CPU core pinning (on -C / ThreadCtl runmask), explicit priority tiers, and per-thread POSIX SCHED_SPORADIC.',
        qnx8Ref: RULE_CATALOG.QNX001.helpUri,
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
        fixHint:
          'Replace io-pkt-* with "io-sock -m pci -m phy -d <driver> &" + "if_up -p <iface>" and bundle sbin/io-sock.',
        qnx8Ref: RULE_CATALOG.QNX002.helpUri,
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
        qnx8Ref: RULE_CATALOG.QNX003.helpUri,
      });
    }
    if (/ldqnx-64\.so\.2\s*=\s*\/proc\/boot\/libc\.so/.test(stripped)) {
      diagnostics.push({
        ruleId: 'QNX003',
        severity: 'error',
        line: lineNum,
        title: 'Legacy runtime linker symlink to libc.so',
        message:
          'QNX OS 8.0 decoupled ldqnx-64.so.2 from libc.so. Symlinking ldqnx-64.so.2 to /proc/boot/libc.so fails at boot.',
        fixHint: 'Bundle standalone linker directly: /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2',
        qnx8Ref: RULE_CATALOG.QNX003.helpUri,
      });
    }

    if (blockMode === 'boot') {
      if (/\bprocnto-smp-instr\b/.test(stripped)) {
        hasBootKernel = true;
        hasInstrumentedKernel = true;
      } else if (/\bprocnto-smp\b|\bprocnto\b/.test(stripped)) {
        hasBootKernel = true;
        hasNonInstrumentedKernelLine = lineNum;
        // QNX014: QNX OS 8.0 ships procnto-smp-instr as the standard microkernel binary
        diagnostics.push({
          ruleId: 'QNX014',
          severity: 'error',
          line: lineNum,
          title: 'Non-instrumented procnto binary in QNX OS 8.0 .boot',
          message: `Found "${stripped}". QNX OS 8.0 standardizes on procnto-smp-instr; legacy procnto-smp/procnto binaries are absent in SDP 8.0.`,
          fixHint: 'Replace with "procnto-smp-instr -v" inside the .boot block.',
          qnx8Ref: RULE_CATALOG.QNX014.helpUri,
        });
      }
      continue;
    }

    if (blockMode === 'script') {
      if (/\bPATH=/.test(stripped)) hasPathEnv = true;
      if (/\bLD_LIBRARY_PATH=/.test(stripped)) hasLdLibPath = true;
      if (/\bslogger2\b/.test(stripped)) {
        hasSlogger2 = true;
        slogger2Line = lineNum;
      }
      // Official QNX 8.0 slogger2 readiness path is /dev/slog (also tolerate /dev/slog2)
      if (/\bwaitfor\s+\/dev\/slog2?\b/.test(stripped)) {
        hasWaitforSlog = true;
      } else if (/\bwaitfor\s+\/dev\/slogger2\b/.test(stripped)) {
        diagnostics.push({
          ruleId: 'QNX007',
          severity: 'warning',
          line: lineNum,
          title: 'Invalid slogger2 waitfor path (/dev/slogger2)',
          message:
            'slogger2 registers /dev/slog (not /dev/slogger2). Waiting on /dev/slogger2 will stall until timeout on boot.',
          fixHint: 'Change to "waitfor /dev/slog 5".',
          qnx8Ref: RULE_CATALOG.QNX007.helpUri,
        });
        hasWaitforSlog = true; // Avoid duplicate missing-barrier warning on same daemon
      }

      if (/\bio-sock\b/.test(stripped)) {
        hasIoSock = true;
        ioSockLine = lineNum;
      }
      // Official QNX 8.0 recommends `if_up -p <iface>` (or `waitfor /dev/socket`) rather than `/dev/io-sock`
      if (/\bif_up\b|\bwaitfor\s+\/dev\/socket\b|\bdhcpcd\b/.test(stripped)) {
        hasIoSockReadiness = true;
      } else if (/\bwaitfor\s+\/dev\/io-sock\b/.test(stripped)) {
        diagnostics.push({
          ruleId: 'QNX007',
          severity: 'warning',
          line: lineNum,
          title: 'Unreliable io-sock waitfor path (/dev/io-sock)',
          message:
            'QNX OS 8.0 io-sock uses /dev/socket and recommends `if_up -p <iface>` for interface readiness; /dev/io-sock will time out.',
          fixHint: 'Replace with "if_up -p <iface>" (e.g., "if_up -p cgem0" or "if_up -p em0").',
          qnx8Ref: RULE_CATALOG.QNX007.helpUri,
        });
        hasIoSockReadiness = true;
      }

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

    // File list entries outside blocks: strip any leading [attr=val] prefixes first!
    const body = stripped.replace(/^(\[[^\]]*\]\s*)+/, '').trim();
    if (body) {
      const targetPath = body.split('=')[0].trim();
      if (targetPath) {
        filesListed.push(targetPath);
        if (
          /ldqnx-64\.so\.2|ldqnx\.so\.2/.test(body) &&
          !/\/proc\/boot\/libc\.so/.test(body)
        ) {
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
            qnx8Ref: RULE_CATALOG.QNX010.helpUri,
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
      message:
        'No standalone /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2 entry found. Dynamically linked 64-bit ELF binaries cannot start.',
      fixHint: 'Add "/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2" under your [perms=0755] file list.',
      qnx8Ref: RULE_CATALOG.QNX004.helpUri,
    });
  }

  // QNX005: Missing procnto kernel
  if (!hasBootKernel) {
    diagnostics.push({
      ruleId: 'QNX005',
      severity: 'error',
      line: 1,
      title: 'Missing QNX microkernel in .boot block',
      message: 'No procnto-smp-instr binary declared in [virtual=...] .boot block.',
      fixHint: 'Add "procnto-smp-instr -v" inside the .boot block after your board startup binary.',
      qnx8Ref: RULE_CATALOG.QNX005.helpUri,
    });
  }

  // QNX006: Missing slogger2 early startup
  if (scriptStartLine > 0 && !hasSlogger2) {
    diagnostics.push({
      ruleId: 'QNX006',
      severity: 'warning',
      line: scriptStartLine,
      title: 'slogger2 not started in boot script',
      message:
        'Boot script launches services without starting slogger2 first; early driver and io-sock faults will be lost.',
      fixHint: 'Start "slogger2 -s 64k &" followed by "waitfor /dev/slog 5" before other daemons.',
      qnx8Ref: RULE_CATALOG.QNX006.helpUri,
    });
  }

  // QNX007: Missing readiness barriers
  if (hasSlogger2 && !hasWaitforSlog) {
    diagnostics.push({
      ruleId: 'QNX007',
      severity: 'warning',
      line: slogger2Line,
      title: 'Boot race condition: missing waitfor /dev/slog',
      message: 'slogger2 is launched asynchronously (&) without a waitfor /dev/slog synchronization barrier.',
      fixHint: 'Add "waitfor /dev/slog 5" immediately after launching slogger2.',
      qnx8Ref: RULE_CATALOG.QNX007.helpUri,
    });
  }
  if (hasIoSock && !hasIoSockReadiness) {
    diagnostics.push({
      ruleId: 'QNX007',
      severity: 'warning',
      line: ioSockLine,
      title: 'Boot race condition: missing io-sock interface readiness check',
      message:
        'io-sock is launched asynchronously without waiting via `if_up -p <iface>` (or `waitfor /dev/socket`).',
      fixHint: 'Add "if_up -p <iface>" (e.g., "if_up -p cgem0") after launching io-sock.',
      qnx8Ref: RULE_CATALOG.QNX007.helpUri,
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
      qnx8Ref: RULE_CATALOG.QNX007.helpUri,
    });
  }

  // QNX009: tracelogger requires instrumented kernel
  if (hasTracelogger && !hasInstrumentedKernel && hasNonInstrumentedKernelLine > 0) {
    diagnostics.push({
      ruleId: 'QNX009',
      severity: 'warning',
      line: hasNonInstrumentedKernelLine,
      title: 'tracelogger used with non-instrumented kernel',
      message: `Buildfile includes tracelogger (line ${traceloggerLine}) while .boot does not use procnto-smp-instr.`,
      fixHint: 'Switch .boot kernel to "procnto-smp-instr -v" so kernel trace instrumentation events are emitted.',
      qnx8Ref: RULE_CATALOG.QNX009.helpUri,
    });
  }

  // QNX011: Missing PATH / LD_LIBRARY_PATH in .script (info level since procnto provides defaults)
  if (scriptStartLine > 0 && (!hasPathEnv || !hasLdLibPath)) {
    diagnostics.push({
      ruleId: 'QNX011',
      severity: 'info',
      line: scriptStartLine,
      title: 'Explicit PATH / LD_LIBRARY_PATH recommended in .script',
      message: `Missing ${!hasPathEnv ? 'PATH' : ''}${!hasPathEnv && !hasLdLibPath ? ' and ' : ''}${!hasLdLibPath ? 'LD_LIBRARY_PATH' : ''} declaration in .script block.`,
      fixHint:
        'Declare PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin and LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll at top of .script.',
      qnx8Ref: RULE_CATALOG.QNX011.helpUri,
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

  if (/\[[^\]]*\b(module\s*=\s*aps|sched_aps\s*=)[^\]]*\]/i.test(out)) {
    out = out.replace(/\[[^\]]*\b(module\s*=\s*aps|sched_aps\s*=)[^\]]*\]\s*/gi, '');
    changes.push('Removed deprecated [module=aps] / [sched_aps=...] attributes (QNX015).');
  }

  if (/\bprocnto-smp\b(?!-instr)/.test(out)) {
    out = out.replace(/\bprocnto-smp\b(?!-instr)/g, 'procnto-smp-instr');
    changes.push('Upgraded kernel to procnto-smp-instr for QNX OS 8.0 (QNX009/QNX014).');
  }

  if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(out)) {
    out = out
      .split(/\r?\n/)
      .filter((line) => !/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(stripUnquotedComment(line)))
      .join('\n');
    changes.push('Removed QNX 7.1 APS directives (QNX001).');
  }

  if (/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/.test(out)) {
    out = out.replace(/sbin\/io-pkt(?:-[a-zA-Z0-9_-]+)?/g, 'sbin/io-sock');
    out = out.replace(
      /\bio-pkt(?:-[a-zA-Z0-9_-]+)?\s+([^\n&]+)&/g,
      'io-sock -m pci -m phy $1&\n    if_up -p em0'
    );
    out = out.replace(/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/g, 'io-sock');
    changes.push('Migrated legacy io-pkt* networking stack to QNX 8.0 io-sock + if_up readiness check (QNX002/QNX007).');
  }

  if (/\bwaitfor\s+\/dev\/slogger2\b/.test(out)) {
    out = out.replace(/\bwaitfor\s+\/dev\/slogger2\b/g, 'waitfor /dev/slog');
    changes.push('Fixed slogger2 barrier path from /dev/slogger2 to /dev/slog (QNX007).');
  }

  if (/\bwaitfor\s+\/dev\/io-sock(?:\s+\d+)?/.test(out)) {
    out = out.replace(/\bwaitfor\s+\/dev\/io-sock(?:\s+\d+)?/g, 'if_up -p em0');
    changes.push('Replaced /dev/io-sock waitfor with if_up -p readiness check (QNX007).');
  }

  if (/\blibc\.so\.[45]\b/.test(out)) {
    out = out.replace(/\blibc\.so\.[45]\b/g, 'libc.so.6');
    changes.push('Updated legacy libc.so.4/5 reference to QNX 8.0 libc.so.6 (QNX003).');
  }

  if (/\[type=link\]\s*\/usr\/lib\/ldqnx-64\.so\.2=\/proc\/boot\/libc\.so/.test(out)) {
    out = out.replace(/\[type=link\]\s*\/usr\/lib\/ldqnx-64\.so\.2=\/proc\/boot\/libc\.so\r?\n?/g, '');
    changes.push('Removed legacy ldqnx-64.so.2 -> libc.so symlink (QNX003).');
  }

  if (/\[perms\s*=\s*0?[467][0-7]{2}\]/.test(out)) {
    out = out.replace(/\[perms\s*=\s*([0-7]{3,4})\]/g, (m, oct: string) => {
      const mode = Number.parseInt(oct, 8);
      if ((mode & 0o002) !== 0 || (mode & 0o4000) !== 0) {
        return '[perms=0755]';
      }
      return m;
    });
    changes.push('Hardened world-writable/setuid permissions to [perms=0755] (QNX008).');
  }

  if (/\[[^\]]*\s=\s[^\]]*\]/.test(out)) {
    out = out.replace(/\[([^\]]+)\]/g, (_m, inner: string) => `[${inner.replace(/\s*=\s*/g, '=')}]`);
    changes.push('Normalized whitespace around "=" inside mkifs attribute brackets (QNX012).');
  }

  // Ensure PATH, LD_LIBRARY_PATH, and slogger2 + waitfor /dev/slog inside .script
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
        '$1\n    slogger2 -s 64k &\n    waitfor /dev/slog 5'
      );
      changes.push('Added early slogger2 startup and waitfor /dev/slog synchronization barrier (QNX006/QNX007).');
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

  // Deduplicate file entries outside blocks
  const dedupLines: string[] = [];
  const seen = new Set<string>();
  let depth = 0;
  let removedDup = false;
  for (const line of out.split(/\r?\n/)) {
    const trimmed = stripUnquotedComment(line);
    const braces = countBracesOutsideQuotes(trimmed);
    const wasInBlock = depth > 0;
    if (braces.open > 0 || braces.close > 0) {
      depth = Math.max(0, depth + braces.open - braces.close);
      dedupLines.push(line);
      continue;
    }
    if (!wasInBlock && trimmed) {
      const body = trimmed.replace(/^(\[[^\]]*\]\s*)+/, '').trim();
      if (body) {
        const target = body.split('=')[0].trim();
        if (seen.has(target)) {
          removedDup = true;
          continue;
        }
        seen.add(target);
      }
    }
    dedupLines.push(line);
  }
  if (removedDup) {
    changes.push('Removed duplicate IFS file path entry (QNX010).');
  }

  return { fixed: dedupLines.join('\n').trimEnd() + '\n', changes };
}

export function toSarif(fileName: string, analysis: BuildfileAnalysis): Record<string, unknown> {
  const usedRuleIds = Array.from(new Set(analysis.diagnostics.map((d) => d.ruleId))).sort();
  const rules = usedRuleIds.map((id) => ({
    id,
    shortDescription: { text: RULE_CATALOG[id]?.shortDescription ?? id },
    helpUri: RULE_CATALOG[id]?.helpUri ?? QNX8_DOCS_BASE,
  }));

  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [
      {
        tool: {
          driver: {
            name: 'QNX-Lens',
            version: '1.1.0',
            informationUri: 'https://github.com/oppo2357/qnx-lens-studio',
            rules,
          },
        },
        results: analysis.diagnostics.map((d) => ({
          ruleId: d.ruleId,
          level: d.severity === 'info' ? 'note' : d.severity,
          message: { text: `${d.title}: ${d.message} Fix: ${d.fixHint}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: fileName.replace(/\\/g, '/') },
                region: { startLine: d.line },
              },
            },
          ],
        })),
      },
    ],
  };
}
