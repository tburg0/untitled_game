import { MATCH_BLUEPRINTS } from "./content.js";
import {
  computeLegendScore,
  createBeastContestant,
  createContestantFromFighter,
  createFighter,
  createInitialState,
  totalMatchesOut,
  type CreateFighterInput
} from "./factories.js";
import { byStat, weightedChoice, weightedTake } from "./helpers.js";
import { simulateMatch, type SimulationResult, type SimulationParams } from "./simulation.js";
import type {
  Contestant,
  Fighter,
  LeagueState,
  MatchBlueprint,
  Memorial
} from "./types.js";

const STORAGE_KEY = "infinite-arena-league-v1";
const MAX_HISTORY = 40;
const MAX_MEMORIALS = 20;
const MAX_HEADLINES = 12;
const MIN_AVAILABLE_FIGHTERS = 18;
const SEASON_LENGTH = 20;

export type { CreateFighterInput };

export interface PreparedMatch extends SimulationParams {
  blueprint: MatchBlueprint;
  entrants: Contestant[];
}

export interface LeagueDashboard {
  state: LeagueState;
  activeFighters: Fighter[];
  sidelinedFighters: Fighter[];
  hallOfFame: Fighter[];
  userFighters: Fighter[];
  records: {
    mostWins?: Fighter;
    mostKills?: Fighter;
    bestStreak?: Fighter;
    richest?: Fighter;
  };
}

interface BrowserStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class LeagueEngine {
  state: LeagueState;
  private readonly persistState: (state: LeagueState) => void;

  constructor(
    state?: LeagueState,
    persistState: (state: LeagueState) => void = () => {}
  ) {
    this.state = state ?? createInitialState();
    this.persistState = persistState;
  }

  static loadOrCreate(): LeagueEngine {
    const storage = resolveBrowserStorage();
    if (!storage) {
      return new LeagueEngine(createInitialState());
    }

    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) {
        return new LeagueEngine(createInitialState(), (state) =>
          storage.setItem(STORAGE_KEY, JSON.stringify(state))
        );
      }

      const parsed = JSON.parse(raw) as LeagueState;
      if (parsed.version !== 1 || !Array.isArray(parsed.fighters)) {
        return new LeagueEngine(createInitialState(), (state) =>
          storage.setItem(STORAGE_KEY, JSON.stringify(state))
        );
      }

      return new LeagueEngine(parsed, (state) =>
        storage.setItem(STORAGE_KEY, JSON.stringify(state))
      );
    } catch {
      return new LeagueEngine(createInitialState(), (state) =>
        storage.setItem(STORAGE_KEY, JSON.stringify(state))
      );
    }
  }

  save(): void {
    this.persistState(this.state);
  }

  addUserFighter(input: CreateFighterInput): Fighter {
    const fighter = createFighter("user", this.state.matchIndex, input);
    this.state.fighters.push(fighter);
    this.pushHeadline(
      `${fighter.name} ${fighter.epithet} enters the league as a user-created contender.`
    );
    this.save();
    return fighter;
  }

  prepareNextMatch(): PreparedMatch {
    this.advanceTime();
    this.ensureBotPopulation();

    const blueprint =
      weightedChoice(MATCH_BLUEPRINTS, (item) => item.weight) ?? MATCH_BLUEPRINTS[0];
    const matchIndex = this.state.matchIndex + 1;
    const season = Math.floor((matchIndex - 1) / SEASON_LENGTH) + 1;
    const isShowcase = matchIndex % 6 === 0;
    const entrants = this.selectContestants(blueprint);
    const arena =
      blueprint.arenaPool[Math.floor(Math.random() * blueprint.arenaPool.length)];
    const isLethal =
      blueprint.category === "combat" && Math.random() < blueprint.lethalChance;

    return {
      arena,
      blueprint,
      entrants,
      isLethal,
      isShowcase,
      matchIndex,
      season
    };
  }

  resolvePreparedMatch(prepared: PreparedMatch): SimulationResult {
    return simulateMatch(prepared);
  }

  completePreparedMatch(result: SimulationResult): void {
    this.state.matchIndex = result.record.index;
    this.state.season = result.record.season;
    this.applyResult(result);
    this.save();
  }

  runNextBroadcast() {
    const prepared = this.prepareNextMatch();
    const result = this.resolvePreparedMatch(prepared);

    this.completePreparedMatch(result);
    return result.broadcast;
  }

  getDashboard(): LeagueDashboard {
    const activeFighters = this.state.fighters
      .filter((fighter) => fighter.isAlive && fighter.injuries.length === 0)
      .sort((left, right) => right.legendScore - left.legendScore)
      .slice(0, 12);

    const sidelinedFighters = this.state.fighters
      .filter((fighter) => fighter.isAlive && fighter.injuries.length > 0)
      .sort(
        (left, right) =>
          totalMatchesOut(right.injuries) - totalMatchesOut(left.injuries) ||
          right.legendScore - left.legendScore
      )
      .slice(0, 8);

    const hallOfFame = [...this.state.fighters]
      .sort((left, right) => right.legendScore - left.legendScore)
      .slice(0, 10);

    const userFighters = this.state.fighters
      .filter((fighter) => fighter.origin === "user")
      .sort((left, right) => right.legendScore - left.legendScore);

    return {
      state: this.state,
      activeFighters,
      sidelinedFighters,
      hallOfFame,
      userFighters,
      records: {
        mostWins: byStat(this.state.fighters, (fighter) => fighter.stats.wins),
        mostKills: byStat(this.state.fighters, (fighter) => fighter.stats.kills),
        bestStreak: byStat(this.state.fighters, (fighter) => fighter.stats.bestStreak),
        richest: byStat(this.state.fighters, (fighter) => fighter.loot.length)
      }
    };
  }

  private advanceTime(): void {
    for (const fighter of this.state.fighters) {
      fighter.injuries = fighter.injuries
        .map((injury) => ({
          ...injury,
          matchesOut: Math.max(0, injury.matchesOut - 1)
        }))
        .filter((injury) => injury.matchesOut > 0);
    }
  }

  private ensureBotPopulation(): void {
    const available = this.state.fighters.filter(
      (fighter) => fighter.isAlive && fighter.injuries.length === 0
    ).length;
    const aliveBots = this.state.fighters.filter(
      (fighter) => fighter.origin === "bot" && fighter.isAlive
    ).length;
    const needed = Math.max(0, MIN_AVAILABLE_FIGHTERS - available, 18 - aliveBots);

    for (let index = 0; index < needed; index += 1) {
      this.state.fighters.push(createFighter("bot", this.state.matchIndex));
    }

    if (needed > 0) {
      this.pushHeadline(
        `${needed} fresh AI bot${needed === 1 ? "" : "s"} joined the queue to keep the stream alive.`
      );
    }
  }

  private selectContestants(blueprint: MatchBlueprint) {
    const pool = [...this.state.fighters].filter(
      (fighter) => fighter.isAlive && fighter.injuries.length === 0
    );
    const contestants = [];

    for (let slot = 0; slot < blueprint.participantCount; slot += 1) {
      if (blueprint.beastSlot === slot) {
        contestants.push(createBeastContestant(blueprint.teamLayout[slot]));
        continue;
      }

      const fighter = weightedTake(pool, (candidate) => {
        const userBias = candidate.origin === "user" ? 1.8 : 1;
        const freshBias = candidate.stats.appearances < 3 ? 1.3 : 1;
        const legendBias = 1 + Math.min(candidate.legendScore / 120, 1.4);
        return userBias * freshBias * legendBias;
      });

      if (!fighter) {
        contestants.push(createBeastContestant(blueprint.teamLayout[slot]));
        continue;
      }

      contestants.push(
        createContestantFromFighter(fighter, blueprint.teamLayout[slot], contestants.length)
      );
    }

    return contestants;
  }

  private applyResult(result: SimulationResult): void {
    const fightersById = new Map(this.state.fighters.map((fighter) => [fighter.id, fighter]));

    for (const fighter of this.state.fighters) {
      if (!fighter.isAlive) {
        continue;
      }

      if (result.winnerIds.has(fighter.id)) {
        fighter.stats.wins += 1;
        fighter.stats.streak += 1;
        fighter.stats.bestStreak = Math.max(fighter.stats.bestStreak, fighter.stats.streak);
      } else if (result.loserIds.has(fighter.id)) {
        fighter.stats.losses += 1;
        fighter.stats.streak = 0;
      }

      if (result.winnerIds.has(fighter.id) || result.loserIds.has(fighter.id)) {
        fighter.stats.appearances += 1;
      }

      fighter.stats.scoreFor += result.scoreFor.get(fighter.id) ?? 0;
      fighter.stats.scoreAgainst += result.scoreAgainst.get(fighter.id) ?? 0;

      const loot = result.rewardLoot.get(fighter.id);
      if (loot) {
        fighter.loot.push(...loot);
        fighter.stats.lootClaimed += loot.length;
      }

      const injury = result.injuries.get(fighter.id);
      if (injury) {
        fighter.injuries.push(injury);
      }

      const casualty = result.casualties.get(fighter.id);
      if (casualty) {
        fighter.isAlive = false;
        fighter.injuries = [];
        fighter.stats.deaths += 1;
        fighter.stats.streak = 0;
        this.state.memorials.unshift(createMemorial(fighter, this.state.matchIndex, casualty.cause));
      }
    }

    for (const [fighterId, casualty] of result.casualties) {
      if (casualty.killerId) {
        const killer = fightersById.get(casualty.killerId);
        if (killer && killer.isAlive) {
          killer.stats.kills += 1;
        }
      }
      const victim = fightersById.get(fighterId);
      if (victim) {
        victim.loot = [];
      }
    }

    for (const winnerId of result.winnerIds) {
      const winner = fightersById.get(winnerId);
      if (!winner) {
        continue;
      }
      if (result.record.category === "combat") {
        winner.stats.combatWins += 1;
      } else {
        winner.stats.sportWins += 1;
      }
      if (result.record.isShowcase) {
        winner.stats.championships += 1;
      }
    }

    for (const fighter of this.state.fighters) {
      fighter.legendScore = computeLegendScore(fighter);
    }

    this.state.history.unshift(result.record);
    this.state.history = this.state.history.slice(0, MAX_HISTORY);
    this.state.memorials = this.state.memorials.slice(0, MAX_MEMORIALS);

    for (const headline of result.headlines) {
      this.pushHeadline(headline);
    }
  }

  private pushHeadline(headline: string): void {
    this.state.headlines.unshift(headline);
    this.state.headlines = this.state.headlines.slice(0, MAX_HEADLINES);
  }
}

function resolveBrowserStorage(): BrowserStorageLike | undefined {
  const scope = globalThis as typeof globalThis & {
    localStorage?: BrowserStorageLike;
  };
  return scope.localStorage;
}

function createMemorial(
  fighter: Fighter,
  matchIndex: number,
  cause: string
): Memorial {
  return {
    id: `memorial-${crypto.randomUUID()}`,
    fighterId: fighter.id,
    fighterName: fighter.name,
    epithet: fighter.epithet,
    origin: fighter.origin,
    matchIndex,
    cause,
    wins: fighter.stats.wins,
    losses: fighter.stats.losses,
    kills: fighter.stats.kills,
    championships: fighter.stats.championships,
    legendScore: fighter.legendScore
  };
}
