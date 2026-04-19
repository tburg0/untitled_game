import {
  ARCHETYPES,
  BEASTS,
  BOT_COLORS,
  EPITHETS,
  FIRST_NAMES,
  HOMETOWNS,
  LAST_NAMES,
  LOOT_ADJECTIVES,
  LOOT_BASES,
  PERSONALITIES,
  QUIRKS,
  SHIELDS,
  SIGNATURE_MOVES,
  SPORTS,
  STYLES,
  TEMPERAMENTS,
  TRAITS,
  WEAPONS
} from "./content.js";
import { clamp, normalizeSlider, pickOne, randomBetween, shuffle, uniqueId } from "./helpers.js";
import type { Attributes, Contestant, Fighter, Injury, LeagueState, LootItem } from "./types.js";

const STARTER_BOT_COUNT = 28;

export interface CreateFighterInput {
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

export function createInitialState(): LeagueState {
  return {
    version: 1,
    season: 1,
    matchIndex: 0,
    fighters: Array.from({ length: STARTER_BOT_COUNT }, () => createFighter("bot", 0)),
    history: [],
    memorials: [],
    headlines: [
      "The Infinite Arena League is live. AI bots are already filling the brackets.",
      "Create fighters, press play, and let the stream run itself."
    ]
  };
}

export function createFighter(
  origin: "bot" | "user",
  createdAtMatch: number,
  input?: Partial<CreateFighterInput>
): Fighter {
  const aggression = normalizeSlider(input?.aggression ?? randomBetween(3, 8));
  const teamwork = normalizeSlider(input?.teamwork ?? randomBetween(3, 8));
  const showmanship = normalizeSlider(input?.showmanship ?? randomBetween(3, 8));
  const survival = normalizeSlider(input?.survival ?? randomBetween(3, 8));

  const fighter: Fighter = {
    id: uniqueId("fighter"),
    name: input?.name?.trim() || `${pickOne(FIRST_NAMES)} ${pickOne(LAST_NAMES)}`,
    epithet: input?.epithet?.trim() || pickOne(EPITHETS),
    origin,
    archetype: input?.archetype || pickOne(ARCHETYPES),
    hometown: input?.hometown?.trim() || pickOne(HOMETOWNS),
    personality: input?.personality || pickOne(PERSONALITIES),
    temperament: input?.temperament || pickOne(TEMPERAMENTS),
    preferredSport: input?.preferredSport || pickOne(SPORTS),
    style: input?.style || pickOne(STYLES),
    weapon: input?.weapon || pickOne(WEAPONS),
    shield: input?.shield || pickOne(SHIELDS),
    signatureMove: input?.signatureMove?.trim() || pickOne(SIGNATURE_MOVES),
    quirk: input?.quirk?.trim() || pickOne(QUIRKS),
    bio:
      input?.bio?.trim() ||
      `Built for the nonstop stream, ${origin === "bot" ? "this AI bot" : "this contender"} never says no to a camera or a chance at loot.`,
    traits: shuffle([...TRAITS]).slice(0, 3),
    attributes: {
      power: clamp(Math.round(5 + aggression * 0.45 + randomBetween(0, 4)), 3, 12),
      speed: clamp(Math.round(5 + showmanship * 0.35 + randomBetween(0, 4)), 3, 12),
      grit: clamp(Math.round(5 + survival * 0.45 + randomBetween(0, 4)), 3, 12),
      aim: clamp(Math.round(5 + aggression * 0.2 + randomBetween(0, 4)), 3, 12),
      instinct: clamp(Math.round(5 + survival * 0.3 + randomBetween(0, 4)), 3, 12),
      flair: clamp(Math.round(5 + showmanship * 0.45 + randomBetween(0, 4)), 3, 12),
      teamwork: clamp(Math.round(5 + teamwork * 0.5 + randomBetween(0, 4)), 3, 12)
    },
    loot: Array.from({ length: randomBetween(0, 2) }, () => createLoot("starter cache")),
    injuries: [],
    isAlive: true,
    createdAtMatch,
    legendScore: 0,
    stats: {
      appearances: 0,
      wins: 0,
      losses: 0,
      kills: 0,
      deaths: 0,
      combatWins: 0,
      sportWins: 0,
      championships: 0,
      lootClaimed: 0,
      streak: 0,
      bestStreak: 0,
      scoreFor: 0,
      scoreAgainst: 0
    }
  };

  fighter.legendScore = computeLegendScore(fighter);
  return fighter;
}

export function createContestantFromFighter(
  fighter: Fighter,
  team: number,
  slot: number
): Contestant {
  const gear = totalGearBonus(fighter);
  const maxHp = 20 + fighter.attributes.grit * 2 + gear.grit * 2;
  return {
    id: fighter.id,
    label: fighter.name,
    team,
    role: "fighter",
    color: BOT_COLORS[slot % BOT_COLORS.length],
    fighter,
    attributes: applyBonuses(fighter.attributes, gear),
    weapon: fighter.weapon,
    shield: fighter.shield,
    style: fighter.style,
    temperament: fighter.temperament,
    maxHp,
    currentHp: maxHp,
    progress: 0,
    eliminated: false
  };
}

export function createBeastContestant(team: number): Contestant {
  return {
    id: uniqueId("beast"),
    label: pickOne(BEASTS),
    team,
    role: "beast",
    color: "#ff3d81",
    attributes: {
      power: 10,
      speed: 7,
      grit: 11,
      aim: 4,
      instinct: 10,
      flair: 6,
      teamwork: 1
    },
    weapon: "teeth and bone",
    shield: "hide",
    style: "predatory rush",
    temperament: "predator",
    maxHp: 42,
    currentHp: 42,
    progress: 0,
    eliminated: false
  };
}

export function createLoot(source: string): LootItem {
  const tierRoll = Math.random();
  const tier =
    tierRoll > 0.97 ? "mythic" : tierRoll > 0.82 ? "epic" : tierRoll > 0.45 ? "rare" : "scrap";
  const bonusCount = tier === "mythic" ? 3 : tier === "epic" ? 2 : 1;
  const keys = shuffle<keyof Attributes>([
    "power",
    "speed",
    "grit",
    "aim",
    "instinct",
    "flair",
    "teamwork"
  ]).slice(0, bonusCount);
  const bonuses: Partial<Attributes> = {};

  for (const key of keys) {
    bonuses[key] = tier === "mythic" ? 3 : tier === "epic" ? 2 : 1;
  }

  return {
    id: uniqueId("loot"),
    name: `${pickOne(LOOT_ADJECTIVES)} ${pickOne(LOOT_BASES)}`,
    tier,
    source,
    description: `A ${tier} keepsake pulled from ${source}.`,
    bonuses
  };
}

export function claimLootFromCasualty(fighter: Fighter): LootItem[] {
  if (fighter.loot.length === 0) {
    return [createLoot("fallen rival")];
  }
  return fighter.loot.slice(0, Math.min(2, fighter.loot.length));
}

export function totalGearBonus(fighter: Fighter): Attributes {
  const totals: Attributes = {
    power: 0,
    speed: 0,
    grit: 0,
    aim: 0,
    instinct: 0,
    flair: 0,
    teamwork: 0
  };

  for (const loot of fighter.loot) {
    for (const [key, value] of Object.entries(loot.bonuses) as [keyof Attributes, number][]) {
      totals[key] += value ?? 0;
    }
  }

  return totals;
}

export function applyBonuses(base: Attributes, bonus: Attributes): Attributes {
  return {
    power: base.power + bonus.power,
    speed: base.speed + bonus.speed,
    grit: base.grit + bonus.grit,
    aim: base.aim + bonus.aim,
    instinct: base.instinct + bonus.instinct,
    flair: base.flair + bonus.flair,
    teamwork: base.teamwork + bonus.teamwork
  };
}

export function computeLegendScore(fighter: Fighter): number {
  const aliveBonus = fighter.isAlive ? 12 : -18;
  return Math.round(
    fighter.stats.wins * 11 +
      fighter.stats.kills * 16 +
      fighter.stats.championships * 22 +
      fighter.stats.bestStreak * 5 +
      fighter.stats.lootClaimed * 3 +
      fighter.attributes.flair * 2 +
      aliveBonus -
      fighter.stats.deaths * 20
  );
}

export function totalMatchesOut(injuries: Injury[]): number {
  return injuries.reduce((total, injury) => total + injury.matchesOut, 0);
}
