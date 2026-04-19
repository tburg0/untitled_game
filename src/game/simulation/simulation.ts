import {
  EVENT_STEP_MS,
  INITIAL_EVENT_DELAY_MS,
  POST_MATCH_HOLD_MS
} from "./broadcastTiming.js";
import { claimLootFromCasualty, createLoot } from "./factories.js";
import { clamp, pickOne, randomBetween, uniqueId, weightedChoice } from "./helpers.js";
import type {
  BroadcastMatch,
  BroadcastParticipant,
  Contestant,
  Injury,
  LootItem,
  MatchCategory,
  MatchEvent,
  MatchKind,
  MatchRecord
} from "./types.js";

export interface SimulationParams {
  arena: string;
  blueprint: {
    kind: MatchKind;
    label: string;
    category: MatchCategory;
    ruleLine: string;
    scoreTarget?: number;
  };
  entrants: Contestant[];
  isLethal: boolean;
  isShowcase: boolean;
  matchIndex: number;
  season: number;
}

export interface SimulationResult {
  broadcast: BroadcastMatch;
  record: MatchRecord;
  injuries: Map<string, Injury>;
  casualties: Map<string, { killerId?: string; cause: string }>;
  winnerIds: Set<string>;
  loserIds: Set<string>;
  rewardLoot: Map<string, LootItem[]>;
  scoreFor: Map<string, number>;
  scoreAgainst: Map<string, number>;
  headlines: string[];
}

export function simulateMatch(params: SimulationParams): SimulationResult {
  if (params.blueprint.category === "combat") {
    return simulateCombatMatch(params);
  }
  return simulateSportMatch(params);
}

function simulateCombatMatch(params: SimulationParams): SimulationResult {
  const events: MatchEvent[] = [];
  const injuries = new Map<string, Injury>();
  const casualties = new Map<string, { killerId?: string; cause: string }>();
  const rewardLoot = new Map<string, LootItem[]>();
  const scoreFor = new Map<string, number>();
  const scoreAgainst = new Map<string, number>();
  let tick = 0;

  while (remainingTeams(params.entrants).length > 1 && tick < 14) {
    tick += 1;
    const actor = chooseCombatActor(params.entrants);
    if (!actor) {
      break;
    }

    const target = chooseCombatTarget(params.entrants, actor.team);
    if (!target) {
      break;
    }

    const blocked = Math.random() < blockChance(target);
    const rawDamage =
      combatPower(actor) * 0.48 +
      randomBetween(1, 5) -
      defensePower(target) * 0.18;
    const damage = Math.max(1, Math.round(rawDamage * (blocked ? 0.65 : 1)));

    target.currentHp = Math.max(0, target.currentHp - damage);

    if (actor.fighter) {
      scoreFor.set(actor.id, (scoreFor.get(actor.id) ?? 0) + damage);
    }
    if (target.fighter) {
      scoreAgainst.set(target.id, (scoreAgainst.get(target.id) ?? 0) + damage);
    }

    events.push({
      tick,
      type: blocked ? "block" : "attack",
      actorId: actor.id,
      targetId: target.id,
      value: damage,
      text: describeCombatEvent(actor, target, damage, blocked)
    });

    if (target.currentHp > 0) {
      continue;
    }

    target.eliminated = true;
    const fatal =
      target.role === "fighter" &&
      params.isLethal &&
      Math.random() < deathChance(actor, target);

    if (fatal && target.fighter) {
      casualties.set(target.id, {
        killerId: actor.fighter?.id,
        cause: `${actor.label} finished ${target.label} in ${params.blueprint.label}.`
      });
      events.push({
        tick,
        type: "death",
        actorId: actor.id,
        targetId: target.id,
        text: `${target.label} is declared permanently dead in ${params.arena}.`
      });

      if (actor.fighter) {
        const spoils = claimLootFromCasualty(target.fighter);
        if (spoils.length > 0) {
          rewardLoot.set(actor.fighter.id, [
            ...(rewardLoot.get(actor.fighter.id) ?? []),
            ...spoils
          ]);
          events.push({
            tick,
            type: "loot",
            actorId: actor.id,
            targetId: target.id,
            text: `${actor.label} strips ${spoils.length} trophy piece${spoils.length === 1 ? "" : "s"} from ${target.label}.`
          });
        }
      }
    } else if (target.fighter) {
      injuries.set(target.id, createInjury("combat", damage));
      events.push({
        tick,
        type: "finish",
        actorId: actor.id,
        targetId: target.id,
        text: `${target.label} is dragged out alive but broken.`
      });
    } else {
      events.push({
        tick,
        type: "finish",
        actorId: actor.id,
        targetId: target.id,
        text: `${target.label} crashes into the dust and the beast hunt swings.`
      });
    }
  }

  const winningTeam = resolveWinningTeam(params.entrants);
  const winners = params.entrants.filter(
    (entrant) => entrant.team === winningTeam && entrant.fighter
  );
  const losers = params.entrants.filter(
    (entrant) => entrant.team !== winningTeam && entrant.fighter
  );

  for (const winner of winners) {
    rewardLoot.set(winner.id, [
      ...(rewardLoot.get(winner.id) ?? []),
      createLoot(params.blueprint.label)
    ]);
  }

  const freakEvent = maybeCreateFreakEvent(params.entrants);
  if (freakEvent) {
    events.push(freakEvent.event);
    if (freakEvent.targetId && freakEvent.injury) {
      injuries.set(freakEvent.targetId, freakEvent.injury);
    }
    if (freakEvent.targetId && freakEvent.casualty) {
      casualties.set(freakEvent.targetId, {
        cause: freakEvent.casualty
      });
    }
  }

  const summaryPrefix = params.isShowcase ? "Main event: " : "";
  const summary = `${summaryPrefix}${labelContestants(winners)} won ${params.blueprint.label} at ${params.arena}.`;
  const scoreLine = buildCombatScoreLine(params.entrants, winningTeam);
  const record = createRecord(params, summary, scoreLine, winners, casualties, rewardLoot);

  return {
    broadcast: createBroadcast(params, summary, scoreLine, winners, events),
    record,
    injuries,
    casualties,
    winnerIds: new Set(winners.map((winner) => winner.id)),
    loserIds: new Set(losers.map((loser) => loser.id)),
    rewardLoot,
    scoreFor,
    scoreAgainst,
    headlines: [
      summary,
      ...record.casualties.map((casualty) => `${casualty} was lost forever.`)
    ]
  };
}

function simulateSportMatch(params: SimulationParams): SimulationResult {
  const events: MatchEvent[] = [];
  const injuries = new Map<string, Injury>();
  const casualties = new Map<string, { killerId?: string; cause: string }>();
  const rewardLoot = new Map<string, LootItem[]>();
  const scoreFor = new Map<string, number>();
  const scoreAgainst = new Map<string, number>();
  const teamScores = new Map<number, number>([
    [0, 0],
    [1, 0]
  ]);
  const targetScore = params.blueprint.scoreTarget ?? 5;
  let tick = 0;

  while ((teamScores.get(0) ?? 0) < targetScore && (teamScores.get(1) ?? 0) < targetScore && tick < 14) {
    tick += 1;
    const actor = chooseSportActor(params.entrants);
    if (!actor) {
      break;
    }

    if (params.blueprint.kind === "relay-race") {
      const stride = Math.round((sportPower(actor) + randomBetween(5, 12)) * 1.6);
      actor.progress = Math.min(100, actor.progress + stride);
      const teamProgress = params.entrants
        .filter((entrant) => entrant.team === actor.team)
        .reduce((total, entrant) => total + entrant.progress, 0);
      teamScores.set(actor.team, Math.min(100, Math.round(teamProgress / 2)));
      events.push({
        tick,
        type: "race",
        actorId: actor.id,
        team: actor.team,
        value: stride,
        text: `${actor.label} rips off a ${stride}-meter segment and opens space on the track.`
      });
    } else {
      const points = Math.random() < 0.35 ? 2 : 1;
      teamScores.set(actor.team, (teamScores.get(actor.team) ?? 0) + points);
      events.push({
        tick,
        type: "score",
        actorId: actor.id,
        team: actor.team,
        value: points,
        text: describeSportEvent(params.blueprint.kind, actor, points)
      });
    }

    if (Math.random() < 0.12) {
      const injured = pickOne(params.entrants.filter((entrant) => entrant.fighter));
      if (injured?.fighter) {
        injuries.set(injured.id, createInjury("sport", randomBetween(2, 5)));
        events.push({
          tick,
          type: "finish",
          actorId: injured.id,
          text: `${injured.label} pulls up lame and heads to the recovery wing.`
        });
      }
    }
  }

  const teamZero = teamScores.get(0) ?? 0;
  const teamOne = teamScores.get(1) ?? 0;
  const winningTeam =
    teamZero === teamOne ? resolveWinningTeam(params.entrants) : teamZero > teamOne ? 0 : 1;
  const losingTeam = winningTeam === 0 ? 1 : 0;

  const winners = params.entrants.filter(
    (entrant) => entrant.team === winningTeam && entrant.fighter
  );
  const losers = params.entrants.filter(
    (entrant) => entrant.team === losingTeam && entrant.fighter
  );

  for (const entrant of params.entrants) {
    if (!entrant.fighter) {
      continue;
    }
    scoreFor.set(
      entrant.id,
      entrant.team === winningTeam ? teamScores.get(winningTeam) ?? 0 : teamScores.get(losingTeam) ?? 0
    );
    scoreAgainst.set(
      entrant.id,
      entrant.team === winningTeam ? teamScores.get(losingTeam) ?? 0 : teamScores.get(winningTeam) ?? 0
    );
  }

  for (const winner of winners) {
    rewardLoot.set(winner.id, [
      ...(rewardLoot.get(winner.id) ?? []),
      createLoot(params.blueprint.label)
    ]);
  }

  const summaryPrefix = params.isShowcase ? "Feature game: " : "";
  const summary = `${summaryPrefix}${labelContestants(winners)} won ${params.blueprint.label} at ${params.arena}.`;
  const scoreLine = `${teamLabel(params.entrants, 0)} ${teamZero} - ${teamOne} ${teamLabel(params.entrants, 1)}`;
  const record = createRecord(params, summary, scoreLine, winners, casualties, rewardLoot);

  return {
    broadcast: createBroadcast(params, summary, scoreLine, winners, events),
    record,
    injuries,
    casualties,
    winnerIds: new Set(winners.map((winner) => winner.id)),
    loserIds: new Set(losers.map((loser) => loser.id)),
    rewardLoot,
    scoreFor,
    scoreAgainst,
    headlines: [summary]
  };
}

function createBroadcast(
  params: SimulationParams,
  summary: string,
  scoreLine: string,
  winners: Contestant[],
  events: MatchEvent[]
): BroadcastMatch {
  return {
    id: uniqueId("match"),
    matchIndex: params.matchIndex,
    season: params.season,
    kind: params.blueprint.kind,
    label: params.blueprint.label,
    category: params.blueprint.category,
    arena: params.arena,
    ruleLine: params.blueprint.ruleLine,
    isLethal: params.isLethal,
    isShowcase: params.isShowcase,
    summary,
    events,
    participants: params.entrants.map(toBroadcastParticipant),
    winnerLabels: winners.map((winner) => winner.label),
    scoreLine,
    durationMs:
      INITIAL_EVENT_DELAY_MS +
      events.length * EVENT_STEP_MS +
      POST_MATCH_HOLD_MS
  };
}

function createRecord(
  params: SimulationParams,
  summary: string,
  scoreLine: string,
  winners: Contestant[],
  casualties: Map<string, { killerId?: string; cause: string }>,
  rewardLoot: Map<string, LootItem[]>
): MatchRecord {
  return {
    id: uniqueId("record"),
    index: params.matchIndex,
    season: params.season,
    label: params.blueprint.label,
    kind: params.blueprint.kind,
    category: params.blueprint.category,
    arena: params.arena,
    isLethal: params.isLethal,
    isShowcase: params.isShowcase,
    participantLabels: params.entrants.map((entrant) => entrant.label),
    winnerLabels: winners.map((winner) => winner.label),
    scoreLine,
    summary,
    casualties: [...casualties.keys()].map((id) => lookupLabel(params.entrants, id)),
    lootTransfers: summarizeLootTransfers(rewardLoot, params.entrants)
  };
}

function remainingTeams(entrants: Contestant[]): number[] {
  return [
    ...new Set(
      entrants.filter((entrant) => !entrant.eliminated).map((entrant) => entrant.team)
    )
  ];
}

function chooseCombatActor(entrants: Contestant[]): Contestant | undefined {
  return weightedChoice(
    entrants.filter((entrant) => !entrant.eliminated),
    (entrant) => entrant.attributes.speed + entrant.attributes.instinct
  );
}

function chooseCombatTarget(entrants: Contestant[], actorTeam: number): Contestant | undefined {
  return weightedChoice(
    entrants.filter((entrant) => !entrant.eliminated && entrant.team !== actorTeam),
    (entrant) => entrant.currentHp + entrant.attributes.grit
  );
}

function chooseSportActor(entrants: Contestant[]): Contestant | undefined {
  return weightedChoice(entrants, (entrant) => sportPower(entrant));
}

function combatPower(contestant: Contestant): number {
  const rangedStyle =
    contestant.weapon.includes("bow") || contestant.weapon.includes("pistols");
  const aggressionBoost =
    contestant.temperament === "aggressive" || contestant.temperament === "predator" ? 2 : 0;
  return (
    contestant.attributes.power * 1.4 +
    contestant.attributes.grit * 1.1 +
    contestant.attributes.instinct +
    contestant.attributes.flair * 0.5 +
    contestant.attributes.aim * (rangedStyle ? 1 : 0.4) +
    aggressionBoost
  );
}

function defensePower(contestant: Contestant): number {
  const shieldBoost =
    contestant.shield === "none" ? 0 : contestant.shield === "buckler" ? 1.5 : 2.5;
  const guardianBoost = contestant.temperament === "guardian" ? 1.5 : 0;
  return contestant.attributes.grit * 1.25 + contestant.attributes.instinct * 0.8 + shieldBoost + guardianBoost;
}

function sportPower(contestant: Contestant): number {
  const playmakerBoost = contestant.temperament === "playmaker" ? 2 : 0;
  return (
    contestant.attributes.speed * 1.3 +
    contestant.attributes.teamwork * 1.15 +
    contestant.attributes.instinct +
    contestant.attributes.flair * 0.65 +
    playmakerBoost
  );
}

function blockChance(contestant: Contestant): number {
  const base = 0.18 + contestant.attributes.instinct * 0.01;
  return clamp(base + (contestant.shield === "none" ? 0 : 0.08), 0.12, 0.5);
}

function deathChance(actor: Contestant, target: Contestant): number {
  return clamp(
    0.18 +
      actor.attributes.power * 0.01 +
      actor.attributes.flair * 0.005 -
      target.attributes.grit * 0.004,
    0.08,
    0.45
  );
}

function createInjury(category: MatchCategory, intensity: number): Injury {
  const severity =
    intensity >= 8 ? "critical" : intensity >= 4 ? "major" : "minor";
  const names =
    category === "combat"
      ? ["fractured ribs", "concussion", "ligament tear", "broken hand"]
      : ["hamstring pull", "rolled ankle", "shoulder strain", "deep bruise"];

  return {
    id: uniqueId("injury"),
    name: pickOne(names),
    severity,
    matchesOut:
      severity === "critical" ? randomBetween(4, 7) : severity === "major" ? randomBetween(2, 4) : 1,
    note: category === "combat" ? "Damage from a combat event." : "Picked up during a sport event."
  };
}

function maybeCreateFreakEvent(entrants: Contestant[]): {
  event: MatchEvent;
  injury?: Injury;
  casualty?: string;
  targetId?: string;
} | null {
  if (Math.random() > 0.08) {
    return null;
  }

  const target = pickOne(entrants.filter((entrant) => entrant.fighter));
  if (!target?.fighter) {
    return null;
  }

  const label = pickOne([
    "A sponsor drone crashes through the smoke and clips the sideline.",
    "A pyrotechnic rack goes early and showers the tunnel in sparks.",
    "The crowd barrier pops and turns the exit into chaos."
  ]);

  if (Math.random() < 0.14) {
    return {
      event: {
        tick: 99,
        type: "hazard",
        actorId: target.id,
        text: `${label} ${target.label} takes the worst of it.`
      },
      casualty: `${target.label} died in a freak post-match event.`,
      targetId: target.id
    };
  }

  return {
    event: {
      tick: 99,
      type: "hazard",
      actorId: target.id,
      text: `${label} ${target.label} will miss a few bookings.`
    },
    injury: createInjury("sport", 5),
    targetId: target.id
  };
}

function resolveWinningTeam(entrants: Contestant[]): number {
  const liveTeams = remainingTeams(entrants);
  if (liveTeams.length === 1) {
    return liveTeams[0];
  }

  const totals = new Map<number, number>();
  for (const entrant of entrants) {
    totals.set(entrant.team, (totals.get(entrant.team) ?? 0) + entrant.currentHp);
  }

  return [...totals.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 0;
}

function buildCombatScoreLine(entrants: Contestant[], winningTeam: number): string {
  const surviving = entrants.filter((entrant) => !entrant.eliminated);
  const winnersLeft = surviving.filter((entrant) => entrant.team === winningTeam).length;
  const losersLeft = surviving.filter((entrant) => entrant.team !== winningTeam).length;
  return `${teamLabel(entrants, winningTeam)} survivors: ${winnersLeft} | opposition survivors: ${losersLeft}`;
}

function teamLabel(entrants: Contestant[], team: number): string {
  const labels = entrants
    .filter((entrant) => entrant.team === team)
    .map((entrant) => entrant.label.split(" ")[0]);
  return labels.join("/") || `Team ${team + 1}`;
}

function labelContestants(contestants: Contestant[]): string {
  if (contestants.length === 0) {
    return "No one";
  }
  if (contestants.length === 1) {
    return contestants[0].label;
  }
  return contestants.map((contestant) => contestant.label).join(", ");
}

function describeCombatEvent(
  actor: Contestant,
  target: Contestant,
  damage: number,
  blocked: boolean
): string {
  if (blocked) {
    return `${target.label} partially absorbs ${actor.label}'s ${actor.style} burst for ${damage}.`;
  }

  const verbs = ["clips", "batters", "drops", "snaps", "whips", "blasts"];
  return `${actor.label} ${pickOne(verbs)} ${target.label} for ${damage} using ${actor.weapon}.`;
}

function describeSportEvent(kind: MatchKind, actor: Contestant, points: number): string {
  if (kind === "streetball") {
    return `${actor.label} splashes ${points === 2 ? "a two-pointer" : "a dagger"} through traffic.`;
  }
  if (kind === "dodgeball") {
    return `${actor.label} tags a rival clean and hangs ${points} point${points === 1 ? "" : "s"}.`;
  }
  return `${actor.label} flips momentum for ${points} point${points === 1 ? "" : "s"}.`;
}

function summarizeLootTransfers(rewardLoot: Map<string, LootItem[]>, entrants: Contestant[]): string[] {
  return [...rewardLoot.entries()]
    .map(([fighterId, loot]) => `${lookupLabel(entrants, fighterId)} collected ${loot.map((item) => item.name).join(", ")}.`)
    .slice(0, 6);
}

function lookupLabel(entrants: Contestant[], contestantId: string): string {
  return entrants.find((entrant) => entrant.id === contestantId)?.label ?? contestantId;
}

function toBroadcastParticipant(contestant: Contestant): BroadcastParticipant {
  return {
    id: contestant.id,
    label: contestant.label,
    team: contestant.team,
    color: contestant.color,
    role: contestant.role,
    style: contestant.style,
    weapon: contestant.weapon,
    shield: contestant.shield,
    maxHp: contestant.maxHp
  };
}
