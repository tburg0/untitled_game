import { POST_MATCH_HOLD_MS } from "./broadcastTiming.js";
import type {
  LiveCombatProjectileState,
  LiveCombatState
} from "./api.js";
import type { PreparedMatch } from "./engine.js";
import { claimLootFromCasualty, createLoot } from "./factories.js";
import { clamp, pickOne, randomBetween, uniqueId } from "./helpers.js";
import type { SimulationResult } from "./simulation.js";
import type {
  BroadcastMatch,
  BroadcastParticipant,
  Contestant,
  Injury,
  LootItem,
  MatchEvent,
  MatchRecord
} from "./types.js";

export const REALTIME_COMBAT_TICK_MS = 80;
export const REALTIME_COMBAT_MAX_MS = 32000;
const WORLD_WIDTH = 516;
const WORLD_HEIGHT = 260;
const EVENT_WINDOW = 6;

interface CombatantState {
  contestant: Contestant;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  facing: number;
  hp: number;
  cooldownMs: number;
  strafeSeed: number;
  damageDealt: number;
  damageTaken: number;
  alive: boolean;
}

interface ProjectileState {
  id: string;
  ownerId: string;
  team: number;
  kind: LiveCombatProjectileState["kind"];
  color: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  ttlMs: number;
  damage: number;
  knockback: number;
}

interface WeaponTuning {
  kind: LiveCombatProjectileState["kind"] | "blade" | "heavy" | "grapple" | "beast";
  range: number;
  projectile: boolean;
  cooldownMs: number;
  damageBase: number;
  knockback: number;
  speedBonus: number;
  projectileSpeed?: number;
  radius: number;
  color: number;
  projectileRadius?: number;
}

export class RealtimeCombatMatch {
  readonly tickMs = REALTIME_COMBAT_TICK_MS;
  readonly maxDurationMs = REALTIME_COMBAT_MAX_MS;

  private readonly bodies: CombatantState[];
  private readonly participants: BroadcastParticipant[];
  private readonly broadcastId = uniqueId("match");
  private readonly events: MatchEvent[] = [];
  private readonly injuries = new Map<string, Injury>();
  private readonly casualties = new Map<string, { killerId?: string; cause: string }>();
  private readonly rewardLoot = new Map<string, LootItem[]>();
  private readonly scoreFor = new Map<string, number>();
  private readonly scoreAgainst = new Map<string, number>();
  private readonly projectiles: ProjectileState[] = [];
  private tick = 0;
  private elapsedMs = 0;
  private finished = false;
  private finalResult?: SimulationResult;

  constructor(private readonly prepared: PreparedMatch) {
    this.participants = prepared.entrants.map(toBroadcastParticipant);
    this.bodies = createBodies(prepared.entrants);
  }

  step(): {
    finished: boolean;
    live: LiveCombatState;
    broadcast: BroadcastMatch;
    result?: SimulationResult;
  } {
    if (!this.finished) {
      this.tick += 1;
      this.elapsedMs += this.tickMs;
      this.runAiStep();
      this.integrateBodies();
      this.integrateProjectiles();
      this.resolveBodyCollisions();

      if (this.shouldFinish()) {
        this.finished = true;
        this.finalResult = this.buildResult();
      }
    }

    return {
      finished: this.finished,
      live: this.getLiveState(),
      broadcast: this.getLiveBroadcast(),
      result: this.finalResult
    };
  }

  getLiveState(): LiveCombatState {
    const fighters = this.bodies.map((body) => ({
      id: body.contestant.id,
      label: body.contestant.label,
      team: body.contestant.team,
      role: body.contestant.role,
      color: body.contestant.color,
      weapon: body.contestant.weapon,
      shield: body.contestant.shield,
      style: body.contestant.style,
      x: round(body.x),
      y: round(body.y),
      vx: round(body.vx),
      vy: round(body.vy),
      radius: body.radius,
      facing: body.facing,
      maxHp: body.contestant.maxHp,
      currentHp: Math.max(0, Math.round(body.hp)),
      isAlive: body.alive
    }));

    const projectiles = this.projectiles.map((projectile) => ({
      id: projectile.id,
      ownerId: projectile.ownerId,
      team: projectile.team,
      kind: projectile.kind,
      x: round(projectile.x),
      y: round(projectile.y),
      vx: round(projectile.vx),
      vy: round(projectile.vy),
      radius: projectile.radius,
      color: projectile.color
    }));

    return {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      tick: this.tick,
      elapsedMs: this.elapsedMs,
      fighters,
      projectiles,
      recentEvents: this.events.slice(-EVENT_WINDOW),
      alphaAlive: fighters.filter((fighter) => fighter.team === 0 && fighter.isAlive).length,
      omegaAlive: fighters.filter((fighter) => fighter.team === 1 && fighter.isAlive).length
    };
  }

  getLiveBroadcast(): BroadcastMatch {
    const winnerLabels = this.finalResult?.broadcast.winnerLabels ?? [];
    return {
      id: this.broadcastId,
      matchIndex: this.prepared.matchIndex,
      season: this.prepared.season,
      kind: this.prepared.blueprint.kind,
      label: this.prepared.blueprint.label,
      category: this.prepared.blueprint.category,
      arena: this.prepared.arena,
      ruleLine: this.prepared.blueprint.ruleLine,
      isLethal: this.prepared.isLethal,
      isShowcase: this.prepared.isShowcase,
      summary: this.finalResult?.broadcast.summary ?? this.buildLiveSummary(),
      events: this.finished ? this.events : [],
      participants: this.participants,
      winnerLabels,
      scoreLine: this.buildScoreLine(),
      durationMs: this.finished ? this.finalResult?.broadcast.durationMs ?? this.elapsedMs : this.maxDurationMs
    };
  }

  private runAiStep(): void {
    for (const body of this.bodies) {
      if (!body.alive) {
        continue;
      }

      body.cooldownMs = Math.max(0, body.cooldownMs - this.tickMs);
      const target = this.pickTarget(body);
      if (!target) {
        continue;
      }

      const tuning = resolveWeaponTuning(body.contestant);
      const dx = target.x - body.x;
      const dy = target.y - body.y;
      const distance = Math.hypot(dx, dy) || 1;
      const dirX = dx / distance;
      const dirY = dy / distance;
      body.facing = dirX >= 0 ? 1 : -1;

      const moveSpeed = 58 + body.contestant.attributes.speed * 8 + tuning.speedBonus;
      const idealDistance = tuning.projectile ? tuning.range * 0.86 : tuning.range * 0.7;
      let accelX = 0;
      let accelY = 0;

      if (distance > idealDistance + 6) {
        accelX += dirX * moveSpeed;
        accelY += dirY * moveSpeed;
      } else if (distance < Math.max(18, idealDistance - 16)) {
        accelX -= dirX * moveSpeed * 0.72;
        accelY -= dirY * moveSpeed * 0.72;
      }

      const strafePhase = (this.tick + body.strafeSeed) * 0.2;
      accelY += Math.sin(strafePhase) * (tuning.projectile ? 20 : 12);
      accelX += Math.cos(strafePhase * 0.8) * 8;

      for (const other of this.bodies) {
        if (other === body || !other.alive) {
          continue;
        }
        const repelX = body.x - other.x;
        const repelY = body.y - other.y;
        const repelDistance = Math.hypot(repelX, repelY) || 1;
        const minDistance = body.radius + other.radius + 10;
        if (repelDistance >= minDistance) {
          continue;
        }
        const push = (minDistance - repelDistance) / minDistance;
        accelX += (repelX / repelDistance) * push * 95;
        accelY += (repelY / repelDistance) * push * 95;
      }

      const dt = this.tickMs / 1000;
      body.vx = clamp((body.vx + accelX * dt) * 0.86, -moveSpeed, moveSpeed);
      body.vy = clamp((body.vy + accelY * dt) * 0.86, -moveSpeed, moveSpeed);

      if (body.cooldownMs <= 0 && distance <= tuning.range + target.radius + 8) {
        this.performAttack(body, target, tuning, dirX, dirY, distance);
      }
    }
  }

  private integrateBodies(): void {
    const dt = this.tickMs / 1000;
    for (const body of this.bodies) {
      if (!body.alive) {
        body.vx *= 0.82;
        body.vy *= 0.82;
      }

      body.x = clamp(body.x + body.vx * dt, body.radius, WORLD_WIDTH - body.radius);
      body.y = clamp(body.y + body.vy * dt, body.radius, WORLD_HEIGHT - body.radius);

      if (body.x <= body.radius || body.x >= WORLD_WIDTH - body.radius) {
        body.vx *= -0.22;
      }
      if (body.y <= body.radius || body.y >= WORLD_HEIGHT - body.radius) {
        body.vy *= -0.22;
      }
    }
  }

  private integrateProjectiles(): void {
    const dt = this.tickMs / 1000;

    for (let index = this.projectiles.length - 1; index >= 0; index -= 1) {
      const projectile = this.projectiles[index];
      projectile.x += projectile.vx * dt;
      projectile.y += projectile.vy * dt;
      projectile.ttlMs -= this.tickMs;

      if (
        projectile.ttlMs <= 0 ||
        projectile.x < -10 ||
        projectile.x > WORLD_WIDTH + 10 ||
        projectile.y < -10 ||
        projectile.y > WORLD_HEIGHT + 10
      ) {
        this.projectiles.splice(index, 1);
        continue;
      }

      const target = this.bodies.find(
        (body) =>
          body.alive &&
          body.contestant.team !== projectile.team &&
          distanceBetween(projectile.x, projectile.y, body.x, body.y) <=
            projectile.radius + body.radius
      );

      if (!target) {
        continue;
      }

      const owner = this.bodies.find((body) => body.contestant.id === projectile.ownerId);
      const blocked = Math.random() < defenseChance(target.contestant, projectile.kind === "chain");
      const damage = Math.max(
        1,
        Math.round(projectile.damage * (blocked ? 0.55 : 1))
      );

      this.applyDamage(owner, target, damage, blocked, projectile.knockback, projectile.kind);
      this.projectiles.splice(index, 1);
    }
  }

  private resolveBodyCollisions(): void {
    for (let leftIndex = 0; leftIndex < this.bodies.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < this.bodies.length; rightIndex += 1) {
        const left = this.bodies[leftIndex];
        const right = this.bodies[rightIndex];
        const dx = right.x - left.x;
        const dy = right.y - left.y;
        const distance = Math.hypot(dx, dy) || 1;
        const minDistance = left.radius + right.radius;
        if (distance >= minDistance) {
          continue;
        }

        const overlap = (minDistance - distance) / 2;
        const normalX = dx / distance;
        const normalY = dy / distance;

        left.x -= normalX * overlap;
        left.y -= normalY * overlap;
        right.x += normalX * overlap;
        right.y += normalY * overlap;
        left.vx -= normalX * 8;
        left.vy -= normalY * 8;
        right.vx += normalX * 8;
        right.vy += normalY * 8;
      }
    }
  }

  private performAttack(
    actor: CombatantState,
    target: CombatantState,
    tuning: WeaponTuning,
    dirX: number,
    dirY: number,
    distance: number
  ): void {
    actor.cooldownMs = tuning.cooldownMs + randomBetween(-60, 80);

    if (tuning.projectile && tuning.projectileSpeed) {
      this.projectiles.push({
        id: uniqueId("projectile"),
        ownerId: actor.contestant.id,
        team: actor.contestant.team,
        kind: tuning.kind as LiveCombatProjectileState["kind"],
        color: tuning.color,
        x: actor.x + dirX * (actor.radius + 4),
        y: actor.y + dirY * 10,
        vx: dirX * tuning.projectileSpeed + actor.vx * 0.3,
        vy: dirY * tuning.projectileSpeed + actor.vy * 0.3,
        radius: tuning.projectileRadius ?? 4,
        ttlMs: 1500,
        damage: tuning.damageBase + actor.contestant.attributes.aim * 0.7,
        knockback: tuning.knockback
      });

      this.events.push({
        tick: this.tick,
        type: "attack",
        actorId: actor.contestant.id,
        targetId: target.contestant.id,
        value: Math.max(1, Math.round(tuning.damageBase)),
        text: `${actor.contestant.label} fires ${actor.contestant.weapon} at ${target.contestant.label}.`
      });
      return;
    }

    const blocked = Math.random() < defenseChance(target.contestant, false);
    const rangePenalty = distance > tuning.range ? 0.72 : 1;
    const damage = Math.max(
      1,
      Math.round(
        (tuning.damageBase +
          actor.contestant.attributes.power * 0.82 +
          actor.contestant.attributes.instinct * 0.34 -
          target.contestant.attributes.grit * 0.18 +
          randomBetween(-2, 4)) *
          rangePenalty *
          (blocked ? 0.55 : 1)
      )
    );

    actor.vx += dirX * 12;
    actor.vy += dirY * 8;
    this.applyDamage(actor, target, damage, blocked, tuning.knockback, tuning.kind);
  }

  private applyDamage(
    actor: CombatantState | undefined,
    target: CombatantState,
    damage: number,
    blocked: boolean,
    knockback: number,
    attackKind: WeaponTuning["kind"]
  ): void {
    target.hp = Math.max(0, target.hp - damage);
    target.damageTaken += damage;
    if (target.contestant.fighter) {
      this.scoreAgainst.set(
        target.contestant.id,
        (this.scoreAgainst.get(target.contestant.id) ?? 0) + damage
      );
    }

    if (actor?.contestant.fighter) {
      actor.damageDealt += damage;
      this.scoreFor.set(
        actor.contestant.id,
        (this.scoreFor.get(actor.contestant.id) ?? 0) + damage
      );
    }

    const attackEvent: MatchEvent = {
      tick: this.tick,
      type: blocked ? "block" : "attack",
      actorId: actor?.contestant.id,
      targetId: target.contestant.id,
      value: damage,
      text: blocked
        ? `${target.contestant.label} checks ${actor?.contestant.label ?? "the strike"} and only gives up ${damage}.`
        : `${actor?.contestant.label ?? "The arena"} cracks ${target.contestant.label} for ${damage} with ${actor?.contestant.weapon ?? attackKind}.`
    };
    this.events.push(attackEvent);

    const attackerX = actor?.x ?? target.x;
    const attackerY = actor?.y ?? target.y;
    const dx = target.x - attackerX;
    const dy = target.y - attackerY;
    const distance = Math.hypot(dx, dy) || 1;
    target.vx += (dx / distance) * knockback;
    target.vy += (dy / distance) * knockback * 0.72;

    if (target.hp > 0) {
      return;
    }

    target.alive = false;
    target.contestant.eliminated = true;

    if (!target.contestant.fighter) {
      this.events.push({
        tick: this.tick,
        type: "finish",
        actorId: actor?.contestant.id,
        targetId: target.contestant.id,
        text: `${target.contestant.label} slams into the dust and the hunt turns.`
      });
      return;
    }

    const fatal =
      this.prepared.isLethal &&
      target.contestant.role === "fighter" &&
      Math.random() < fatalityChance(actor?.contestant, target.contestant);

    if (fatal) {
      this.casualties.set(target.contestant.id, {
        killerId: actor?.contestant.fighter?.id,
        cause: `${actor?.contestant.label ?? "The arena"} finished ${target.contestant.label} in ${this.prepared.blueprint.label}.`
      });
      this.events.push({
        tick: this.tick,
        type: "death",
        actorId: actor?.contestant.id,
        targetId: target.contestant.id,
        text: `${target.contestant.label} is declared permanently dead in ${this.prepared.arena}.`
      });

      if (actor?.contestant.fighter) {
        const spoils = claimLootFromCasualty(target.contestant.fighter);
        if (spoils.length > 0) {
          this.rewardLoot.set(actor.contestant.id, [
            ...(this.rewardLoot.get(actor.contestant.id) ?? []),
            ...spoils
          ]);
          this.events.push({
            tick: this.tick,
            type: "loot",
            actorId: actor.contestant.id,
            targetId: target.contestant.id,
            text: `${actor.contestant.label} claims ${spoils.length} loot piece${spoils.length === 1 ? "" : "s"} from ${target.contestant.label}.`
          });
        }
      }
      return;
    }

    this.injuries.set(target.contestant.id, createCombatInjury(damage));
    this.events.push({
      tick: this.tick,
      type: "finish",
      actorId: actor?.contestant.id,
      targetId: target.contestant.id,
      text: `${target.contestant.label} is dragged out alive but broken.`
    });
  }

  private pickTarget(actor: CombatantState): CombatantState | undefined {
    let bestTarget: CombatantState | undefined;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const target of this.bodies) {
      if (!target.alive || target.contestant.team === actor.contestant.team) {
        continue;
      }

      const distance = distanceBetween(actor.x, actor.y, target.x, target.y);
      const woundedBias = target.hp < target.contestant.maxHp * 0.45 ? -24 : 0;
      const score = distance + woundedBias + target.radius;
      if (score < bestScore) {
        bestScore = score;
        bestTarget = target;
      }
    }

    return bestTarget;
  }

  private shouldFinish(): boolean {
    const activeTeams = new Set(
      this.bodies.filter((body) => body.alive).map((body) => body.contestant.team)
    );
    return activeTeams.size <= 1 || this.elapsedMs >= this.maxDurationMs;
  }

  private buildResult(): SimulationResult {
    const winningTeam = resolveWinningTeam(this.bodies);
    const winners = this.prepared.entrants.filter(
      (entrant) => entrant.team === winningTeam && entrant.fighter
    );
    const losers = this.prepared.entrants.filter(
      (entrant) => entrant.team !== winningTeam && entrant.fighter
    );

    for (const winner of winners) {
      this.rewardLoot.set(winner.id, [
        ...(this.rewardLoot.get(winner.id) ?? []),
        createLoot(this.prepared.blueprint.label)
      ]);
    }

    const summaryPrefix = this.prepared.isShowcase ? "Main event: " : "";
    const summary = `${summaryPrefix}${labelContestants(winners)} won ${this.prepared.blueprint.label} at ${this.prepared.arena}.`;
    const scoreLine = this.buildScoreLine();
    const record = this.createRecord(summary, scoreLine, winners);
    const broadcast: BroadcastMatch = {
      id: this.broadcastId,
      matchIndex: this.prepared.matchIndex,
      season: this.prepared.season,
      kind: this.prepared.blueprint.kind,
      label: this.prepared.blueprint.label,
      category: this.prepared.blueprint.category,
      arena: this.prepared.arena,
      ruleLine: this.prepared.blueprint.ruleLine,
      isLethal: this.prepared.isLethal,
      isShowcase: this.prepared.isShowcase,
      summary,
      events: [...this.events],
      participants: this.participants,
      winnerLabels: winners.map((winner) => winner.label),
      scoreLine,
      durationMs: this.elapsedMs + POST_MATCH_HOLD_MS
    };

    return {
      broadcast,
      record,
      injuries: this.injuries,
      casualties: this.casualties,
      winnerIds: new Set(winners.map((winner) => winner.id)),
      loserIds: new Set(losers.map((loser) => loser.id)),
      rewardLoot: this.rewardLoot,
      scoreFor: this.scoreFor,
      scoreAgainst: this.scoreAgainst,
      headlines: [
        summary,
        ...record.casualties.map((casualty) => `${casualty} was lost forever.`)
      ]
    };
  }

  private buildScoreLine(): string {
    const alphaAlive = this.bodies.filter(
      (body) => body.alive && body.contestant.team === 0
    ).length;
    const omegaAlive = this.bodies.filter(
      (body) => body.alive && body.contestant.team === 1
    ).length;
    return `Alpha ${alphaAlive} - ${omegaAlive} Omega survivors`;
  }

  private buildLiveSummary(): string {
    const alphaAlive = this.bodies.filter(
      (body) => body.alive && body.contestant.team === 0
    ).length;
    const omegaAlive = this.bodies.filter(
      (body) => body.alive && body.contestant.team === 1
    ).length;
    const latestCall =
      this.events[this.events.length - 1]?.text ??
      `${this.prepared.blueprint.label} is live at ${this.prepared.arena}.`;
    return `${latestCall} Alpha ${alphaAlive} / Omega ${omegaAlive} still moving.`;
  }

  private createRecord(
    summary: string,
    scoreLine: string,
    winners: Contestant[]
  ): MatchRecord {
    return {
      id: uniqueId("record"),
      index: this.prepared.matchIndex,
      season: this.prepared.season,
      label: this.prepared.blueprint.label,
      kind: this.prepared.blueprint.kind,
      category: this.prepared.blueprint.category,
      arena: this.prepared.arena,
      isLethal: this.prepared.isLethal,
      isShowcase: this.prepared.isShowcase,
      participantLabels: this.prepared.entrants.map((entrant) => entrant.label),
      winnerLabels: winners.map((winner) => winner.label),
      scoreLine,
      summary,
      casualties: [...this.casualties.keys()].map(
        (id) => this.prepared.entrants.find((entrant) => entrant.id === id)?.label ?? id
      ),
      lootTransfers: [...this.rewardLoot.entries()]
        .map(([fighterId, loot]) => {
          const label =
            this.prepared.entrants.find((entrant) => entrant.id === fighterId)?.label ?? fighterId;
          return `${label} collected ${loot.map((item) => item.name).join(", ")}.`;
        })
        .slice(0, 6)
    };
  }
}

function createBodies(entrants: Contestant[]): CombatantState[] {
  const grouped = new Map<number, Contestant[]>();
  entrants.forEach((entrant) => {
    grouped.set(entrant.team, [...(grouped.get(entrant.team) ?? []), entrant]);
  });

  return entrants.map((entrant, index) => {
    const teamGroup = grouped.get(entrant.team) ?? [entrant];
    const teamIndex = teamGroup.findIndex((candidate) => candidate.id === entrant.id);
    const laneSpacing = WORLD_HEIGHT / (teamGroup.length + 1);
    const y = laneSpacing * (teamIndex + 1);
    const x = entrant.team === 0 ? 96 : WORLD_WIDTH - 96;
    const tuning = resolveWeaponTuning(entrant);
    return {
      contestant: { ...entrant },
      x,
      y,
      vx: 0,
      vy: 0,
      radius: tuning.radius,
      facing: entrant.team === 0 ? 1 : -1,
      hp: entrant.maxHp,
      cooldownMs: randomBetween(120, 520),
      strafeSeed: index * 13 + entrant.team * 17,
      damageDealt: 0,
      damageTaken: 0,
      alive: true
    };
  });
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

function resolveWeaponTuning(contestant: Contestant): WeaponTuning {
  if (contestant.role === "beast") {
    return {
      kind: "beast",
      range: 30,
      projectile: false,
      cooldownMs: 520,
      damageBase: 8,
      knockback: 34,
      speedBonus: 20,
      radius: 22,
      color: 0xff4a86
    };
  }

  if (contestant.weapon.includes("pistols")) {
    return {
      kind: "bullet",
      range: 160,
      projectile: true,
      cooldownMs: 480,
      damageBase: 5,
      knockback: 18,
      speedBonus: 4,
      projectileSpeed: 260,
      radius: 14,
      color: 0xfff1a8,
      projectileRadius: 3
    };
  }

  if (contestant.weapon.includes("bow")) {
    return {
      kind: "arrow",
      range: 180,
      projectile: true,
      cooldownMs: 700,
      damageBase: 7,
      knockback: 22,
      speedBonus: 2,
      projectileSpeed: 210,
      radius: 14,
      color: 0xa0ffea,
      projectileRadius: 4
    };
  }

  if (contestant.weapon.includes("spear")) {
    return {
      kind: "spear",
      range: 52,
      projectile: false,
      cooldownMs: 620,
      damageBase: 7,
      knockback: 28,
      speedBonus: 6,
      radius: 14,
      color: 0x8dc3ff
    };
  }

  if (contestant.weapon.includes("chain")) {
    return {
      kind: "chain",
      range: 74,
      projectile: true,
      cooldownMs: 760,
      damageBase: 6,
      knockback: 24,
      speedBonus: 4,
      projectileSpeed: 190,
      radius: 14,
      color: 0xe0c3ff,
      projectileRadius: 5
    };
  }

  if (
    contestant.weapon.includes("hammer") ||
    contestant.weapon.includes("mace") ||
    contestant.weapon.includes("baton")
  ) {
    return {
      kind: "heavy",
      range: 34,
      projectile: false,
      cooldownMs: 760,
      damageBase: 9,
      knockback: 42,
      speedBonus: -6,
      radius: 15,
      color: 0xffb47a
    };
  }

  if (
    contestant.style.includes("mma") ||
    contestant.style.includes("wrestling") ||
    contestant.style.includes("grappling")
  ) {
    return {
      kind: "grapple",
      range: 26,
      projectile: false,
      cooldownMs: 560,
      damageBase: 6,
      knockback: 30,
      speedBonus: 10,
      radius: 14,
      color: 0x7dffca
    };
  }

  return {
    kind: "blade",
    range: 32,
    projectile: false,
    cooldownMs: 520,
    damageBase: 7,
    knockback: 26,
    speedBonus: 8,
    radius: 14,
    color: 0xfff1d0
  };
}

function resolveWinningTeam(bodies: CombatantState[]): number {
  const aliveTeams = [...new Set(bodies.filter((body) => body.alive).map((body) => body.contestant.team))];
  if (aliveTeams.length === 1) {
    return aliveTeams[0];
  }

  const totals = new Map<number, number>();
  for (const body of bodies) {
    totals.set(
      body.contestant.team,
      (totals.get(body.contestant.team) ?? 0) + Math.max(0, body.hp)
    );
  }

  return [...totals.entries()].sort((left, right) => right[1] - left[1])[0]?.[0] ?? 0;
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

function distanceBetween(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function defenseChance(contestant: Contestant, chainThreat: boolean): number {
  const shieldBoost =
    contestant.shield === "none" ? 0 : contestant.shield === "buckler" ? 0.05 : 0.09;
  const instinctBoost = contestant.attributes.instinct * 0.01;
  return clamp(0.12 + shieldBoost + instinctBoost - (chainThreat ? 0.03 : 0), 0.1, 0.48);
}

function fatalityChance(
  actor: Contestant | undefined,
  target: Contestant
): number {
  return clamp(
    0.14 +
      (actor?.attributes.power ?? 7) * 0.012 +
      (actor?.attributes.flair ?? 6) * 0.005 -
      target.attributes.grit * 0.004,
    0.08,
    0.46
  );
}

function createCombatInjury(intensity: number): Injury {
  const severity =
    intensity >= 11 ? "critical" : intensity >= 7 ? "major" : "minor";
  return {
    id: uniqueId("injury"),
    name: pickOne(["fractured ribs", "concussion", "broken hand", "ligament tear"]),
    severity,
    matchesOut:
      severity === "critical" ? randomBetween(4, 7) : severity === "major" ? randomBetween(2, 4) : 1,
    note: "Picked up during a live combat sim."
  };
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
