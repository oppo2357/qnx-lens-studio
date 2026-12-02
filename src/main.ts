import './style.css';
import {
  BUILDFILE_PRESETS,
  lintBuildfile,
  autoFixBuildfile,
  toSarif,
} from './core/buildfileLinter';
import {
  DEFAULT_THREADS,
  simulateQnxSchedule,
  type RTThreadConfig,
} from './core/schedulerSim';
import {
  SAMPLE_SLOG2_CAPTURE,
  SAMPLE_PIDIN_CAPTURE,
  inspectQnxLogs,
  buildIncidentMarkdown,
} from './core/logInspector';
import { CODELAB_STEPS, evaluateCodelabProgress } from './core/codelabData';

type TabId = 'linter' | 'scheduler' | 'logs' | 'codelab';

interface AppState {
  tab: TabId;
  selectedPresetId: string;
  buildfileSource: string;
  lastFixChanges: string[];
  sarifExported: boolean;
  threads: RTThreadConfig[];
  slogRaw: string;
  pidinRaw: string;
  severityFilter: number;
  statusMessage: string;
}

function initialTabFromUrl(): TabId {
  const params = new URLSearchParams(window.location.search);
  const t = params.get('tab');
  if (t === 'linter' || t === 'scheduler' || t === 'logs' || t === 'codelab') {
    return t;
  }
  return 'linter';
}

const state: AppState = {
  tab: initialTabFromUrl(),
  selectedPresetId: BUILDFILE_PRESETS[0].id,
  buildfileSource: BUILDFILE_PRESETS[0].source,
  lastFixChanges: [],
  sarifExported: false,
  threads: DEFAULT_THREADS.map((t) => ({ ...t })),
  slogRaw: SAMPLE_SLOG2_CAPTURE,
  pidinRaw: SAMPLE_PIDIN_CAPTURE,
  severityFilter: 7,
  statusMessage: '',
};

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const analysis = lintBuildfile(state.buildfileSource);
  const sim = simulateQnxSchedule(state.threads, 100);
  const logReport = inspectQnxLogs(state.slogRaw, state.pidinRaw);
  const progress = evaluateCodelabProgress(analysis, sim, logReport, state.sarifExported);
  const completedLabs = Object.values(progress).filter(Boolean).length;

  root.innerHTML = `
    <header class="topbar">
      <div class="brand">
        <div class="brand-mark">Q8</div>
        <div>
          <h1>QNX-Lens</h1>
          <p class="brand-sub">Host-Based Static Analyzer, POSIX SCHED_SPORADIC Simulator &amp; Interactive QNX OS 8.0 Codelab</p>
        </div>
      </div>
      <div class="topbar-meta">
        <span class="pill">Target: QNX SDP 8.0 (aarch64le / x86_64)</span>
        <span class="pill ok">Codelab: ${completedLabs}/5 Verified</span>
        <span class="pill">Offline Host Workbench</span>
      </div>
    </header>

    <main class="shell">
      <nav class="nav-tabs" aria-label="Workbench Modules">
        <button class="tab-btn ${state.tab === 'linter' ? 'active' : ''}" data-tab="linter">
          1. mkifs Buildfile Linter
          <span class="badge ${analysis.errorCount > 0 ? 'badge-err' : 'badge-pass'}">${analysis.score}/100</span>
        </button>
        <button class="tab-btn ${state.tab === 'scheduler' ? 'active' : ''}" data-tab="scheduler">
          2. SCHED_SPORADIC &amp; IPC Sim
          <span class="badge ${sim.deadlineMisses > 0 ? 'badge-err' : 'badge-pass'}">${sim.deadlineMisses} misses</span>
        </button>
        <button class="tab-btn ${state.tab === 'logs' ? 'active' : ''}" data-tab="logs">
          3. slog2info &amp; pidin Inspector
          <span class="badge ${logReport.findings.some((f) => f.severity === 'error') ? 'badge-warn' : 'badge-pass'}">${logReport.findings.length} findings</span>
        </button>
        <button class="tab-btn ${state.tab === 'codelab' ? 'active' : ''}" data-tab="codelab">
          4. QNX 8.0 Interactive Codelab
          <span class="badge ${completedLabs === 5 ? 'badge-pass' : 'badge-info'}">${completedLabs}/5 Labs</span>
        </button>
      </nav>

      ${state.statusMessage ? `<div class="status-banner pass" role="status">${esc(state.statusMessage)}</div>` : ''}

      ${state.tab === 'linter' ? renderLinterTab(analysis) : ''}
      ${state.tab === 'scheduler' ? renderSchedulerTab(sim) : ''}
      ${state.tab === 'logs' ? renderLogsTab(logReport) : ''}
      ${state.tab === 'codelab' ? renderCodelabTab(progress) : ''}

      <footer class="footer-note">
        <span>QNX-Lens v1.0.0 (MIT) — Runs identically via CLI (<code>node cli/qnx-lens.mjs</code>) and browser on Windows, macOS, and Linux.</span>
        <span>Companion QNX 8.0 target files: <code>target/qnx8_telemetry_probe.c</code>, <code>target/Makefile</code>, <code>target/rpi5-robotics.build</code></span>
      </footer>
    </main>
  `;

  bindEvents(analysis, logReport);
}

function renderLinterTab(analysis: ReturnType<typeof lintBuildfile>): string {
  const presetOptions = BUILDFILE_PRESETS.map(
    (p) => `<option value="${p.id}" ${p.id === state.selectedPresetId ? 'selected' : ''}>${esc(p.label)}</option>`
  ).join('');

  const diagHtml =
    analysis.diagnostics.length === 0
      ? `<div class="status-banner pass"><strong>QNX 8.0 Readiness 100/100</strong> — 0 errors, 0 warnings. Buildfile is clean for <code>mkifs</code> targeting <code>${esc(analysis.detectedArch)}</code>.</div>`
      : analysis.diagnostics
          .map(
            (d) => `
          <article class="diag-item ${d.severity}">
            <div class="diag-top">
              <span class="badge ${d.severity === 'error' ? 'badge-err' : d.severity === 'warning' ? 'badge-warn' : 'badge-info'}">${d.ruleId}</span>
              <span class="mono" style="font-size:11.5px;color:#475569;">Line ${d.line}</span>
              <span class="diag-title">${esc(d.title)}</span>
            </div>
            <p class="diag-msg">${esc(d.message)}</p>
            <p class="diag-fix">Fix: ${esc(d.fixHint)} [${esc(d.qnx8Ref)}]</p>
          </article>`
          )
          .join('');

  return `
    <section class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">QNX 8.0 Readiness</div>
        <div class="kpi-value ${analysis.score === 100 ? 'pass' : analysis.errorCount > 0 ? 'err' : 'warn'}">${analysis.score}/100</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Blocking Errors</div>
        <div class="kpi-value ${analysis.errorCount === 0 ? 'pass' : 'err'}">${analysis.errorCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Warnings / Info</div>
        <div class="kpi-value">${analysis.warningCount} / ${analysis.infoCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Target Arch / Kernel</div>
        <div class="kpi-value" style="font-size:15px;margin-top:8px;">${esc(analysis.detectedArch)} · ${analysis.hasInstrumentedKernel ? 'instr' : 'std'}</div>
      </div>
    </section>

    <div class="grid-2">
      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">QNX 8.0 mkifs Buildfile Editor</h2>
          <span class="mono" style="font-size:11.5px;color:#475569;">${analysis.filesListed.length} image entries</span>
        </div>
        <div class="toolbar">
          <select id="preset-select" class="select-input" aria-label="Buildfile Preset">
            ${presetOptions}
          </select>
          <button id="btn-autofix" class="btn btn-primary">Apply QNX 8.0 Auto-Fix</button>
          <button id="btn-export-sarif" class="btn">Export SARIF 2.1.0</button>
          <button id="btn-download-build" class="btn">Download .build</button>
        </div>
        <textarea id="buildfile-editor" class="code-editor" spellcheck="false" aria-label="mkifs Buildfile Source">${esc(state.buildfileSource)}</textarea>
        ${
          state.lastFixChanges.length > 0
            ? `<div class="status-banner" style="margin-top:10px;margin-bottom:0;"><strong>Auto-Fix Patch Applied (${state.lastFixChanges.length} rules):</strong><ul style="margin:6px 0 0 18px;padding:0;">${state.lastFixChanges.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>`
            : ''
        }
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Static Diagnostics (Rules QNX001–QNX012)</h2>
          <span class="badge ${analysis.errorCount === 0 ? 'badge-pass' : 'badge-err'}">${analysis.diagnostics.length} checks</span>
        </div>
        <div class="diag-list">
          ${diagHtml}
        </div>
      </section>
    </div>
  `;
}

function renderSchedulerTab(sim: ReturnType<typeof simulateQnxSchedule>): string {
  const rows = state.threads
    .map((t, idx) => {
      const summary = sim.perThreadSummary[idx];
      return `
        <tr>
          <td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${t.color};margin-right:6px;"></span><strong class="mono">${esc(t.name)}</strong></td>
          <td class="mono">${t.policy}</td>
          <td><input class="num-input" type="number" min="1" max="255" data-tidx="${idx}" data-field="highPriority" value="${t.highPriority}" aria-label="${esc(t.name)} High Priority" /></td>
          <td><input class="num-input" type="number" min="1" max="60" data-tidx="${idx}" data-field="wcetMs" value="${t.wcetMs}" aria-label="${esc(t.name)} WCET ms" /></td>
          <td><input class="num-input" type="number" min="5" max="100" data-tidx="${idx}" data-field="periodMs" value="${t.periodMs}" aria-label="${esc(t.name)} Period ms" /></td>
          <td>${
            t.policy === 'SCHED_SPORADIC'
              ? `<input class="num-input" type="number" min="1" max="40" data-tidx="${idx}" data-field="initBudgetMs" value="${t.initBudgetMs}" aria-label="${esc(t.name)} Sporadic Budget ms" />`
              : '<span class="mono" style="color:#64748b;">n/a</span>'
          }</td>
          <td class="mono">${summary.runTicks} ms (${summary.completions} ok / ${summary.misses} miss)</td>
        </tr>`;
    })
    .join('');

  const timelineRows = state.threads
    .map((t) => {
      const cells = sim.slots
        .map((s) => {
          if (s.threadId !== t.id) return `<div class="slot-cell"></div>`;
          const cls = s.mode === 'sporadic_low' ? 'slot-cell low' : s.mode === 'inherited' ? 'slot-cell inherited' : 'slot-cell';
          return `<div class="${cls}" style="background:${t.color};" title="t=${s.tickMs}ms prio=${s.effectivePriority} (${s.mode})"></div>`;
        })
        .join('');
      return `
        <div class="timeline-row">
          <div class="timeline-label">${esc(t.name)}</div>
          <div class="timeline-track">${cells}</div>
        </div>`;
    })
    .join('');

  const eventItems = sim.events
    .slice(0, 14)
    .map(
      (e) => `
      <div class="diag-item ${e.kind === 'deadline_miss' ? 'error' : e.kind === 'budget_drop' ? 'warning' : ''}">
        <div class="diag-top">
          <span class="mono" style="font-size:11.5px;font-weight:700;">t=${e.tickMs}ms</span>
          <span class="badge ${e.kind === 'deadline_miss' ? 'badge-err' : e.kind === 'budget_drop' ? 'badge-warn' : 'badge-info'}">${e.kind}</span>
        </div>
        <p class="diag-msg" style="margin-bottom:0;">${esc(e.detail)}</p>
      </div>`
    )
    .join('');

  return `
    <section class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">CPU Utilization vs RMS</div>
        <div class="kpi-value ${sim.utilizationPct <= 100 ? 'pass' : 'err'}">${sim.utilizationPct}% <span style="font-size:12px;color:#475569;">(RMS ${sim.rmsBoundPct}%)</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Deadline Misses</div>
        <div class="kpi-value ${sim.deadlineMisses === 0 ? 'pass' : 'err'}">${sim.deadlineMisses}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">SCHED_SPORADIC Drops</div>
        <div class="kpi-value warn">${sim.budgetDrops}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">MsgSend Prio Boosts</div>
        <div class="kpi-value pass">${sim.priorityBoosts}</div>
      </div>
    </section>

    <section class="panel" style="margin-bottom:16px;">
      <div class="panel-head">
        <h2 class="panel-title">QNX OS 8.0 Real-Time Thread Parameters (Replaces Legacy APS)</h2>
        <button id="btn-reset-threads" class="btn">Reset Reference Workload</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Thread</th>
              <th>Policy</th>
              <th>High Prio</th>
              <th>WCET (ms)</th>
              <th>Period (ms)</th>
              <th>init_budget (ms)</th>
              <th>100ms Horizon Result</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>

    <div class="grid-2">
      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">100ms Deterministic Execution Timeline (1ms/cell)</h2>
          <span class="mono" style="font-size:11px;color:#475569;">Striped = Sporadic Low Prio · Gold Edge = MsgSend Inherited</span>
        </div>
        <div class="timeline-box">${timelineRows}</div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Scheduler &amp; Priority Inheritance Trace</h2>
          <span class="badge badge-info">${sim.events.length} events</span>
        </div>
        <div class="diag-list">${eventItems}</div>
      </section>
    </div>
  `;
}

function renderLogsTab(report: ReturnType<typeof inspectQnxLogs>): string {
  const filtered = report.slogEntries.filter((e) => e.severityCode <= state.severityFilter);
  const findingCards = report.findings
    .map(
      (f) => `
      <div class="diag-item ${f.severity}">
        <div class="diag-top">
          <span class="badge ${f.severity === 'error' ? 'badge-err' : f.severity === 'warning' ? 'badge-warn' : 'badge-info'}">${f.severity.toUpperCase()}</span>
          <span class="diag-title">${esc(f.title)}</span>
        </div>
        <p class="diag-msg" style="margin-bottom:0;">${esc(f.detail)}</p>
      </div>`
    )
    .join('');

  const slogRows = filtered
    .map(
      (e) => `
      <tr>
        <td class="mono">${esc(e.timestamp)}</td>
        <td class="mono">${esc(e.bufferSet)}</td>
        <td><span class="badge ${e.severityCode <= 2 ? 'badge-err' : e.severityCode === 3 ? 'badge-warn' : 'badge-info'}">${e.severityLabel}</span></td>
        <td>${esc(e.message)}</td>
      </tr>`
    )
    .join('');

  const pidinRows = report.pidinThreads
    .map(
      (t) => `
      <tr>
        <td class="mono">${t.pid}/${t.tid}</td>
        <td class="mono">${esc(t.name)}</td>
        <td class="mono">${t.priority} (${t.policy})</td>
        <td><span class="badge ${t.state === 'MUTEX' || t.state === 'REPLY' ? 'badge-err' : 'badge-pass'}">${t.state}</span></td>
        <td class="mono">${esc(t.blockedOn ?? '—')}</td>
      </tr>`
    )
    .join('');

  return `
    <section class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">slog2info Lines</div>
        <div class="kpi-value">${report.slogEntries.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Critical / Error Logs</div>
        <div class="kpi-value ${report.criticalCount + report.errorCount > 0 ? 'err' : 'pass'}">${report.criticalCount} / ${report.errorCount}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">REPLY / MUTEX Stalls</div>
        <div class="kpi-value ${report.blockedReplyThreads.length > 0 ? 'warn' : 'pass'}">${report.blockedReplyThreads.length}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Root-Cause Findings</div>
        <div class="kpi-value">${report.findings.length}</div>
      </div>
    </section>

    <section class="panel" style="margin-bottom:16px;">
      <div class="panel-head">
        <h2 class="panel-title">Automated Root-Cause Correlation</h2>
        <div class="toolbar" style="margin-bottom:0;">
          <select id="severity-filter" class="select-input" aria-label="Max Severity Filter">
            <option value="7" ${state.severityFilter === 7 ? 'selected' : ''}>All Severities (0–7)</option>
            <option value="3" ${state.severityFilter === 3 ? 'selected' : ''}>Warnings &amp; Above (0–3)</option>
            <option value="2" ${state.severityFilter === 2 ? 'selected' : ''}>Errors &amp; Critical Only (0–2)</option>
          </select>
          <button id="btn-export-incident" class="btn btn-primary">Export Markdown Brief</button>
        </div>
      </div>
      <div class="diag-list" style="max-height:220px;">${findingCards}</div>
    </section>

    <div class="grid-2">
      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Parsed slog2info Events</h2>
          <span class="mono" style="font-size:11.5px;color:#475569;">Showing ${filtered.length}/${report.slogEntries.length}</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Timestamp</th><th>Buffer Set</th><th>Severity</th><th>Message</th></tr></thead>
            <tbody>${slogRows}</tbody>
          </table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2 class="panel-title">Parsed pidin Thread Snapshot</h2>
          <span class="mono" style="font-size:11.5px;color:#475569;">${report.pidinThreads.length} threads</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>PID/TID</th><th>Process</th><th>Prio</th><th>State</th><th>Blocked On</th></tr></thead>
            <tbody>${pidinRows}</tbody>
          </table>
        </div>
      </section>
    </div>
  `;
}

function renderCodelabTab(progress: Record<string, boolean>): string {
  const completedCount = Object.values(progress).filter(Boolean).length;
  const cards = CODELAB_STEPS.map((step) => {
    const done = Boolean(progress[step.id]);
    return `
      <article class="codelab-card ${done ? 'done' : ''}">
        <div class="panel-head">
          <div>
            <span class="badge ${done ? 'badge-pass' : 'badge-info'}">Lab ${step.number} · ${done ? 'VERIFIED' : 'IN PROGRESS'}</span>
            <span class="mono" style="font-size:11.5px;color:#64748b;margin-left:8px;">~${step.durationMin} min</span>
            <h3 style="margin:6px 0 2px;font-size:16px;">${esc(step.title)}</h3>
          </div>
          <button class="btn btn-primary" data-jump-tab="${step.targetTab}">Open Lab Workbench →</button>
        </div>
        <p style="margin:6px 0;font-size:13px;"><strong>Objective:</strong> ${esc(step.objective)}</p>
        <p style="margin:6px 0;font-size:12.5px;color:#334155;"><strong>Why this matters in QNX OS 8.0:</strong> ${esc(step.whyQnx8)}</p>
        <ol style="margin:8px 0 8px 20px;padding:0;font-size:12.5px;">
          ${step.instructions.map((ins) => `<li style="margin-bottom:4px;">${esc(ins)}</li>`).join('')}
        </ol>
        <div class="codelab-cmd">$ ${esc(step.cliCommand)}</div>
        <div style="font-size:12px;font-weight:600;color:${done ? '#047857' : '#475569'};">
          Live Checkpoint: ${done ? 'PASS — ' : 'Pending — '}${esc(step.checkLabel)}
        </div>
      </article>`;
  }).join('');

  return `
    <section class="panel" style="margin-bottom:16px;">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">QNX OS 8.0 Host Tooling &amp; Migration Codelab (5 Guided Labs)</h2>
          <p style="margin:4px 0 0;font-size:13px;color:#475569;">Interactive, self-verifying tutorial covering QNX 7.1 → 8.0 IFS migration, POSIX SCHED_SPORADIC CPU bounding, slog2info/pidin fault correlation, and SARIF CI gating.</p>
        </div>
        <span class="badge ${completedCount === 5 ? 'badge-pass' : 'badge-info'}" style="font-size:13px;padding:6px 12px;">${completedCount} / 5 Labs Verified</span>
      </div>
    </section>
    ${cards}
  `;
}

function bindEvents(
  analysis: ReturnType<typeof lintBuildfile>,
  logReport: ReturnType<typeof inspectQnxLogs>
): void {
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.tab as TabId;
      state.tab = next;
      state.statusMessage = '';
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      window.history.replaceState({}, '', url.toString());
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-jump-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.jumpTab as TabId;
      state.statusMessage = '';
      render();
    });
  });

  const presetSel = document.getElementById('preset-select') as HTMLSelectElement | null;
  presetSel?.addEventListener('change', () => {
    const found = BUILDFILE_PRESETS.find((p) => p.id === presetSel.value);
    if (found) {
      state.selectedPresetId = found.id;
      state.buildfileSource = found.source;
      state.lastFixChanges = [];
      state.statusMessage = `Loaded preset: ${found.label}`;
      render();
    }
  });

  const editor = document.getElementById('buildfile-editor') as HTMLTextAreaElement | null;
  editor?.addEventListener('input', () => {
    state.buildfileSource = editor.value;
    state.lastFixChanges = [];
    render();
    const fresh = document.getElementById('buildfile-editor') as HTMLTextAreaElement | null;
    if (fresh) {
      fresh.focus();
      fresh.selectionStart = fresh.selectionEnd = fresh.value.length;
    }
  });

  document.getElementById('btn-autofix')?.addEventListener('click', () => {
    const { fixed, changes } = autoFixBuildfile(state.buildfileSource);
    state.buildfileSource = fixed;
    state.lastFixChanges = changes;
    state.statusMessage =
      changes.length > 0
        ? `Applied ${changes.length} QNX 8.0 auto-fixes. Buildfile re-verified.`
        : 'Buildfile already conforms to all QNX 8.0 auto-fix rules.';
    render();
  });

  document.getElementById('btn-export-sarif')?.addEventListener('click', () => {
    const sarif = toSarif(`${state.selectedPresetId}.build`, analysis);
    state.sarifExported = true;
    state.statusMessage = 'Generated SARIF 2.1.0 report (Lab 5 checkpoint verified).';
    downloadFile(`${state.selectedPresetId}.qnx-lens.sarif`, JSON.stringify(sarif, null, 2), 'application/json');
    render();
  });

  document.getElementById('btn-download-build')?.addEventListener('click', () => {
    downloadFile(`${state.selectedPresetId}.qnx8.build`, state.buildfileSource, 'text/plain');
    state.statusMessage = `Downloaded ${state.selectedPresetId}.qnx8.build.`;
    render();
  });

  document.querySelectorAll<HTMLInputElement>('[data-tidx]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const idx = Number(inp.dataset.tidx);
      const field = inp.dataset.field as keyof RTThreadConfig;
      const val = Math.max(1, Number(inp.value) || 1);
      (state.threads[idx] as unknown as Record<string, unknown>)[field] = val;
      render();
    });
  });

  document.getElementById('btn-reset-threads')?.addEventListener('click', () => {
    state.threads = DEFAULT_THREADS.map((t) => ({ ...t }));
    state.statusMessage = 'Restored reference QNX 8.0 SCHED_SPORADIC + MsgSend workload.';
    render();
  });

  const sevSel = document.getElementById('severity-filter') as HTMLSelectElement | null;
  sevSel?.addEventListener('change', () => {
    state.severityFilter = Number(sevSel.value);
    render();
  });

  document.getElementById('btn-export-incident')?.addEventListener('click', () => {
    const md = buildIncidentMarkdown(logReport);
    downloadFile('qnx8-incident-brief.md', md, 'text/markdown');
    state.statusMessage = 'Exported Markdown incident brief (qnx8-incident-brief.md).';
    render();
  });
}

render();
