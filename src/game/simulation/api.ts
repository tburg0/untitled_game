import type { LeagueDashboard } from "./engine.js";
import type { BroadcastMatch, Fighter, MatchEvent, MatchRecord, Memorial } from "./types.js";

export interface LiveCombatFighterState {
  id: string;
  label: string;
  team: number;
  role: "fighter" | "beast";
  color: string;
  weapon: string;
  shield: string;
  style: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  facing: number;
  maxHp: number;
  currentHp: number;
  isAlive: boolean;
}

export interface LiveCombatProjectileState {
  id: string;
  ownerId: string;
  team: number;
  kind: "bullet" | "arrow" | "spear" | "chain";
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: number;
}

export interface LiveCombatState {
  width: number;
  height: number;
  tick: number;
  elapsedMs: number;
  fighters: LiveCombatFighterState[];
  projectiles: LiveCombatProjectileState[];
  recentEvents: MatchEvent[];
  alphaAlive: number;
  omegaAlive: number;
}

export interface LiveBroadcastState {
  broadcast: BroadcastMatch;
  startedAt: string;
  matchEndsAt: string;
  nextMatchAt: string;
  status: "live" | "intermission";
  realtime: boolean;
  combat?: LiveCombatState;
}

export interface LeagueApiSnapshot {
  dashboard: LeagueDashboard;
  live: LiveBroadcastState;
}

export interface CreateFighterRequest {
  name: string;
  epithet: string;
  hometown: string;
  archetype: string;
  personality: string;
  temperament: string;
  preferredSport: string;
  style: string;
  weapon: string;
  shield: string;
  signatureMove: string;
  quirk: string;
  bio: string;
  aggression: number;
  teamwork: number;
  showmanship: number;
  survival: number;
}

export interface CreateFighterResponse {
  fighter: Fighter;
  dashboard: LeagueDashboard;
}

export interface MemorialsResponse {
  memorials: Memorial[];
}

export interface MatchHistoryResponse {
  history: MatchRecord[];
}

export interface FightersResponse {
  fighters: Fighter[];
}

export type LeagueStreamEvent =
  | {
      type: "snapshot";
      snapshot: LeagueApiSnapshot;
    }
  | {
      type: "live";
      live: LiveBroadcastState;
    }
  | {
      type: "dashboard";
      dashboard: LeagueDashboard;
    }
  | {
      type: "heartbeat";
      now: string;
    };
