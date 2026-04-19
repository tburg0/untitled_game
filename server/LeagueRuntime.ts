import { INTERMISSION_MS } from "../src/game/simulation/broadcastTiming.js";
import type {
  CreateFighterRequest,
  LeagueApiSnapshot,
  LeagueStreamEvent,
  LiveBroadcastState
} from "../src/game/simulation/api.js";
import {
  LeagueEngine,
  type CreateFighterInput,
  type LeagueDashboard,
  type PreparedMatch
} from "../src/game/simulation/engine.js";
import { createInitialState } from "../src/game/simulation/factories.js";
import {
  REALTIME_COMBAT_MAX_MS,
  RealtimeCombatMatch
} from "../src/game/simulation/realtimeCombat.js";
import type { SimulationResult } from "../src/game/simulation/simulation.js";
import type { Fighter, MatchRecord, Memorial } from "../src/game/simulation/types.js";
import { LeagueRepository } from "./LeagueRepository.js";

interface ActiveSportBroadcast {
  result: SimulationResult;
  matchEndsAtMs: number;
  nextMatchAtMs: number;
}

interface ActiveRealtimeCombat {
  match: RealtimeCombatMatch;
}

export class LeagueRuntime {
  private readonly engine: LeagueEngine;
  private readonly listeners = new Set<(event: LeagueStreamEvent) => void>();
  private live?: LiveBroadcastState;
  private nextMatchTimer?: NodeJS.Timeout;
  private matchEndTimer?: NodeJS.Timeout;
  private realtimeTickTimer?: NodeJS.Timeout;
  private activeSport?: ActiveSportBroadcast;
  private activeCombat?: ActiveRealtimeCombat;

  private constructor(
    private readonly repository: LeagueRepository,
    state = createInitialState(),
    live?: LiveBroadcastState | null
  ) {
    this.engine = new LeagueEngine(state);
    this.live = live ?? undefined;
  }

  static boot(repository: LeagueRepository): LeagueRuntime {
    const runtime = new LeagueRuntime(
      repository,
      repository.loadState() ?? createInitialState(),
      repository.loadLive()
    );
    runtime.resume();
    return runtime;
  }

  subscribe(listener: (event: LeagueStreamEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): LeagueApiSnapshot {
    return {
      dashboard: this.getDashboard(),
      live: this.requireLive()
    };
  }

  getDashboard(): LeagueDashboard {
    return this.engine.getDashboard();
  }

  getLive(): LiveBroadcastState {
    return this.requireLive();
  }

  getRoster(): Fighter[] {
    return [...this.engine.state.fighters].sort(
      (left, right) => right.legendScore - left.legendScore || left.name.localeCompare(right.name)
    );
  }

  getHallOfFame(): Fighter[] {
    return this.getDashboard().hallOfFame;
  }

  getMemorials(): Memorial[] {
    return this.engine.state.memorials;
  }

  getHistory(): MatchRecord[] {
    return this.engine.state.history;
  }

  addUserFighter(input: CreateFighterRequest): Fighter {
    const fighter = this.engine.addUserFighter(input as CreateFighterInput);
    this.repository.saveState(this.engine.state);
    this.emit({
      type: "dashboard",
      dashboard: this.getDashboard()
    });
    return fighter;
  }

  private resume(): void {
    if (!this.live) {
      this.advanceLeague();
      return;
    }

    this.live = this.withLiveStatus(this.live);

    if (this.live.status === "live") {
      this.advanceLeague();
      return;
    }

    const nextMatchAt = new Date(this.live.nextMatchAt).getTime();
    if (Number.isNaN(nextMatchAt) || nextMatchAt <= Date.now()) {
      this.advanceLeague();
      return;
    }

    this.scheduleNextMatchAt(nextMatchAt);
  }

  private advanceLeague(): void {
    this.clearTransientTimers();
    const prepared = this.engine.prepareNextMatch();

    if (prepared.blueprint.category === "combat") {
      this.startRealtimeCombat(prepared);
      return;
    }

    this.startSportBroadcast(prepared);
  }

  private startSportBroadcast(prepared: PreparedMatch): void {
    const result = this.engine.resolvePreparedMatch(prepared);
    const startedAtMs = Date.now();
    const matchEndsAtMs = startedAtMs + result.broadcast.durationMs;
    const nextMatchAtMs = matchEndsAtMs + INTERMISSION_MS;

    this.activeSport = {
      result,
      matchEndsAtMs,
      nextMatchAtMs
    };

    this.live = {
      broadcast: result.broadcast,
      startedAt: new Date(startedAtMs).toISOString(),
      matchEndsAt: new Date(matchEndsAtMs).toISOString(),
      nextMatchAt: new Date(nextMatchAtMs).toISOString(),
      status: "live",
      realtime: false
    };

    this.repository.saveSnapshot(this.engine.state, this.live);
    this.emit({
      type: "live",
      live: this.live
    });

    this.matchEndTimer = setTimeout(
      () => this.completeSportBroadcast(),
      Math.max(250, matchEndsAtMs - Date.now())
    );
  }

  private completeSportBroadcast(): void {
    if (!this.activeSport || !this.live) {
      return;
    }

    const { result, matchEndsAtMs, nextMatchAtMs } = this.activeSport;
    this.activeSport = undefined;
    this.engine.completePreparedMatch(result);

    this.live = {
      ...this.live,
      broadcast: result.broadcast,
      matchEndsAt: new Date(matchEndsAtMs).toISOString(),
      nextMatchAt: new Date(nextMatchAtMs).toISOString(),
      status: "intermission",
      realtime: false
    };

    this.repository.saveSnapshot(this.engine.state, this.live);
    this.emit({
      type: "dashboard",
      dashboard: this.getDashboard()
    });
    this.emit({
      type: "live",
      live: this.live
    });
    this.scheduleNextMatchAt(nextMatchAtMs);
  }

  private startRealtimeCombat(prepared: PreparedMatch): void {
    const match = new RealtimeCombatMatch(prepared);
    const startedAtMs = Date.now();
    const matchEndsAtMs = startedAtMs + REALTIME_COMBAT_MAX_MS;
    const nextMatchAtMs = matchEndsAtMs + INTERMISSION_MS;
    const initialBroadcast = match.getLiveBroadcast();
    const initialCombat = match.getLiveState();

    this.activeCombat = { match };
    this.live = {
      broadcast: initialBroadcast,
      startedAt: new Date(startedAtMs).toISOString(),
      matchEndsAt: new Date(matchEndsAtMs).toISOString(),
      nextMatchAt: new Date(nextMatchAtMs).toISOString(),
      status: "live",
      realtime: true,
      combat: initialCombat
    };

    this.repository.saveSnapshot(this.engine.state, this.live);
    this.emit({
      type: "live",
      live: this.live
    });

    this.realtimeTickTimer = setInterval(
      () => this.stepRealtimeCombat(),
      match.tickMs
    );
  }

  private stepRealtimeCombat(): void {
    if (!this.activeCombat || !this.live) {
      return;
    }

    const tick = this.activeCombat.match.step();
    if (!tick.finished) {
      this.live = {
        ...this.live,
        broadcast: tick.broadcast,
        status: "live",
        realtime: true,
        combat: tick.live
      };

      this.emit({
        type: "live",
        live: this.live
      });
      return;
    }

    if (!tick.result) {
      return;
    }

    if (this.realtimeTickTimer) {
      clearInterval(this.realtimeTickTimer);
      this.realtimeTickTimer = undefined;
    }

    this.activeCombat = undefined;
    this.engine.completePreparedMatch(tick.result);
    const matchEndsAtMs = Date.now();
    const nextMatchAtMs = matchEndsAtMs + INTERMISSION_MS;

    this.live = {
      broadcast: tick.result.broadcast,
      startedAt: this.live.startedAt,
      matchEndsAt: new Date(matchEndsAtMs).toISOString(),
      nextMatchAt: new Date(nextMatchAtMs).toISOString(),
      status: "intermission",
      realtime: true,
      combat: tick.live
    };

    this.repository.saveSnapshot(this.engine.state, this.live);
    this.emit({
      type: "dashboard",
      dashboard: this.getDashboard()
    });
    this.emit({
      type: "live",
      live: this.live
    });
    this.scheduleNextMatchAt(nextMatchAtMs);
  }

  private scheduleNextMatchAt(nextMatchAtMs: number): void {
    if (this.nextMatchTimer) {
      clearTimeout(this.nextMatchTimer);
    }

    this.nextMatchTimer = setTimeout(
      () => this.advanceLeague(),
      Math.max(250, nextMatchAtMs - Date.now())
    );
  }

  private requireLive(): LiveBroadcastState {
    if (!this.live) {
      this.advanceLeague();
    }

    return this.withLiveStatus(this.live!);
  }

  private withLiveStatus(live: LiveBroadcastState): LiveBroadcastState {
    return {
      ...live,
      status: Date.now() < new Date(live.matchEndsAt).getTime() ? "live" : "intermission"
    };
  }

  private clearTransientTimers(): void {
    if (this.nextMatchTimer) {
      clearTimeout(this.nextMatchTimer);
      this.nextMatchTimer = undefined;
    }
    if (this.matchEndTimer) {
      clearTimeout(this.matchEndTimer);
      this.matchEndTimer = undefined;
    }
    if (this.realtimeTickTimer) {
      clearInterval(this.realtimeTickTimer);
      this.realtimeTickTimer = undefined;
    }
    this.activeSport = undefined;
    this.activeCombat = undefined;
  }

  private emit(event: LeagueStreamEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
