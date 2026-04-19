export type FighterOrigin = "bot" | "user";
export type MatchCategory = "combat" | "sport";
export type MatchKind =
  | "iron-duel"
  | "team-brawl"
  | "beast-hunt"
  | "streetball"
  | "relay-race"
  | "dodgeball";

export interface Attributes {
  power: number;
  speed: number;
  grit: number;
  aim: number;
  instinct: number;
  flair: number;
  teamwork: number;
}

export interface LootItem {
  id: string;
  name: string;
  tier: "scrap" | "rare" | "epic" | "mythic";
  source: string;
  description: string;
  bonuses: Partial<Attributes>;
}

export interface Injury {
  id: string;
  name: string;
  severity: "minor" | "major" | "critical";
  matchesOut: number;
  note: string;
}

export interface CareerStats {
  appearances: number;
  wins: number;
  losses: number;
  kills: number;
  deaths: number;
  combatWins: number;
  sportWins: number;
  championships: number;
  lootClaimed: number;
  streak: number;
  bestStreak: number;
  scoreFor: number;
  scoreAgainst: number;
}

export interface Fighter {
  id: string;
  name: string;
  epithet: string;
  origin: FighterOrigin;
  archetype: string;
  hometown: string;
  personality: string;
  temperament: string;
  preferredSport: string;
  style: string;
  weapon: string;
  shield: string;
  signatureMove: string;
  quirk: string;
  bio: string;
  traits: string[];
  attributes: Attributes;
  loot: LootItem[];
  injuries: Injury[];
  isAlive: boolean;
  createdAtMatch: number;
  legendScore: number;
  stats: CareerStats;
}

export interface MatchBlueprint {
  kind: MatchKind;
  label: string;
  category: MatchCategory;
  participantCount: number;
  teamLayout: number[];
  weight: number;
  lethalChance: number;
  arenaPool: string[];
  ruleLine: string;
  scoreTarget?: number;
  beastSlot?: number;
}

export interface MatchEvent {
  tick: number;
  type: "attack" | "block" | "score" | "race" | "hazard" | "death" | "finish" | "loot";
  text: string;
  actorId?: string;
  targetId?: string;
  team?: number;
  value?: number;
}

export interface BroadcastParticipant {
  id: string;
  label: string;
  team: number;
  color: string;
  role: "fighter" | "beast";
  style: string;
  weapon: string;
  shield: string;
  maxHp: number;
}

export interface BroadcastMatch {
  id: string;
  matchIndex: number;
  season: number;
  kind: MatchKind;
  label: string;
  category: MatchCategory;
  arena: string;
  ruleLine: string;
  isLethal: boolean;
  isShowcase: boolean;
  summary: string;
  events: MatchEvent[];
  participants: BroadcastParticipant[];
  winnerLabels: string[];
  scoreLine: string;
  durationMs: number;
}

export interface MatchRecord {
  id: string;
  index: number;
  season: number;
  label: string;
  kind: MatchKind;
  category: MatchCategory;
  arena: string;
  isLethal: boolean;
  isShowcase: boolean;
  participantLabels: string[];
  winnerLabels: string[];
  scoreLine: string;
  summary: string;
  casualties: string[];
  lootTransfers: string[];
}

export interface Memorial {
  id: string;
  fighterId: string;
  fighterName: string;
  epithet?: string;
  origin: FighterOrigin;
  matchIndex: number;
  cause: string;
  wins?: number;
  losses?: number;
  kills?: number;
  championships?: number;
  legendScore?: number;
}

export interface Contestant {
  id: string;
  label: string;
  team: number;
  role: "fighter" | "beast";
  color: string;
  fighter?: Fighter;
  attributes: Attributes;
  weapon: string;
  shield: string;
  style: string;
  temperament: string;
  maxHp: number;
  currentHp: number;
  progress: number;
  eliminated: boolean;
}

export interface LeagueState {
  version: 1;
  season: number;
  matchIndex: number;
  fighters: Fighter[];
  history: MatchRecord[];
  memorials: Memorial[];
  headlines: string[];
}
