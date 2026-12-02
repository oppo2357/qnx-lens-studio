#!/usr/bin/env node
/**
 * QNX-Lens Cross-Platform Host CLI (Windows / macOS / Linux)
 * Usage:
 *   node cli/qnx-lens.mjs lint <buildfile> [--format text|json|sarif] [--fix]
 *   node cli/qnx-lens.mjs inspect-logs <slog2file> <pidinfile> [--format md|json]
 */
import fs from 'node:fs';
import path from 'node:path';

function lintBuildfileCli(source) {
  const lines = source.split(/\r?\n/);
  const diagnostics = [];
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
  const seenFiles = new Map();

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const stripped = lines[idx].replace(/#.*$/, '').trim();
    if (!stripped) continue;

    const virtMatch = stripped.match(/\[virtual=([a-zA-Z0-9_+-]+)/);
    if (virtMatch) detectedArch = virtMatch[1];

    const bracketMatches = stripped.match(/\[[^\]]+\]/g);
    if (bracketMatches) {
      for (const b of bracketMatches) {
        if (/\s=\s|\s=|=\s/.test(b)) {
          diagnostics.push({ ruleId: 'QNX012', severity: 'info', line: lineNum, title: 'mkifs attribute whitespace hazard', message: `Spaces around '=' in ${b}` });
        }
      }
    }

    if (/\.boot\s*=/.test(stripped) && stripped.includes('{')) { inBoot = true; continue; }
    if (/\.script\s*=/.test(stripped) && stripped.includes('{')) { inScript = true; scriptStartLine = lineNum; continue; }
    if (stripped === '}') { inBoot = false; inScript = false; continue; }

    if (/\b(sched_aps|aps\s+create|aps\s+modify|aps\s+show)\b/.test(stripped)) {
      diagnostics.push({ ruleId: 'QNX001', severity: 'error', line: lineNum, title: 'Removed QNX 7.1 APS directive', message: `APS is removed in QNX OS 8.0: ${stripped}` });
    }
    if (/\bio-pkt(?:-[a-zA-Z0-9_-]+)?\b/.test(stripped)) {
      diagnostics.push({ ruleId: 'QNX002', severity: 'error', line: lineNum, title: 'Deprecated io-pkt stack', message: `Replace with io-sock in QNX OS 8.0: ${stripped}` });
    }
    if (/\blibc\.so\.[45]\b/.test(stripped)) {
      diagnostics.push({ ruleId: 'QNX003', severity: 'error', line: lineNum, title: 'Legacy libc SONAME', message: `QNX OS 8.0 uses libc.so.6: ${stripped}` });
    }
    if (/ldqnx-64\.so\.2\s*=\s*\/proc\/boot\/libc\.so/.test(stripped)) {
      diagnostics.push({ ruleId: 'QNX003', severity: 'error', line: lineNum, title: 'Legacy ldqnx-64 symlink', message: 'Bundle standalone /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2' });
    }
    if (/perms\s*=\s*0?777\b/.test(stripped)) {
      diagnostics.push({ ruleId: 'QNX008', severity: 'warning', line: lineNum, title: 'Overly permissive 0777 permissions', message: `Use [perms=0755]: ${stripped}` });
    }

    if (inBoot) {
      if (/\bprocnto-smp-instr\b/.test(stripped)) { hasBootKernel = true; hasInstrumentedKernel = true; }
      else if (/\bprocnto-smp\b|\bprocnto\b/.test(stripped)) { hasBootKernel = true; hasNonInstrumentedKernelLine = lineNum; }
      continue;
    }
    if (inScript) {
      if (/\bPATH=/.test(stripped)) hasPathEnv = true;
      if (/\bLD_LIBRARY_PATH=/.test(stripped)) hasLdLibPath = true;
      if (/\bslogger2\b/.test(stripped)) { hasSlogger2 = true; slogger2Line = lineNum; }
      if (/\bwaitfor\s+\/dev\/slogger2\b/.test(stripped)) hasWaitforSlogger2 = true;
      if (/\bio-sock\b/.test(stripped)) { hasIoSock = true; ioSockLine = lineNum; }
      if (/\bwaitfor\s+\/dev\/io-sock\b/.test(stripped)) hasWaitforIoSock = true;
      if (/\bpci-server\b/.test(stripped)) { hasPciServer = true; pciServerLine = lineNum; }
      if (/\bwaitfor\s+\/dev\/pci\b/.test(stripped)) hasWaitforPci = true;
      if (/\btracelogger\b/.test(stripped)) { hasTracelogger = true; traceloggerLine = lineNum; }
      continue;
    }
    if (!stripped.startsWith('[')) {
      const targetPath = stripped.split('=')[0].trim();
      if (targetPath) {
        if (/ldqnx-64\.so\.2|ldqnx\.so\.2/.test(stripped) && !/\/proc\/boot\/libc\.so/.test(stripped)) hasStandaloneLinker = true;
        if (/\btracelogger\b/.test(targetPath)) { hasTracelogger = true; if (traceloggerLine === -1) traceloggerLine = lineNum; }
        if (seenFiles.has(targetPath)) {
          diagnostics.push({ ruleId: 'QNX010', severity: 'error', line: lineNum, title: 'Duplicate IFS entry', message: `Duplicate path ${targetPath} (first seen line ${seenFiles.get(targetPath)})` });
        } else {
          seenFiles.set(targetPath, lineNum);
        }
      }
    }
  }

  const is64 = /64|aarch64|x86_64/i.test(detectedArch) || detectedArch === 'unknown';
  if (is64 && !hasStandaloneLinker) diagnostics.push({ ruleId: 'QNX004', severity: 'error', line: Math.max(1, lines.length), title: 'Missing standalone ldqnx-64.so.2', message: 'Add /usr/lib/ldqnx-64.so.2=ldqnx-64.so.2' });
  if (!hasBootKernel) diagnostics.push({ ruleId: 'QNX005', severity: 'error', line: 1, title: 'Missing procnto kernel', message: 'Add procnto-smp-instr -v inside .boot' });
  if (scriptStartLine > 0 && !hasSlogger2) diagnostics.push({ ruleId: 'QNX006', severity: 'warning', line: scriptStartLine, title: 'slogger2 not started', message: 'Start slogger2 early in .script' });
  if (hasSlogger2 && !hasWaitforSlogger2) diagnostics.push({ ruleId: 'QNX007', severity: 'warning', line: slogger2Line, title: 'Missing waitfor /dev/slogger2', message: 'Add waitfor /dev/slogger2 5' });
  if (hasIoSock && !hasWaitforIoSock) diagnostics.push({ ruleId: 'QNX007', severity: 'warning', line: ioSockLine, title: 'Missing waitfor /dev/io-sock', message: 'Add waitfor /dev/io-sock 5' });
  if (hasPciServer && !hasWaitforPci) diagnostics.push({ ruleId: 'QNX007', severity: 'warning', line: pciServerLine, title: 'Missing waitfor /dev/pci', message: 'Add waitfor /dev/pci 5' });
  if (hasTracelogger && !hasInstrumentedKernel && hasNonInstrumentedKernelLine > 0) diagnostics.push({ ruleId: 'QNX009', severity: 'warning', line: hasNonInstrumentedKernelLine, title: 'tracelogger requires procnto-smp-instr', message: 'Switch .boot kernel to procnto-smp-instr' });
  if (scriptStartLine > 0 && (!hasPathEnv || !hasLdLibPath)) diagnostics.push({ ruleId: 'QNX011', severity: 'warning', line: scriptStartLine, title: 'Missing PATH or LD_LIBRARY_PATH', message: 'Declare both PATH and LD_LIBRARY_PATH in .script' });

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const infoCount = diagnostics.filter((d) => d.severity === 'info').length;
  const score = Math.max(0, 100 - errorCount * 18 - warningCount * 8 - infoCount * 3);
  return { detectedArch, score, errorCount, warningCount, infoCount, diagnostics };
}

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log('QNX-Lens CLI v1.0.0 (QNX OS 8.0 Host Tooling)');
  console.log('  node cli/qnx-lens.mjs lint <file.build> [--format text|json|sarif]');
  process.exit(0);
}

if (cmd === 'lint') {
  const filePath = args[1];
  if (!filePath || !fs.existsSync(filePath)) {
    console.error(`Error: buildfile not found: ${filePath || '(missing)'}`);
    process.exit(2);
  }
  const fmtIdx = args.indexOf('--format');
  const format = fmtIdx !== -1 ? args[fmtIdx + 1] : 'text';
  const source = fs.readFileSync(filePath, 'utf8');
  const res = lintBuildfileCli(source);

  if (format === 'json') {
    console.log(JSON.stringify(res, null, 2));
  } else if (format === 'sarif') {
    const sarif = {
      version: '2.1.0',
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      runs: [
        {
          tool: { driver: { name: 'QNX-Lens', version: '1.0.0' } },
          results: res.diagnostics.map((d) => ({
            ruleId: d.ruleId,
            level: d.severity === 'info' ? 'note' : d.severity,
            message: { text: `${d.title}: ${d.message}` },
            locations: [{ physicalLocation: { artifactLocation: { uri: path.basename(filePath) }, region: { startLine: d.line } } }],
          })),
        },
      ],
    };
    console.log(JSON.stringify(sarif, null, 2));
  } else {
    console.log(`QNX-Lens: ${filePath} (arch=${res.detectedArch}) | Score=${res.score}/100 | Errors=${res.errorCount} Warnings=${res.warningCount} Info=${res.infoCount}`);
    for (const d of res.diagnostics) {
      console.log(`  [${d.severity.toUpperCase()}] ${d.ruleId} (L${d.line}): ${d.title} — ${d.message}`);
    }
  }
  process.exit(res.errorCount > 0 ? 1 : 0);
}

console.error(`Unknown command: ${cmd}`);
process.exit(2);
