export type SchedPolicy = 'SCHED_FIFO' | 'SCHED_RR' | 'SCHED_SPORADIC';

export interface RTThreadConfig {
  id: string;
  name: string;
  policy: SchedPolicy;
  highPriority: number; // QNX POSIX 1..255
  lowPriority: number; // Used when SCHED_SPORADIC budget depletes
  wcetMs: number;
  periodMs: number;
  initBudgetMs: number; // sched_ss_init_budget
  replPeriodMs: number; // sched_ss_repl_period
  callsServerId?: string; // Optional QNX MsgSend -> Server priority inheritance
  color: string;
}

export interface TimelineSlot {
  tickMs: number;
  threadId: string | null;
  effectivePriority: number;
  mode: 'normal' | 'sporadic_low' | 'inherited' | 'idle';
}

export interface SimEvent {
  tickMs: number;
  kind: 'budget_drop' | 'replenish' | 'priority_inherit' | 'deadline_miss';
  threadId: string;
  detail: string;
}

export interface ScheduleResult {
  horizonMs: number;
  slots: TimelineSlot[];
  events: SimEvent[];
  utilizationPct: number;
  rmsBoundPct: number;
  deadlineMisses: number;
  budgetDrops: number;
  priorityBoosts: number;
  perThreadSummary: Array<{
    id: string;
    name: string;
    policy: SchedPolicy;
    runTicks: number;
    completions: number;
    misses: number;
    utilizationPct: number;
  }>;
}

export const DEFAULT_THREADS: RTThreadConfig[] = [
  {
    id: 'brake-ctrl',
    name: 'BrakeActuator_IST',
    policy: 'SCHED_FIFO',
    highPriority: 60,
    lowPriority: 60,
    wcetMs: 3,
    periodMs: 20,
    initBudgetMs: 3,
    replPeriodMs: 20,
    color: '#0284c7',
  },
  {
    id: 'lidar-fusion',
    name: 'LidarFusion_Task',
    policy: 'SCHED_FIFO',
    highPriority: 42,
    lowPriority: 42,
    wcetMs: 6,
    periodMs: 25,
    initBudgetMs: 6,
    replPeriodMs: 25,
    callsServerId: 'can-resmgr',
    color: '#0f766e',
  },
  {
    id: 'telemetry-burst',
    name: 'TelemetryUpload_SS',
    policy: 'SCHED_SPORADIC',
    highPriority: 50,
    lowPriority: 12,
    wcetMs: 12,
    periodMs: 40,
    initBudgetMs: 4,
    replPeriodMs: 40,
    color: '#b45309',
  },
  {
    id: 'can-resmgr',
    name: 'CAN_ResMgr_Server',
    policy: 'SCHED_RR',
    highPriority: 18,
    lowPriority: 18,
    wcetMs: 4,
    periodMs: 50,
    initBudgetMs: 4,
    replPeriodMs: 50,
    color: '#6d28d9',
  },
];

interface RuntimeState {
  cfg: RTThreadConfig;
  remainingWork: number;
  nextRelease: number;
  currentDeadline: number;
  budgetRemaining: number;
  nextReplenish: number;
  inLowPriority: boolean;
  runTicks: number;
  completions: number;
  misses: number;
  inheritedFrom: string | null;
  inheritedPriority: number;
}

export function simulateQnxSchedule(threads: RTThreadConfig[], horizonMs = 100): ScheduleResult {
  const states: RuntimeState[] = threads.map((cfg) => ({
    cfg,
    remainingWork: 0,
    nextRelease: 0,
    currentDeadline: cfg.periodMs,
    budgetRemaining: cfg.policy === 'SCHED_SPORADIC' ? Math.max(1, cfg.initBudgetMs) : cfg.wcetMs,
    nextReplenish: cfg.policy === 'SCHED_SPORADIC' ? Math.max(1, cfg.replPeriodMs) : horizonMs + 1,
    inLowPriority: false,
    runTicks: 0,
    completions: 0,
    misses: 0,
    inheritedFrom: null,
    inheritedPriority: 0,
  }));

  const stateById = new Map(states.map((s) => [s.cfg.id, s]));
  const slots: TimelineSlot[] = [];
  const events: SimEvent[] = [];

  for (let tick = 0; tick < horizonMs; tick++) {
    // 1. Check deadline misses & new periodic releases
    for (const st of states) {
      if (tick === st.nextRelease) {
        if (st.remainingWork > 0 && tick > 0) {
          st.misses++;
          events.push({
            tickMs: tick,
            kind: 'deadline_miss',
            threadId: st.cfg.id,
            detail: `${st.cfg.name} missed its ${st.cfg.periodMs}ms deadline (${st.remainingWork}ms remaining).`,
          });
        }
        st.remainingWork = Math.max(1, Math.round(st.cfg.wcetMs));
        st.currentDeadline = tick + Math.max(1, Math.round(st.cfg.periodMs));
        st.nextRelease = st.currentDeadline;
      }

      if (st.cfg.policy === 'SCHED_SPORADIC' && tick >= st.nextReplenish) {
        st.budgetRemaining = Math.max(1, Math.round(st.cfg.initBudgetMs));
        if (st.inLowPriority) {
          st.inLowPriority = false;
          events.push({
            tickMs: tick,
            kind: 'replenish',
            threadId: st.cfg.id,
            detail: `${st.cfg.name} replenished ${st.budgetRemaining}ms budget -> restored to prio ${st.cfg.highPriority}.`,
          });
        }
        st.nextReplenish = tick + Math.max(1, Math.round(st.cfg.replPeriodMs));
      }
    }

    // 2. Apply QNX Neutrino MsgSend -> Server Priority Inheritance
    // In QNX Neutrino IPC, a client calling MsgSend blocks in REPLY state while
    // the target server inherits the client's priority to finish its reply slice.
    const blockedClients = new Set<string>();
    for (const st of states) {
      st.inheritedFrom = null;
      st.inheritedPriority = 0;
    }
    for (const st of states) {
      if (st.remainingWork > 0 && st.cfg.callsServerId) {
        const srv = stateById.get(st.cfg.callsServerId);
        if (srv && srv.remainingWork > 0) {
          blockedClients.add(st.cfg.id);
          const clientPrio = st.inLowPriority ? st.cfg.lowPriority : st.cfg.highPriority;
          if (clientPrio > srv.cfg.highPriority && clientPrio > srv.inheritedPriority) {
            srv.inheritedPriority = clientPrio;
            srv.inheritedFrom = st.cfg.name;
          }
        }
      }
    }

    // 3. Pick highest effective-priority runnable thread
    let chosen: RuntimeState | null = null;
    let chosenPrio = -1;
    for (const st of states) {
      if (st.remainingWork <= 0 || blockedClients.has(st.cfg.id)) continue;
      const basePrio = st.cfg.policy === 'SCHED_SPORADIC' && st.inLowPriority ? st.cfg.lowPriority : st.cfg.highPriority;
      const effPrio = Math.max(basePrio, st.inheritedPriority);
      if (effPrio > chosenPrio) {
        chosen = st;
        chosenPrio = effPrio;
      }
    }

    if (!chosen) {
      slots.push({ tickMs: tick, threadId: null, effectivePriority: 0, mode: 'idle' });
      continue;
    }

    const mode: TimelineSlot['mode'] =
      chosen.inheritedPriority > chosen.cfg.highPriority
        ? 'inherited'
        : chosen.cfg.policy === 'SCHED_SPORADIC' && chosen.inLowPriority
        ? 'sporadic_low'
        : 'normal';

    if (mode === 'inherited' && (slots.length === 0 || slots[slots.length - 1].threadId !== chosen.cfg.id || slots[slots.length - 1].mode !== 'inherited')) {
      events.push({
        tickMs: tick,
        kind: 'priority_inherit',
        threadId: chosen.cfg.id,
        detail: `QNX MsgSend boosted ${chosen.cfg.name} from prio ${chosen.cfg.highPriority} -> ${chosenPrio} while serving ${chosen.inheritedFrom}.`,
      });
    }

    slots.push({
      tickMs: tick,
      threadId: chosen.cfg.id,
      effectivePriority: chosenPrio,
      mode,
    });

    chosen.runTicks++;
    chosen.remainingWork--;
    if (chosen.remainingWork === 0) {
      chosen.completions++;
    }

    if (chosen.cfg.policy === 'SCHED_SPORADIC' && !chosen.inLowPriority) {
      chosen.budgetRemaining--;
      if (chosen.budgetRemaining <= 0) {
        chosen.inLowPriority = true;
        events.push({
          tickMs: tick + 1,
          kind: 'budget_drop',
          threadId: chosen.cfg.id,
          detail: `${chosen.cfg.name} exhausted ${chosen.cfg.initBudgetMs}ms sporadic budget -> dropped prio ${chosen.cfg.highPriority} -> ${chosen.cfg.lowPriority}.`,
        });
      }
    }
  }

  const n = Math.max(1, threads.length);
  const utilizationPct = Number(
    (threads.reduce((acc, t) => acc + t.wcetMs / Math.max(1, t.periodMs), 0) * 100).toFixed(1)
  );
  const rmsBoundPct = Number((n * (Math.pow(2, 1 / n) - 1) * 100).toFixed(1));

  return {
    horizonMs,
    slots,
    events,
    utilizationPct,
    rmsBoundPct,
    deadlineMisses: states.reduce((acc, s) => acc + s.misses, 0),
    budgetDrops: events.filter((e) => e.kind === 'budget_drop').length,
    priorityBoosts: events.filter((e) => e.kind === 'priority_inherit').length,
    perThreadSummary: states.map((s) => ({
      id: s.cfg.id,
      name: s.cfg.name,
      policy: s.cfg.policy,
      runTicks: s.runTicks,
      completions: s.completions,
      misses: s.misses,
      utilizationPct: Number(((s.cfg.wcetMs / Math.max(1, s.cfg.periodMs)) * 100).toFixed(1)),
    })),
  };
}
