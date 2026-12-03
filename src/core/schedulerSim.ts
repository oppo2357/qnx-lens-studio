export type SchedPolicy = 'SCHED_FIFO' | 'SCHED_RR' | 'SCHED_SPORADIC';

export interface RTThreadConfig {
  id: string;
  name: string;
  policy: SchedPolicy;
  highPriority: number; // QNX POSIX 1..255 (0 reserved for procnto idle)
  lowPriority: number; // Used when SCHED_SPORADIC budget depletes
  wcetMs: number;
  periodMs: number;
  initBudgetMs: number; // sched_ss_init_budget
  replPeriodMs: number; // sched_ss_repl_period
  maxRepl?: number; // sched_ss_max_repl (POSIX default 4)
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
    rtaMs: number | null;
    rtaSchedulable: boolean;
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
    maxRepl: 4,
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

interface Replenishment {
  atTick: number;
  amount: number;
}

interface RuntimeState {
  cfg: RTThreadConfig;
  highPrio: number;
  lowPrio: number;
  wcetTicks: number;
  periodTicks: number;
  initBudgetTicks: number;
  replPeriodTicks: number;
  maxRepl: number;
  remainingWork: number;
  nextRelease: number;
  currentDeadline: number;
  budgetRemaining: number;
  pendingReplenishments: Replenishment[];
  activationTick: number | null;
  consumedSinceActivation: number;
  inLowPriority: boolean;
  rrSliceUsed: number;
  readySeq: number;
  runTicks: number;
  completions: number;
  misses: number;
  inheritedFrom: string | null;
  inheritedPriority: number;
}

const QNX_DEFAULT_RR_SLICE_MS = 4; // QNX default RR timeslice = 4 * clock period (4ms @ 1ms tick)

function clampPrio(p: number): number {
  if (!Number.isFinite(p)) return 10;
  return Math.max(1, Math.min(255, Math.round(p)));
}

/**
 * Exact Fixed-Priority Response Time Analysis (Joseph & Pandya):
 * R_i^(k+1) = C_i + sum_{j in hp(i)} ceil(R_i^(k) / T_j) * C_j
 */
function computeExactRta(
  target: RTThreadConfig,
  allThreads: RTThreadConfig[]
): { rtaMs: number | null; schedulable: boolean } {
  const c = Math.max(1, Math.ceil(target.wcetMs));
  const t = Math.max(1, Math.round(target.periodMs));
  const effTargetPrio =
    target.policy === 'SCHED_SPORADIC' ? Math.min(target.highPriority, target.lowPriority) : target.highPriority;
  const higher = allThreads.filter(
    (other) => other.id !== target.id && other.highPriority >= effTargetPrio
  );

  let r = c;
  for (let iter = 0; iter < 64; iter++) {
    let nextR = c;
    for (const h of higher) {
      const hPeriod = Math.max(1, Math.round(h.periodMs));
      const hWcet =
        h.policy === 'SCHED_SPORADIC'
          ? Math.max(1, Math.min(Math.ceil(h.wcetMs), Math.ceil(h.initBudgetMs)))
          : Math.max(1, Math.ceil(h.wcetMs));
      nextR += Math.ceil(r / hPeriod) * hWcet;
    }
    if (nextR > t) {
      return { rtaMs: nextR, schedulable: false };
    }
    if (nextR === r) {
      return { rtaMs: r, schedulable: true };
    }
    r = nextR;
  }
  return { rtaMs: null, schedulable: false };
}

export function simulateQnxSchedule(threads: RTThreadConfig[], horizonMs = 100): ScheduleResult {
  let seqCounter = 0;
  const states: RuntimeState[] = threads.map((cfg) => {
    const highPrio = clampPrio(cfg.highPriority);
    const lowPrio =
      cfg.policy === 'SCHED_SPORADIC'
        ? Math.max(1, Math.min(highPrio - 1, clampPrio(cfg.lowPriority)))
        : highPrio;
    const wcetTicks = Math.max(1, Math.ceil(cfg.wcetMs));
    const periodTicks = Math.max(1, Math.round(cfg.periodMs));
    const replPeriodTicks = Math.max(1, Math.round(cfg.replPeriodMs));
    const initBudgetTicks = Math.max(
      1,
      Math.min(replPeriodTicks, Math.ceil(cfg.initBudgetMs))
    );
    return {
      cfg,
      highPrio,
      lowPrio,
      wcetTicks,
      periodTicks,
      initBudgetTicks,
      replPeriodTicks,
      maxRepl: Math.max(1, Math.round(cfg.maxRepl ?? 4)),
      remainingWork: 0,
      nextRelease: 0,
      currentDeadline: periodTicks,
      budgetRemaining: cfg.policy === 'SCHED_SPORADIC' ? initBudgetTicks : wcetTicks,
      pendingReplenishments: [],
      activationTick: null,
      consumedSinceActivation: 0,
      inLowPriority: false,
      rrSliceUsed: 0,
      readySeq: ++seqCounter,
      runTicks: 0,
      completions: 0,
      misses: 0,
      inheritedFrom: null,
      inheritedPriority: 0,
    };
  });

  const stateById = new Map(states.map((s) => [s.cfg.id, s]));
  const slots: TimelineSlot[] = [];
  const events: SimEvent[] = [];

  const postReplenishment = (st: RuntimeState) => {
    if (
      st.cfg.policy !== 'SCHED_SPORADIC' ||
      st.activationTick === null ||
      st.consumedSinceActivation <= 0
    ) {
      return;
    }
    const atTick = st.activationTick + st.replPeriodTicks;
    const amount = st.consumedSinceActivation;
    if (st.pendingReplenishments.length >= st.maxRepl) {
      // POSIX max_repl bound: merge into latest pending replenishment
      const last = st.pendingReplenishments[st.pendingReplenishments.length - 1];
      if (last) {
        last.amount = Math.min(st.initBudgetTicks, last.amount + amount);
      }
    } else {
      st.pendingReplenishments.push({ atTick, amount });
    }
    st.activationTick = null;
    st.consumedSinceActivation = 0;
  };

  let prevChosenId: string | null = null;

  for (let tick = 0; tick < horizonMs; tick++) {
    // 1. Apply due POSIX SCHED_SPORADIC replenishments & periodic releases
    for (const st of states) {
      if (st.cfg.policy === 'SCHED_SPORADIC' && st.pendingReplenishments.length > 0) {
        let added = 0;
        const stillPending: Replenishment[] = [];
        for (const r of st.pendingReplenishments) {
          if (tick >= r.atTick) {
            added += r.amount;
          } else {
            stillPending.push(r);
          }
        }
        st.pendingReplenishments = stillPending;
        if (added > 0) {
          st.budgetRemaining = Math.min(st.initBudgetTicks, st.budgetRemaining + added);
          if (st.inLowPriority && st.budgetRemaining > 0) {
            st.inLowPriority = false;
            st.readySeq = ++seqCounter;
            events.push({
              tickMs: tick,
              kind: 'replenish',
              threadId: st.cfg.id,
              detail: `${st.cfg.name} replenished +${added}ms budget (now ${st.budgetRemaining}ms) -> restored to prio ${st.highPrio}.`,
            });
          }
        }
      }

      if (tick === st.nextRelease) {
        if (st.remainingWork > 0 && tick > 0) {
          st.misses++;
          events.push({
            tickMs: tick,
            kind: 'deadline_miss',
            threadId: st.cfg.id,
            detail: `${st.cfg.name} missed its ${st.periodTicks}ms deadline (${st.remainingWork}ms remaining).`,
          });
        }
        st.remainingWork = st.wcetTicks;
        st.currentDeadline = tick + st.periodTicks;
        st.nextRelease = st.currentDeadline;
        st.readySeq = ++seqCounter;
      }
    }

    // 2. Apply QNX Neutrino MsgSend -> Server Priority Inheritance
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
          const clientPrio = st.inLowPriority ? st.lowPrio : st.highPrio;
          if (clientPrio > srv.highPrio && clientPrio > srv.inheritedPriority) {
            srv.inheritedPriority = clientPrio;
            srv.inheritedFrom = st.cfg.name;
          }
        }
      }
    }

    // 3. Pick highest effective-priority runnable thread (FIFO/RR tie-breaking via readySeq)
    let chosen: RuntimeState | null = null;
    let chosenPrio = -1;
    for (const st of states) {
      if (st.remainingWork <= 0 || blockedClients.has(st.cfg.id)) continue;
      const basePrio =
        st.cfg.policy === 'SCHED_SPORADIC' && st.inLowPriority ? st.lowPrio : st.highPrio;
      const effPrio = Math.max(basePrio, st.inheritedPriority);
      if (
        effPrio > chosenPrio ||
        (effPrio === chosenPrio && chosen !== null && st.readySeq < chosen.readySeq)
      ) {
        chosen = st;
        chosenPrio = effPrio;
      }
    }

    // If a sporadic thread was preempted or blocked after running at high priority, post its replenishment
    if (prevChosenId && (!chosen || chosen.cfg.id !== prevChosenId)) {
      const prev = stateById.get(prevChosenId);
      if (prev) postReplenishment(prev);
    }

    if (!chosen) {
      prevChosenId = null;
      slots.push({ tickMs: tick, threadId: null, effectivePriority: 0, mode: 'idle' });
      continue;
    }

    const mode: TimelineSlot['mode'] =
      chosen.inheritedPriority > chosen.highPrio
        ? 'inherited'
        : chosen.cfg.policy === 'SCHED_SPORADIC' && chosen.inLowPriority
        ? 'sporadic_low'
        : 'normal';

    if (
      mode === 'inherited' &&
      (slots.length === 0 ||
        slots[slots.length - 1].threadId !== chosen.cfg.id ||
        slots[slots.length - 1].mode !== 'inherited')
    ) {
      events.push({
        tickMs: tick,
        kind: 'priority_inherit',
        threadId: chosen.cfg.id,
        detail: `QNX MsgSend boosted ${chosen.cfg.name} from prio ${chosen.highPrio} -> ${chosenPrio} while serving ${chosen.inheritedFrom}.`,
      });
    }

    slots.push({
      tickMs: tick,
      threadId: chosen.cfg.id,
      effectivePriority: chosenPrio,
      mode,
    });

    if (chosen.cfg.policy === 'SCHED_SPORADIC' && !chosen.inLowPriority && chosen.activationTick === null) {
      chosen.activationTick = tick;
      chosen.consumedSinceActivation = 0;
    }

    chosen.runTicks++;
    chosen.remainingWork--;
    chosen.rrSliceUsed++;

    if (chosen.cfg.policy === 'SCHED_RR' && chosen.rrSliceUsed >= QNX_DEFAULT_RR_SLICE_MS) {
      chosen.rrSliceUsed = 0;
      chosen.readySeq = ++seqCounter;
    }

    if (chosen.cfg.policy === 'SCHED_SPORADIC' && !chosen.inLowPriority) {
      chosen.budgetRemaining--;
      chosen.consumedSinceActivation++;
      if (chosen.budgetRemaining <= 0) {
        postReplenishment(chosen);
        chosen.inLowPriority = true;
        chosen.readySeq = ++seqCounter;
        events.push({
          tickMs: tick + 1,
          kind: 'budget_drop',
          threadId: chosen.cfg.id,
          detail: `${chosen.cfg.name} exhausted ${chosen.initBudgetTicks}ms sporadic budget -> dropped prio ${chosen.highPrio} -> ${chosen.lowPrio} (replenishes at t+${chosen.replPeriodTicks}ms).`,
        });
      }
    }

    if (chosen.remainingWork === 0) {
      chosen.completions++;
      chosen.rrSliceUsed = 0;
      postReplenishment(chosen);
    }

    prevChosenId = chosen.cfg.id;
  }

  // Account for any active job whose deadline equals horizonMs and is still unfinished
  for (const st of states) {
    if (st.remainingWork > 0 && st.currentDeadline <= horizonMs) {
      st.misses++;
      events.push({
        tickMs: horizonMs,
        kind: 'deadline_miss',
        threadId: st.cfg.id,
        detail: `${st.cfg.name} still had ${st.remainingWork}ms remaining at horizon deadline ${st.currentDeadline}ms.`,
      });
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
    perThreadSummary: states.map((s) => {
      const rta = computeExactRta(s.cfg, threads);
      return {
        id: s.cfg.id,
        name: s.cfg.name,
        policy: s.cfg.policy,
        runTicks: s.runTicks,
        completions: s.completions,
        misses: s.misses,
        utilizationPct: Number(((s.cfg.wcetMs / Math.max(1, s.cfg.periodMs)) * 100).toFixed(1)),
        rtaMs: rta.rtaMs,
        rtaSchedulable: rta.schedulable,
      };
    }),
  };
}
