export interface SlogEntry {
  line: number;
  timestamp: string;
  bufferSet: string;
  buffer: string;
  severityCode: number;
  severityLabel: string;
  message: string;
}

export interface PidinThread {
  pid: number;
  tid: number;
  name: string;
  priority: number;
  policy: string;
  state: string;
  blockedOn?: string;
}

export interface LogInspectionReport {
  slogEntries: SlogEntry[];
  pidinThreads: PidinThread[];
  criticalCount: number;
  errorCount: number;
  warningCount: number;
  blockedReplyThreads: PidinThread[];
  findings: Array<{ severity: 'error' | 'warning' | 'info'; title: string; detail: string }>;
  buffers: string[];
}

const SLOG_LABELS: Record<number, string> = {
  0: 'SHUTDOWN',
  1: 'CRITICAL',
  2: 'ERROR',
  3: 'WARNING',
  4: 'NOTICE',
  5: 'INFO',
  6: 'DEBUG1',
  7: 'DEBUG2',
};

export const SAMPLE_SLOG2_CAPTURE = `Dec 02 16:00:00.112  procnto_smp_instr.1  boot  5  QNX OS 8.0.0 aarch64le SMP 4 cores online
Dec 02 16:00:00.284  slogger2.4098  default  5  slogger2 initialized buffer_size=64k
Dec 02 16:00:00.419  io_sock.12289  default  5  genet0: link up 1000baseT full-duplex
Dec 02 16:00:01.005  can_resmgr.16385  bus  3  CAN RX ring reached 85% watermark (frames=408/480)
Dec 02 16:00:01.142  io_sock.12289  default  2  genet0: mbuf pool exhausted, dropped 14 packets on rxq0
Dec 02 16:00:01.210  lidar_fusion.20482  sensor  2  MsgSend timeout (12ms) waiting on /dev/can0 reply from pid 16385
Dec 02 16:00:01.248  brake_ist.18433  safety  1  Control loop jitter spike 4.8ms exceeded 2.0ms budget
Dec 02 16:00:01.490  telemetry_ss.24577  uplink  4  SCHED_SPORADIC budget depleted, demoted to low priority 12`;

export const SAMPLE_PIDIN_CAPTURE = `     pid tid name               prio STATE       Blocked
       1   1 procnto-smp-instr    0f READY
    4098   1 sbin/slogger2       21r RECEIVE     1
   12289   3 sbin/io-sock        21r RECEIVE     4
   16385   1 bin/can_resmgr      18r MUTEX       (0x8042c10)
   18433   1 bin/brake_ist       60f READY
   20482   2 bin/lidar_fusion    42f REPLY       16385
   24577   1 bin/telemetry_ss    12s READY`;

export function parseSlog2(raw: string): SlogEntry[] {
  const entries: SlogEntry[] = [];
  const lines = raw.split(/\r?\n/);
  const re = /^([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\S+)\s+(\S+)\s+([0-7])\s+(.*)$/;
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const m = trimmed.match(re);
    if (m) {
      const code = Number(m[4]);
      entries.push({
        line: idx + 1,
        timestamp: m[1],
        bufferSet: m[2],
        buffer: m[3],
        severityCode: code,
        severityLabel: SLOG_LABELS[code] ?? 'INFO',
        message: m[5].trim(),
      });
    }
  });
  return entries;
}

export function parsePidin(raw: string): PidinThread[] {
  const out: PidinThread[] = [];
  const lines = raw.split(/\r?\n/);
  const re = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)([frso]?)\s+([A-Z]+)(?:\s+(.*))?$/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const policyMap: Record<string, string> = {
      f: 'FIFO',
      r: 'RR',
      s: 'SPORADIC',
      o: 'OTHER',
      '': 'RR',
    };
    out.push({
      pid: Number(m[1]),
      tid: Number(m[2]),
      name: m[3],
      priority: Number(m[4]),
      policy: policyMap[m[5]] ?? 'RR',
      state: m[6],
      blockedOn: m[7]?.trim() || undefined,
    });
  }
  return out;
}

export function inspectQnxLogs(slogRaw: string, pidinRaw: string): LogInspectionReport {
  const slogEntries = parseSlog2(slogRaw);
  const pidinThreads = parsePidin(pidinRaw);

  const criticalCount = slogEntries.filter((e) => e.severityCode <= 1).length;
  const errorCount = slogEntries.filter((e) => e.severityCode === 2).length;
  const warningCount = slogEntries.filter((e) => e.severityCode === 3).length;
  const blockedReplyThreads = pidinThreads.filter((t) => t.state === 'REPLY' || t.state === 'MUTEX');

  const findings: LogInspectionReport['findings'] = [];
  const pidMap = new Map(pidinThreads.map((t) => [String(t.pid), t]));

  for (const t of pidinThreads) {
    if (t.state === 'REPLY' && t.blockedOn) {
      const server = pidMap.get(t.blockedOn);
      if (server && server.state === 'MUTEX') {
        findings.push({
          severity: 'error',
          title: `Chained IPC + MUTEX Stall (${t.name} -> ${server.name})`,
          detail: `High-priority thread ${t.name} (prio ${t.priority}) is REPLY-blocked on PID ${server.pid} (${server.name}, prio ${server.priority}), which is itself stuck in MUTEX ${server.blockedOn ?? ''}.`,
        });
      }
    }
  }

  for (const e of slogEntries) {
    if (/mbuf|dropped/i.test(e.message)) {
      findings.push({
        severity: 'error',
        title: `io-sock Packet Drop Detected (${e.bufferSet})`,
        detail: `${e.timestamp}: ${e.message}. Increase io-sock mbuf/rx ring budget or isolate uplink bursts.`,
      });
    }
    if (/jitter|deadline|timeout/i.test(e.message) && e.severityCode <= 2) {
      findings.push({
        severity: 'error',
        title: `Real-Time Latency Violation (${e.bufferSet})`,
        detail: `${e.timestamp}: ${e.message}.`,
      });
    }
  }

  if (findings.length === 0 && (slogEntries.length > 0 || pidinThreads.length > 0)) {
    findings.push({
      severity: 'info',
      title: 'No critical stalls or dropped packets detected',
      detail: `Parsed ${slogEntries.length} slog2info entries and ${pidinThreads.length} pidin threads cleanly.`,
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
    buffers,
  };
}

export function buildIncidentMarkdown(report: LogInspectionReport): string {
  const lines = [
    '# QNX OS 8.0 Host Diagnostic Brief',
    '',
    `- slog2info lines parsed: ${report.slogEntries.length} (Critical: ${report.criticalCount}, Error: ${report.errorCount}, Warning: ${report.warningCount})`,
    `- pidin threads parsed: ${report.pidinThreads.length} (REPLY/MUTEX blocked: ${report.blockedReplyThreads.length})`,
    '',
    '## Automated Root-Cause Findings',
    ...report.findings.map((f) => `- **[${f.severity.toUpperCase()}] ${f.title}**: ${f.detail}`),
    '',
    '## High-Severity slog2info Events',
    ...report.slogEntries
      .filter((e) => e.severityCode <= 3)
      .map((e) => `- \`${e.timestamp}\` \`${e.bufferSet}\` (${e.severityLabel}): ${e.message}`),
  ];
  return lines.join('\n') + '\n';
}
