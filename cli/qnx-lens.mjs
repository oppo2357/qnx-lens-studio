#!/usr/bin/env node
/**
 * QNX-Lens Cross-Platform Host CLI (Windows / macOS / Linux)
 * Shares the exact TypeScript rule & log inspection engine compiled from src/core/*.ts.
 *
 * Usage:
 *   node cli/qnx-lens.mjs lint <buildfile> [--format text|json|sarif] [--fix]
 *   node cli/qnx-lens.mjs inspect-logs <slog2file> [pidinfile] [--format md|json]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  autoFixBuildfile,
  buildIncidentMarkdown,
  inspectQnxLogs,
  lintBuildfile,
  toSarif,
} from './core.bundle.mjs';

function readTextFileOrExit(filePath, label) {
  if (!filePath || !fs.existsSync(filePath)) {
    console.error(`Error: ${label} not found: ${filePath || '(missing)'}`);
    process.exit(2);
  }
  const st = fs.statSync(filePath);
  if (!st.isFile()) {
    console.error(`Error: ${label} is not a regular file: ${filePath}`);
    process.exit(2);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function getFlagValue(argv, flag, fallback) {
  const idx = argv.indexOf(flag);
  if (idx === -1) return fallback;
  const val = argv[idx + 1];
  if (!val || val.startsWith('-')) {
    console.error(`Error: missing value for ${flag}`);
    process.exit(2);
  }
  return val;
}

const args = process.argv.slice(2);
const cmd = args[0];

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log('QNX-Lens CLI v1.1.0 (QNX OS 8.0 Host Tooling)');
  console.log('  node cli/qnx-lens.mjs lint <file.build> [--format text|json|sarif] [--fix]');
  console.log('  node cli/qnx-lens.mjs inspect-logs <slog2.log> [pidin.log] [--format md|json]');
  process.exit(0);
}

if (cmd === 'lint') {
  const filePath = args[1];
  const format = getFlagValue(args, '--format', 'text');
  const doFix = args.includes('--fix');
  const rawSource = readTextFileOrExit(filePath, 'buildfile');

  let activeSource = rawSource;
  let fixChanges = [];
  if (doFix) {
    const fixedRes = autoFixBuildfile(rawSource);
    activeSource = fixedRes.fixed;
    fixChanges = fixedRes.changes;
    fs.writeFileSync(filePath, activeSource, 'utf8');
  }

  const res = lintBuildfile(activeSource);
  const relUri = path.relative(process.cwd(), path.resolve(filePath)).replace(/\\/g, '/');

  if (format === 'json') {
    console.log(JSON.stringify({ ...res, fixed: doFix, changes: fixChanges }, null, 2));
  } else if (format === 'sarif') {
    console.log(JSON.stringify(toSarif(relUri || path.basename(filePath), res), null, 2));
  } else {
    if (doFix && fixChanges.length > 0) {
      console.log(`QNX-Lens auto-fix applied ${fixChanges.length} changes to ${filePath}:`);
      for (const ch of fixChanges) console.log(`  * ${ch}`);
    }
    console.log(
      `QNX-Lens: ${filePath} (arch=${res.detectedArch}) | Score=${res.score}/100 | Errors=${res.errorCount} Warnings=${res.warningCount} Info=${res.infoCount}`
    );
    for (const d of res.diagnostics) {
      console.log(`  [${d.severity.toUpperCase()}] ${d.ruleId} (L${d.line}): ${d.title} — ${d.message}`);
      console.log(`      Fix: ${d.fixHint}`);
    }
  }
  process.exit(res.errorCount > 0 ? 1 : 0);
}

if (cmd === 'inspect-logs') {
  const positional = [];
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--format') {
      i++;
      continue;
    }
    if (!args[i].startsWith('-')) positional.push(args[i]);
  }
  const slogFile = positional[0];
  const pidinFile = positional[1];
  const format = getFlagValue(args, '--format', 'md');

  const slogRaw = readTextFileOrExit(slogFile, 'slog2 file');
  const pidinRaw = pidinFile ? readTextFileOrExit(pidinFile, 'pidin file') : '';
  const report = inspectQnxLogs(slogRaw, pidinRaw);

  if (format === 'json') {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(buildIncidentMarkdown(report));
  }
  const hasErrorFindings = report.findings.some((f) => f.severity === 'error');
  process.exit(hasErrorFindings ? 1 : 0);
}

console.error(`Unknown command: ${cmd}`);
process.exit(2);
