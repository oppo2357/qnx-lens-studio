const QNX8_DOCS_BASE = "https://www.qnx.com/developers/docs/8.0/";
const RULE_CATALOG = {
  QNX001: {
    shortDescription: "Removed QNX 7.1 APS command in QNX OS 8.0",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.sys_arch/topic/kernel.html`
  },
  QNX002: {
    shortDescription: "Deprecated io-pkt networking stack replaced by io-sock",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.io_sock/topic/about.html`
  },
  QNX003: {
    shortDescription: "Incompatible legacy libc SONAME or ldqnx-64 symlink",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.building/topic/load_process.html`
  },
  QNX004: {
    shortDescription: "Missing standalone QNX 8.0 dynamic linker (ldqnx-64.so.2)",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.building/topic/load_process.html`
  },
  QNX005: {
    shortDescription: "Missing QNX microkernel in .boot block",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`
  },
  QNX006: {
    shortDescription: "slogger2 not started early in boot script",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/s/slogger2.html`
  },
  QNX007: {
    shortDescription: "Boot race condition or invalid waitfor barrier path",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/w/waitfor.html`
  },
  QNX008: {
    shortDescription: "Insecure world-writable or setuid IFS file permissions",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.security/topic/about.html`
  },
  QNX009: {
    shortDescription: "tracelogger requires instrumented procnto-smp-instr kernel",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/t/tracelogger.html`
  },
  QNX010: {
    shortDescription: "Duplicate IFS file path entry",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`
  },
  QNX011: {
    shortDescription: "Missing explicit PATH or LD_LIBRARY_PATH in .script",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`
  },
  QNX012: {
    shortDescription: 'Whitespace around "=" inside mkifs attribute brackets',
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/m/mkifs.html`
  },
  QNX013: {
    shortDescription: "Unsupported 32-bit target architecture (QNX OS 8.0 is 64-bit only)",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.sys_arch/topic/about.html`
  },
  QNX014: {
    shortDescription: "Non-instrumented procnto binary in QNX OS 8.0 .boot block",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.utilities/topic/p/procnto.html`
  },
  QNX015: {
    shortDescription: "Removed [module=aps] / [sched_aps=...] buildfile attribute in QNX OS 8.0",
    helpUri: `${QNX8_DOCS_BASE}#com.qnx.doc.neutrino.sys_arch/topic/kernel.html`
  }
};
function stripUnquotedComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      return line.slice(0, i).trim();
    }
  }
  return line.trim();
}
function countBracesOutsideQuotes(line) {
  let inSingle = false;
  let inDouble = false;
  let open = 0;
  let close = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === "{") open++;
      else if (ch === "}") close++;
    }
  }
  return { open, close };
}
function lintBuildfile(source) {
  const lines = source.split(/\r?\n/);
  const diagnostics = [];
  let blockMode = "none";
  let braceDepth = 0;
  let detectedArch = "unknown";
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
  const filesListed = [];
  const seenFiles = /* @__PURE__ */ new Map();
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const lineNum = idx + 1;
    const stripped = stripUnquotedComment(raw);
    if (!stripped) continue;
    const virtMatch = stripped.match(/\[virtual=([a-zA-Z0-9_+-]+)/);
    if (virtMatch) {
      detectedArch = virtMatch[1];
      detectedArchLine = lineNum;
      if (/^(x86|armle|armle-v7|armv7|mips|ppc|sh)(?:$|,)/i.test(detectedArch)) {
        diagnostics.push({
          ruleId: "QNX013",
          severity: "error",
          line: detectedArchLine,
          title: "Unsupported 32-bit target architecture in QNX OS 8.0",
          message: `Detected [virtual=${detectedArch},...]. QNX OS 8.0 is strictly 64-bit (aarch64le or x86_64 only).`,
          fixHint: "Migrate buildfile and target binaries to aarch64le or x86_64 with QNX SDP 8.0.",
          qnx8Ref: RULE_CATALOG.QNX013.helpUri
        });
      }
    }
    if (/\[[^\]]*\b(module\s*=\s*aps|sched_aps\s*=)[^\]]*\]/i.test(stripped)) {
      diagnostics.push({
        ruleId: "QNX015",
        severity: "error",
        line: lineNum,
        title: "Removed APS buildfile attribute ([module=aps])",
        message: `Found "${stripped}". Adaptive Partitioning Scheduler (APS) module attributes are removed in QNX OS 8.0.`,
        fixHint: "Remove [module=aps] / [sched_aps=...] and isolate CPU load via priority architecture, CPU runmask (on -C / ThreadCtl(_NTO_TCTL_RUNMASK)), or per-thread POSIX SCHED_SPORADIC.",
        qnx8Ref: RULE_CATALOG.QNX015.helpUri
      });
    }
    let flaggedPermOnLine = false;
    const permMatch = stripped.match(/\[[^\]]*\bperms\s*=\s*([0-7]{3,4})\b[^\]]*\]/);
    if (permMatch) {
      const mode = Number.parseInt(permMatch[1], 8);
      if ((mode & 2) !== 0 || (mode & 2048) !== 0) {
        flaggedPermOnLine = true;
        diagnostics.push({
          ruleId: "QNX008",
          severity: "warning",
          line: lineNum,
          title: (mode & 2048) !== 0 ? "Setuid IFS permission bit detected" : "Overly permissive world-writable IFS permissions",
          message: `Found [perms=${permMatch[1]}]. World-writable or setuid image entries violate QNX least-privilege posture.`,
          fixHint: "Use [perms=0755] for executables and [perms=0644] for read-only config files.",
          qnx8Ref: RULE_CATALOG.QNX008.helpUri
        });
      }
    }
    if (!flaggedPermOnLine) {
      const bracketMatches = stripped.match(/\[[^\]]+\]/g);
      if (bracketMatches) {
        for (const b of bracketMatches) {
          if (/\s=\s|\s=|=\s/.test(b)) {
            diagnostics.push({
              ruleId: "QNX012",
              severity: "info",
              line: lineNum,
              title: "mkifs attribute whitespace hazard",
              message: `Attribute block "${b}" contains spaces around "=". QNX mkifs expects tight key=value syntax.`,
              fixHint: `Remove spaces around "=" (e.g., ${b.replace(/\s*=\s*/g, "=")}).`,
              qnx8Ref: RULE_CATALOG.QNX012.helpUri
            });
          }
        }
      }
    }
    const braces = countBracesOutsideQuotes(stripped);
    if (blockMode === "none") {
      if (/\.boot\s*=/.test(stripped) && braces.open > 0) {
        blockMode = "boot";
        braceDepth = braces.open - braces.close;
        if (braceDepth <= 0) blockMode = "none";
        continue;
      }
      if (/\.script\s*=/.test(stripped) && braces.open > 0) {
        blockMode = "script";
        scriptStartLine = lineNum;
        braceDepth = braces.open - braces.close;
        if (braceDepth <= 0) blockMode = "none";
        continue;
      }
      if (/=\s*\{/.test(stripped) && braces.open > 0) {
        const body2 = stripped.replace(/^(\[[^\]]*\]\s*)+/, "");
        const inlineTarget = body2.split("=")[0].trim();
        if (inlineTarget) {
          filesListed.push(inlineTarget);
          const prevLine = seenFiles.get(inlineTarget);
          if (prevLine !== void 0) {
            diagnostics.push({
              ruleId: "QNX010",
              severity: "error",
              line: lineNum,
              title: "Duplicate IFS file entry",
              message: `Path "${inlineTarget}" is already declared on line ${prevLine}.`,
              fixHint: `Remove duplicate entry "${inlineTarget}" on line ${lineNum}.`,
              qnx8Ref: RULE_CATALOG.QNX010.helpUri
            });
          } else {
            seenFiles.set(inlineTarget, lineNum);
          }
        }
        blockMode = "inline";
        braceDepth = braces.open - braces.close;
        if (braceDepth <= 0) blockMode = "none";
        continue;
      }
    } else {
      braceDepth += braces.open - braces.close;
      if (braceDepth <= 0) {
        blockMode = "none";
        braceDepth = 0;
        continue;
      }
      if (blockMode === "inline") {
        continue;
      }
    }
    if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(stripped)) {
      diagnostics.push({
        ruleId: "QNX001",
        severity: "error",
        line: lineNum,
        title: "Removed QNX 7.1 APS directive in QNX 8.0",
        message: `Adaptive Partitioning Scheduler command "${stripped}" is not supported in QNX OS 8.0.`,
        fixHint: "Remove sched_aps/aps directives. Migrate group budgets using CPU core pinning (on -C / ThreadCtl runmask), explicit priority tiers, and per-thread POSIX SCHED_SPORADIC.",
        qnx8Ref: RULE_CATALOG.QNX001.helpUri
      });
    }
    if (/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/.test(stripped)) {
      diagnostics.push({
        ruleId: "QNX002",
        severity: "error",
        line: lineNum,
        title: "Deprecated io-pkt networking stack",
        message: `"${stripped}" references legacy io-pkt, which QNX OS 8.0 replaces with io-sock.`,
        fixHint: 'Replace io-pkt-* with "io-sock -m pci -m phy -d <driver> &" + "if_up -p <iface>" and bundle sbin/io-sock.',
        qnx8Ref: RULE_CATALOG.QNX002.helpUri
      });
    }
    if (/\blibc\.so\.[45]\b/.test(stripped)) {
      diagnostics.push({
        ruleId: "QNX003",
        severity: "error",
        line: lineNum,
        title: "Incompatible legacy libc SONAME (libc.so.4/5)",
        message: `Line references "${stripped}". QNX OS 8.0 uses libc.so.6 and requires recompilation with SDP 8.0 qcc.`,
        fixHint: "Replace with lib/libc.so.6 (or libc.so) from QNX SDP 8.0 target sysroot.",
        qnx8Ref: RULE_CATALOG.QNX003.helpUri
      });
    }
    if (/ldqnx-64\.so\.2\s*=\s*\/proc\/boot\/libc\.so/.test(stripped)) {
      diagnostics.push({
        ruleId: "QNX003",
        severity: "error",
        line: lineNum,
        title: "Legacy runtime linker symlink to libc.so",
        message: "QNX OS 8.0 decoupled ldqnx-64.so.2 from libc.so. Symlinking ldqnx-64.so.2 to /proc/boot/libc.so fails at boot.",
        fixHint: "Bundle standalone linker directly: /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2",
        qnx8Ref: RULE_CATALOG.QNX003.helpUri
      });
    }
    if (blockMode === "boot") {
      if (/\bprocnto-smp-instr\b/.test(stripped)) {
        hasBootKernel = true;
        hasInstrumentedKernel = true;
      } else if (/\bprocnto-smp\b|\bprocnto\b/.test(stripped)) {
        hasBootKernel = true;
        hasNonInstrumentedKernelLine = lineNum;
        diagnostics.push({
          ruleId: "QNX014",
          severity: "error",
          line: lineNum,
          title: "Non-instrumented procnto binary in QNX OS 8.0 .boot",
          message: `Found "${stripped}". QNX OS 8.0 standardizes on procnto-smp-instr; legacy procnto-smp/procnto binaries are absent in SDP 8.0.`,
          fixHint: 'Replace with "procnto-smp-instr -v" inside the .boot block.',
          qnx8Ref: RULE_CATALOG.QNX014.helpUri
        });
      }
      continue;
    }
    if (blockMode === "script") {
      if (/\bPATH=/.test(stripped)) hasPathEnv = true;
      if (/\bLD_LIBRARY_PATH=/.test(stripped)) hasLdLibPath = true;
      if (/\bslogger2\b/.test(stripped)) {
        hasSlogger2 = true;
        slogger2Line = lineNum;
      }
      if (/\bwaitfor\s+\/dev\/slog2?\b/.test(stripped)) {
        hasWaitforSlog = true;
      } else if (/\bwaitfor\s+\/dev\/slogger2\b/.test(stripped)) {
        diagnostics.push({
          ruleId: "QNX007",
          severity: "warning",
          line: lineNum,
          title: "Invalid slogger2 waitfor path (/dev/slogger2)",
          message: "slogger2 registers /dev/slog (not /dev/slogger2). Waiting on /dev/slogger2 will stall until timeout on boot.",
          fixHint: 'Change to "waitfor /dev/slog 5".',
          qnx8Ref: RULE_CATALOG.QNX007.helpUri
        });
        hasWaitforSlog = true;
      }
      if (/\bio-sock\b/.test(stripped)) {
        hasIoSock = true;
        ioSockLine = lineNum;
      }
      if (/\bif_up\b|\bwaitfor\s+\/dev\/socket\b|\bdhcpcd\b/.test(stripped)) {
        hasIoSockReadiness = true;
      } else if (/\bwaitfor\s+\/dev\/io-sock\b/.test(stripped)) {
        diagnostics.push({
          ruleId: "QNX007",
          severity: "warning",
          line: lineNum,
          title: "Unreliable io-sock waitfor path (/dev/io-sock)",
          message: "QNX OS 8.0 io-sock uses /dev/socket and recommends `if_up -p <iface>` for interface readiness; /dev/io-sock will time out.",
          fixHint: 'Replace with "if_up -p <iface>" (e.g., "if_up -p cgem0" or "if_up -p em0").',
          qnx8Ref: RULE_CATALOG.QNX007.helpUri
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
    const body = stripped.replace(/^(\[[^\]]*\]\s*)+/, "").trim();
    if (body) {
      const targetPath = body.split("=")[0].trim();
      if (targetPath) {
        filesListed.push(targetPath);
        if (/ldqnx-64\.so\.2|ldqnx\.so\.2/.test(body) && !/\/proc\/boot\/libc\.so/.test(body)) {
          hasStandaloneLinker = true;
        }
        if (/\btracelogger\b/.test(targetPath)) {
          hasTracelogger = true;
          if (traceloggerLine === -1) traceloggerLine = lineNum;
        }
        const prevLine = seenFiles.get(targetPath);
        if (prevLine !== void 0) {
          diagnostics.push({
            ruleId: "QNX010",
            severity: "error",
            line: lineNum,
            title: "Duplicate IFS file entry",
            message: `Path "${targetPath}" is already declared on line ${prevLine}. Duplicate paths cause mkifs conflicts or silent overrides.`,
            fixHint: `Remove duplicate entry "${targetPath}" on line ${lineNum}.`,
            qnx8Ref: RULE_CATALOG.QNX010.helpUri
          });
        } else {
          seenFiles.set(targetPath, lineNum);
        }
      }
    }
  }
  const is64Bit = /64|aarch64|x86_64/i.test(detectedArch) || detectedArch === "unknown";
  if (is64Bit && !hasStandaloneLinker) {
    diagnostics.push({
      ruleId: "QNX004",
      severity: "error",
      line: Math.max(1, lines.length),
      title: "Missing standalone QNX 8.0 runtime linker (ldqnx-64.so.2)",
      message: "No standalone /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2 entry found. Dynamically linked 64-bit ELF binaries cannot start.",
      fixHint: 'Add "/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2" under your [perms=0755] file list.',
      qnx8Ref: RULE_CATALOG.QNX004.helpUri
    });
  }
  if (!hasBootKernel) {
    diagnostics.push({
      ruleId: "QNX005",
      severity: "error",
      line: 1,
      title: "Missing QNX microkernel in .boot block",
      message: "No procnto-smp-instr binary declared in [virtual=...] .boot block.",
      fixHint: 'Add "procnto-smp-instr -v" inside the .boot block after your board startup binary.',
      qnx8Ref: RULE_CATALOG.QNX005.helpUri
    });
  }
  if (scriptStartLine > 0 && !hasSlogger2) {
    diagnostics.push({
      ruleId: "QNX006",
      severity: "warning",
      line: scriptStartLine,
      title: "slogger2 not started in boot script",
      message: "Boot script launches services without starting slogger2 first; early driver and io-sock faults will be lost.",
      fixHint: 'Start "slogger2 -s 64k &" followed by "waitfor /dev/slog 5" before other daemons.',
      qnx8Ref: RULE_CATALOG.QNX006.helpUri
    });
  }
  if (hasSlogger2 && !hasWaitforSlog) {
    diagnostics.push({
      ruleId: "QNX007",
      severity: "warning",
      line: slogger2Line,
      title: "Boot race condition: missing waitfor /dev/slog",
      message: "slogger2 is launched asynchronously (&) without a waitfor /dev/slog synchronization barrier.",
      fixHint: 'Add "waitfor /dev/slog 5" immediately after launching slogger2.',
      qnx8Ref: RULE_CATALOG.QNX007.helpUri
    });
  }
  if (hasIoSock && !hasIoSockReadiness) {
    diagnostics.push({
      ruleId: "QNX007",
      severity: "warning",
      line: ioSockLine,
      title: "Boot race condition: missing io-sock interface readiness check",
      message: "io-sock is launched asynchronously without waiting via `if_up -p <iface>` (or `waitfor /dev/socket`).",
      fixHint: 'Add "if_up -p <iface>" (e.g., "if_up -p cgem0") after launching io-sock.',
      qnx8Ref: RULE_CATALOG.QNX007.helpUri
    });
  }
  if (hasPciServer && !hasWaitforPci) {
    diagnostics.push({
      ruleId: "QNX007",
      severity: "warning",
      line: pciServerLine,
      title: "Boot race condition: missing waitfor /dev/pci",
      message: "pci-server is started without waiting for /dev/pci before PCI drivers initialize.",
      fixHint: 'Add "waitfor /dev/pci 5" immediately after pci-server.',
      qnx8Ref: RULE_CATALOG.QNX007.helpUri
    });
  }
  if (hasTracelogger && !hasInstrumentedKernel && hasNonInstrumentedKernelLine > 0) {
    diagnostics.push({
      ruleId: "QNX009",
      severity: "warning",
      line: hasNonInstrumentedKernelLine,
      title: "tracelogger used with non-instrumented kernel",
      message: `Buildfile includes tracelogger (line ${traceloggerLine}) while .boot does not use procnto-smp-instr.`,
      fixHint: 'Switch .boot kernel to "procnto-smp-instr -v" so kernel trace instrumentation events are emitted.',
      qnx8Ref: RULE_CATALOG.QNX009.helpUri
    });
  }
  if (scriptStartLine > 0 && (!hasPathEnv || !hasLdLibPath)) {
    diagnostics.push({
      ruleId: "QNX011",
      severity: "info",
      line: scriptStartLine,
      title: "Explicit PATH / LD_LIBRARY_PATH recommended in .script",
      message: `Missing ${!hasPathEnv ? "PATH" : ""}${!hasPathEnv && !hasLdLibPath ? " and " : ""}${!hasLdLibPath ? "LD_LIBRARY_PATH" : ""} declaration in .script block.`,
      fixHint: "Declare PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin and LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll at top of .script.",
      qnx8Ref: RULE_CATALOG.QNX011.helpUri
    });
  }
  diagnostics.sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));
  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.filter((d) => d.severity === "warning").length;
  const infoCount = diagnostics.filter((d) => d.severity === "info").length;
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
    filesListed
  };
}
function autoFixBuildfile(source) {
  const changes = [];
  let out = source;
  if (/\[[^\]]*\b(module\s*=\s*aps|sched_aps\s*=)[^\]]*\]/i.test(out)) {
    out = out.replace(/\[[^\]]*\b(module\s*=\s*aps|sched_aps\s*=)[^\]]*\]\s*/gi, "");
    changes.push("Removed deprecated [module=aps] / [sched_aps=...] attributes (QNX015).");
  }
  if (/\bprocnto-smp\b(?!-instr)/.test(out)) {
    out = out.replace(/\bprocnto-smp\b(?!-instr)/g, "procnto-smp-instr");
    changes.push("Upgraded kernel to procnto-smp-instr for QNX OS 8.0 (QNX009/QNX014).");
  }
  if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(out)) {
    out = out.split(/\r?\n/).filter((line) => !/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(stripUnquotedComment(line))).join("\n");
    changes.push("Removed QNX 7.1 APS directives (QNX001).");
  }
  if (/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/.test(out)) {
    out = out.replace(/sbin\/io-pkt(?:-[a-zA-Z0-9_-]+)?/g, "sbin/io-sock");
    out = out.replace(
      /\bio-pkt(?:-[a-zA-Z0-9_-]+)?\s+([^\n&]+)&/g,
      "io-sock -m pci -m phy $1&\n    if_up -p em0"
    );
    out = out.replace(/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/g, "io-sock");
    changes.push("Migrated legacy io-pkt* networking stack to QNX 8.0 io-sock + if_up readiness check (QNX002/QNX007).");
  }
  if (/\bwaitfor\s+\/dev\/slogger2\b/.test(out)) {
    out = out.replace(/\bwaitfor\s+\/dev\/slogger2\b/g, "waitfor /dev/slog");
    changes.push("Fixed slogger2 barrier path from /dev/slogger2 to /dev/slog (QNX007).");
  }
  if (/\bwaitfor\s+\/dev\/io-sock(?:\s+\d+)?/.test(out)) {
    out = out.replace(/\bwaitfor\s+\/dev\/io-sock(?:\s+\d+)?/g, "if_up -p em0");
    changes.push("Replaced /dev/io-sock waitfor with if_up -p readiness check (QNX007).");
  }
  if (/\blibc\.so\.[45]\b/.test(out)) {
    out = out.replace(/\blibc\.so\.[45]\b/g, "libc.so.6");
    changes.push("Updated legacy libc.so.4/5 reference to QNX 8.0 libc.so.6 (QNX003).");
  }
  if (/\[type=link\]\s*\/usr\/lib\/ldqnx-64\.so\.2=\/proc\/boot\/libc\.so/.test(out)) {
    out = out.replace(/\[type=link\]\s*\/usr\/lib\/ldqnx-64\.so\.2=\/proc\/boot\/libc\.so\r?\n?/g, "");
    changes.push("Removed legacy ldqnx-64.so.2 -> libc.so symlink (QNX003).");
  }
  if (/\[perms\s*=\s*0?[467][0-7]{2}\]/.test(out)) {
    out = out.replace(/\[perms\s*=\s*([0-7]{3,4})\]/g, (m, oct) => {
      const mode = Number.parseInt(oct, 8);
      if ((mode & 2) !== 0 || (mode & 2048) !== 0) {
        return "[perms=0755]";
      }
      return m;
    });
    changes.push("Hardened world-writable/setuid permissions to [perms=0755] (QNX008).");
  }
  if (/\[[^\]]*\s=\s[^\]]*\]/.test(out)) {
    out = out.replace(/\[([^\]]+)\]/g, (_m, inner) => `[${inner.replace(/\s*=\s*/g, "=")}]`);
    changes.push('Normalized whitespace around "=" inside mkifs attribute brackets (QNX012).');
  }
  if (/\[\+script\]\s*\.script\s*=\s*\{/.test(out)) {
    if (!/\bPATH=/.test(out) || !/\bLD_LIBRARY_PATH=/.test(out)) {
      out = out.replace(
        /(\[\+script\]\s*\.script\s*=\s*\{)/,
        "$1\n    PATH=/proc/boot:/bin:/usr/bin:/sbin:/usr/sbin\n    LD_LIBRARY_PATH=/proc/boot:/lib:/usr/lib:/lib/dll"
      );
      changes.push("Added explicit PATH and LD_LIBRARY_PATH to .script block (QNX011).");
    }
    if (!/\bslogger2\b/.test(out)) {
      out = out.replace(
        /(LD_LIBRARY_PATH=[^\n]*)/,
        "$1\n    slogger2 -s 64k &\n    waitfor /dev/slog 5"
      );
      changes.push("Added early slogger2 startup and waitfor /dev/slog synchronization barrier (QNX006/QNX007).");
    }
  }
  if (!/\/usr\/lib\/ldqnx-64\.so\.2=ldqnx-64\.so\.2/.test(out)) {
    out = out.trimEnd() + "\n/usr/lib/ldqnx-64.so.2=ldqnx-64.so.2\n";
    changes.push("Bundled standalone QNX 8.0 dynamic linker /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2 (QNX004).");
  }
  if (!/sbin\/slogger2/.test(out)) {
    out = out.trimEnd() + "\nsbin/slogger2\n";
  }
  const dedupLines = [];
  const seen = /* @__PURE__ */ new Set();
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
      const body = trimmed.replace(/^(\[[^\]]*\]\s*)+/, "").trim();
      if (body) {
        const target = body.split("=")[0].trim();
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
    changes.push("Removed duplicate IFS file path entry (QNX010).");
  }
  return { fixed: dedupLines.join("\n").trimEnd() + "\n", changes };
}
function toSarif(fileName, analysis) {
  const usedRuleIds = Array.from(new Set(analysis.diagnostics.map((d) => d.ruleId))).sort();
  const rules = usedRuleIds.map((id) => {
    var _a, _b;
    return {
      id,
      shortDescription: { text: ((_a = RULE_CATALOG[id]) == null ? void 0 : _a.shortDescription) ?? id },
      helpUri: ((_b = RULE_CATALOG[id]) == null ? void 0 : _b.helpUri) ?? QNX8_DOCS_BASE
    };
  });
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [
      {
        tool: {
          driver: {
            name: "QNX-Lens",
            version: "1.1.0",
            informationUri: "https://github.com/oppo2357/qnx-lens-studio",
            rules
          }
        },
        results: analysis.diagnostics.map((d) => ({
          ruleId: d.ruleId,
          level: d.severity === "info" ? "note" : d.severity,
          message: { text: `${d.title}: ${d.message} Fix: ${d.fixHint}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: fileName.replace(/\\/g, "/") },
                region: { startLine: d.line }
              }
            }
          ]
        }))
      }
    ]
  };
}
const SLOG_LABELS = {
  0: "SHUTDOWN",
  1: "CRITICAL",
  2: "ERROR",
  3: "WARNING",
  4: "NOTICE",
  5: "INFO",
  6: "DEBUG1",
  7: "DEBUG2"
};
const LABEL_TO_SEVERITY = {
  SHUTDOWN: 0,
  CRITICAL: 1,
  CRIT: 1,
  ERROR: 2,
  ERR: 2,
  WARNING: 3,
  WARN: 3,
  NOTICE: 4,
  INFO: 5,
  DEBUG1: 6,
  DEBUG: 6,
  DEBUG2: 7
};
function inferSeverityFromMessage(msg) {
  if (/\b(critical|panic|fatal|jitter spike|exceeded)\b/i.test(msg)) return 1;
  if (/\b(error|failed|timeout|mbuf|exhausted)\b/i.test(msg)) return 2;
  if (/\b(warn|watermark|retry|degraded)\b/i.test(msg)) return 3;
  if (/\b(notice|prio_after=|demoted)\b/i.test(msg)) return 4;
  return 5;
}
function parseSlog2(raw) {
  const entries = [];
  const lines = raw.split(/\r?\n/);
  const re = /^([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\S+)\s+(\S+)\s+(\d+)(?:\s+(SHUTDOWN|CRITICAL|CRIT|ERROR|ERR|WARNING|WARN|NOTICE|INFO|DEBUG1|DEBUG2|DEBUG))?\s+(.*)$/;
  lines.forEach((line, idx) => {
    var _a;
    const trimmed = line.trim();
    if (!trimmed) return;
    const m = trimmed.match(re);
    if (m) {
      const rawNum = Number(m[4]);
      const explicitLabel = (_a = m[5]) == null ? void 0 : _a.toUpperCase();
      const message = m[6].trim();
      let severityCode;
      let eventCode;
      if (explicitLabel && explicitLabel in LABEL_TO_SEVERITY) {
        severityCode = LABEL_TO_SEVERITY[explicitLabel];
        eventCode = rawNum;
      } else if (rawNum >= 0 && rawNum <= 7) {
        severityCode = rawNum;
      } else {
        eventCode = rawNum;
        severityCode = inferSeverityFromMessage(message);
      }
      entries.push({
        line: idx + 1,
        timestamp: m[1],
        bufferSet: m[2],
        buffer: m[3],
        severityCode,
        ...eventCode !== void 0 ? { eventCode } : {},
        severityLabel: SLOG_LABELS[severityCode] ?? "INFO",
        message
      });
    }
  });
  return entries;
}
function parsePidin(raw) {
  var _a;
  const out = [];
  const lines = raw.split(/\r?\n/);
  const re = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)([frso]?)\s+([A-Z_]+)(?:\s+(.*))?$/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const policyMap = {
      f: "FIFO",
      r: "RR",
      s: "SPORADIC",
      o: "OTHER",
      "": "?"
    };
    out.push({
      pid: Number(m[1]),
      tid: Number(m[2]),
      name: m[3],
      priority: Number(m[4]),
      policy: policyMap[m[5]] ?? "?",
      state: m[6],
      blockedOn: ((_a = m[7]) == null ? void 0 : _a.trim()) || void 0
    });
  }
  return out;
}
function inspectQnxLogs(slogRaw, pidinRaw) {
  const slogEntries = parseSlog2(slogRaw);
  const pidinThreads = parsePidin(pidinRaw);
  const criticalCount = slogEntries.filter((e) => e.severityCode <= 1).length;
  const errorCount = slogEntries.filter((e) => e.severityCode === 2).length;
  const warningCount = slogEntries.filter((e) => e.severityCode === 3).length;
  const blockedReplyThreads = pidinThreads.filter(
    (t) => t.state === "REPLY" || t.state === "NET_REPLY" || t.state === "MUTEX"
  );
  const findings = [];
  const pidThreadsMap = /* @__PURE__ */ new Map();
  for (const t of pidinThreads) {
    const key = String(t.pid);
    const list = pidThreadsMap.get(key) ?? [];
    list.push(t);
    pidThreadsMap.set(key, list);
  }
  for (const t of pidinThreads) {
    if ((t.state === "REPLY" || t.state === "NET_REPLY") && t.blockedOn) {
      const targetPid = t.blockedOn.split(/\s+/)[0];
      const serverThreads = pidThreadsMap.get(targetPid) ?? [];
      const mutexStuck = serverThreads.find((s) => s.state === "MUTEX");
      if (mutexStuck) {
        findings.push({
          severity: "error",
          title: `Chained IPC + MUTEX Stall (${t.name} -> ${mutexStuck.name})`,
          detail: `High-priority thread ${t.name} (prio ${t.priority}) is ${t.state}-blocked on PID ${mutexStuck.pid} (${mutexStuck.name}, prio ${mutexStuck.priority}), which is stalled on MUTEX ${mutexStuck.blockedOn ?? ""}.`
        });
      }
      const highestServerPrio = serverThreads.reduce((max, s) => Math.max(max, s.priority), -1);
      if (serverThreads.length > 0 && highestServerPrio < t.priority) {
        findings.push({
          severity: "warning",
          title: `QNX016: Priority Inheritance Missing (${t.name} -> PID ${targetPid})`,
          detail: `Client ${t.name} (prio ${t.priority}) is ${t.state}-blocked on PID ${targetPid}, whose max thread priority is only ${highestServerPrio}. Check for _NTO_CHF_FIXED_PRIORITY on the server channel.`
        });
      }
    }
  }
  for (const e of slogEntries) {
    if (/io_sock|io-sock|cgem|em\d|vtnet/i.test(`${e.bufferSet} ${e.message}`) && /mbuf|dropped/i.test(e.message)) {
      findings.push({
        severity: "error",
        title: `io-sock Packet Drop Detected (${e.bufferSet})`,
        detail: `${e.timestamp}: ${e.message}. Increase io-sock mbuf/rx ring budget or isolate uplink bursts.`
      });
    }
    if (/jitter|deadline|timeout/i.test(e.message) && e.severityCode <= 2) {
      findings.push({
        severity: "error",
        title: `Real-Time Latency Violation (${e.bufferSet})`,
        detail: `${e.timestamp}: ${e.message}.`
      });
    }
    const ssMatch = e.message.match(/prio_before=(\d+)\s+prio_after=(\d+)/);
    if (ssMatch && Number(ssMatch[2]) < Number(ssMatch[1])) {
      findings.push({
        severity: "info",
        title: `SCHED_SPORADIC Demotion Verified (${e.bufferSet})`,
        detail: `${e.timestamp}: Verified live priority drop ${ssMatch[1]} -> ${ssMatch[2]} after budget exhaustion (${e.message}).`
      });
    }
  }
  if (findings.length === 0 && (slogEntries.length > 0 || pidinThreads.length > 0)) {
    findings.push({
      severity: "info",
      title: "No critical stalls or dropped packets detected",
      detail: `Parsed ${slogEntries.length} slog2info entries and ${pidinThreads.length} pidin threads cleanly.`
    });
  }
  const buffers = Array.from(new Set(slogEntries.map((e) => e.bufferSet)));
  return {
    slogEntries,
    pidinThreads,
    criticalCount,
    errorCount,
    warningCount,
    blockedReplyThreads,
    findings,
    buffers
  };
}
function buildIncidentMarkdown(report) {
  const lines = [
    "# QNX OS 8.0 Host Diagnostic Brief",
    "",
    `- slog2info lines parsed: ${report.slogEntries.length} (Critical: ${report.criticalCount}, Error: ${report.errorCount}, Warning: ${report.warningCount})`,
    `- pidin threads parsed: ${report.pidinThreads.length} (REPLY/MUTEX blocked: ${report.blockedReplyThreads.length})`,
    "",
    "## Automated Root-Cause Findings",
    ...report.findings.map((f) => `- **[${f.severity.toUpperCase()}] ${f.title}**: ${f.detail}`),
    "",
    "## High-Severity slog2info Events",
    ...report.slogEntries.filter((e) => e.severityCode <= 3).map((e) => `- \`${e.timestamp}\` \`${e.bufferSet}\` (${e.severityLabel}): ${e.message}`)
  ];
  return lines.join("\n") + "\n";
}
export {
  autoFixBuildfile,
  buildIncidentMarkdown,
  inspectQnxLogs,
  lintBuildfile,
  toSarif
};
