export interface SlogEntry {
  line: number;
  timestamp: string;
  bufferSet: string;
  buffer: string;
  severityCode: number;
  eventCode?: number;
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

const LABEL_TO_SEVERITY: Record<string, number> = {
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
  DEBUG2: 7,
};

export const SAMPLE_SLOG2_CAPTURE = `Dec 02 16:00:00.112  procnto_smp_instr.1  boot  5  QNX OS 8.0.0 aarch64le SMP 4 cores online
Dec 02 16:00:00.284  slogger2.4098  default  5  slogger2 initialized buffer_size=64k
Dec 02 16:00:00.419  io_sock.12289  default  5  cgem0: link up 1000baseT full-duplex (devs-cgem.so)
Dec 02 16:00:01.005  can_resmgr.16385  bus  3  CAN RX ring reached 85% watermark (frames=408/480)
Dec 02 16:00:01.142  io_sock.12289  default  2  cgem0: mbuf allocation failed, dropped 14 frames on rxq0
Dec 02 16:00:01.210  lidar_fusion.20482  sensor  2  MsgSend timeout (12ms) waiting on /dev/can0 reply from pid 16385
Dec 02 16:00:01.248  brake_ist.18433  safety  1  Control loop jitter spike 4.8ms exceeded 2.0ms budget
Dec 02 16:00:01.490  qnx_lens_probe.24577  uplink  1003  NOTICE tick=3 burn_ms=6 prio_before=50 prio_after=12`;

// Realistic QNX Neutrino pidin capture: can_resmgr inherited priority 42r from REPLY-blocked lidar_fusion (42f)
export const SAMPLE_PIDIN_CAPTURE = `     pid tid name               prio STATE       Blocked
       1   1 procnto-smp-instr    0f READY
    4098   1 sbin/slogger2       21r RECEIVE     1
   12289   3 sbin/io-sock        21r RECEIVE     4
   16385   1 bin/can_resmgr      42r MUTEX       (0x8042c10)
   18433   1 bin/brake_ist       60f READY
   20482   2 bin/lidar_fusion    42f REPLY       16385
   24577   1 bin/qnx8_probe      12s READY`;

function inferSeverityFromMessage(msg: string): number {
  if (/\b(critical|panic|fatal|jitter spike|exceeded)\b/i.test(msg)) return 1;
  if (/\b(error|failed|timeout|mbuf|exhausted)\b/i.test(msg)) return 2;
  if (/\b(warn|watermark|retry|degraded)\b/i.test(msg)) return 3;
  if (/\b(notice|prio_after=|demoted)\b/i.test(msg)) return 4;
  return 5;
}

/**
 * Supports both concise severity-code format (0..7) and real `slog2info` output
 * with 16-bit numeric event codes (e.g., `1003`, `8900`) and optional severity tags.
 */
export function parseSlog2(raw: string): SlogEntry[] {
  const entries: SlogEntry[] = [];
  const lines = raw.split(/\r?\n/);
  const re =
    /^([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\S+)\s+(\S+)\s+(\d+)(?:\s+(SHUTDOWN|CRITICAL|CRIT|ERROR|ERR|WARNING|WARN|NOTICE|INFO|DEBUG1|DEBUG2|DEBUG))?\s+(.*)$/;
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const m = trimmed.match(re);
    if (m) {
      const rawNum = Number(m[4]);
      const explicitLabel = m[5]?.toUpperCase();
      const message = m[6].trim();
      let severityCode: number;
      let eventCode: number | undefined;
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
        ...(eventCode !== undefined ? { eventCode } : {}),
        severityLabel: SLOG_LABELS[severityCode] ?? 'INFO',
        message,
      });
    }
  });
  return entries;
}

export function parsePidin(raw: string): PidinThread[] {
  const out: PidinThread[] = [];
  const lines = raw.split(/\r?\n/);
  const re = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)([frso]?)\s+([A-Z_]+)(?:\s+(.*))?$/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    const policyMap: Record<string, string> = {
      f: 'FIFO',
      r: 'RR',
      s: 'SPORADIC',
      o: 'OTHER',
      '': '?',
    };
    out.push({
      pid: Number(m[1]),
      tid: Number(m[2]),
      name: m[3],
      priority: Number(m[4]),
      policy: policyMap[m[5]] ?? '?',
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
  const blockedReplyThreads = pidinThreads.filter(
    (t) => t.state === 'REPLY' || t.state === 'NET_REPLY' || t.state === 'MUTEX'
  );

  const findings: LogInspectionReport['findings'] = [];
  // Group all threads by PID to support multi-threaded resource managers accurately
  const pidThreadsMap = new Map<string, PidinThread[]>();
  for (const t of pidinThreads) {
    const key = String(t.pid);
    const list = pidThreadsMap.get(key) ?? [];
    list.push(t);
    pidThreadsMap.set(key, list);
  }

  for (const t of pidinThreads) {
    if ((t.state === 'REPLY' || t.state === 'NET_REPLY') && t.blockedOn) {
      const targetPid = t.blockedOn.split(/\s+/)[0];
      const serverThreads = pidThreadsMap.get(targetPid) ?? [];
      const mutexStuck = serverThreads.find((s) => s.state === 'MUTEX');
      if (mutexStuck) {
        findings.push({
          severity: 'error',
          title: `Chained IPC + MUTEX Stall (${t.name} -> ${mutexStuck.name})`,
          detail: `High-priority thread ${t.name} (prio ${t.priority}) is ${t.state}-blocked on PID ${mutexStuck.pid} (${mutexStuck.name}, prio ${mutexStuck.priority}), which is stalled on MUTEX ${mutexStuck.blockedOn ?? ''}.`,
        });
      }
      // QNX016: Detect missing priority inheritance (e.g., _NTO_CHF_FIXED_PRIORITY channel)
      const highestServerPrio = serverThreads.reduce((max, s) => Math.max(max, s.priority), -1);
      if (serverThreads.length > 0 && highestServerPrio < t.priority) {
        findings.push({
          severity: 'warning',
          title: `QNX016: Priority Inheritance Missing (${t.name} -> PID ${targetPid})`,
          detail: `Client ${t.name} (prio ${t.priority}) is ${t.state}-blocked on PID ${targetPid}, whose max thread priority is only ${highestServerPrio}. Check for _NTO_CHF_FIXED_PRIORITY on the server channel.`,
        });
      }
    }
  }

  for (const e of slogEntries) {
    if (/io_sock|io-sock|cgem|em\d|vtnet/i.test(`${e.bufferSet} ${e.message}`) && /mbuf|dropped/i.test(e.message)) {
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
    const ssMatch = e.message.match(/prio_before=(\d+)\s+prio_after=(\d+)/);
    if (ssMatch && Number(ssMatch[2]) < Number(ssMatch[1])) {
      findings.push({
        severity: 'info',
        title: `SCHED_SPORADIC Demotion Verified (${e.bufferSet})`,
        detail: `${e.timestamp}: Verified live priority drop ${ssMatch[1]} -> ${ssMatch[2]} after budget exhaustion (${e.message}).`,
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
