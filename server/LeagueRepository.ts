import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LiveBroadcastState } from "../src/game/simulation/api.js";
import type { LeagueState } from "../src/game/simulation/types.js";

export class LeagueRepository {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    mkdirSync(dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.initSchema();
  }

  loadState(): LeagueState | null {
    const row = this.db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get("state_json") as { value: string } | undefined;
    if (!row) {
      return null;
    }

    return JSON.parse(row.value) as LeagueState;
  }

  loadLive(): LiveBroadcastState | null {
    const liveMeta = this.db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get("live_json") as { value: string } | undefined;
    if (liveMeta) {
      return JSON.parse(liveMeta.value) as LiveBroadcastState;
    }

    const row = this.db
      .prepare(
        `
          SELECT broadcast_json, started_at, match_ends_at, next_match_at
          FROM live_runtime
          WHERE id = 1
        `
      )
      .get() as
      | {
          broadcast_json: string;
          started_at: string;
          match_ends_at: string;
          next_match_at: string;
        }
      | undefined;

    if (!row) {
      return null;
    }

    const now = Date.now();
    const matchEndsAt = new Date(row.match_ends_at).getTime();
    return {
      broadcast: JSON.parse(row.broadcast_json),
      startedAt: row.started_at,
      matchEndsAt: row.match_ends_at,
      nextMatchAt: row.next_match_at,
      status: now < matchEndsAt ? "live" : "intermission",
      realtime: false
    };
  }

  saveState(state: LeagueState): void {
    this.withTransaction(() => {
      this.upsertMeta("state_json", JSON.stringify(state));
      this.upsertMeta("updated_at", new Date().toISOString());
      this.syncStructuredState(state);
    });
  }

  saveSnapshot(state: LeagueState, live: LiveBroadcastState): void {
    this.withTransaction(() => {
      this.upsertMeta("state_json", JSON.stringify(state));
      this.upsertMeta("live_json", JSON.stringify(live));
      this.upsertMeta("updated_at", new Date().toISOString());
      this.syncStructuredState(state);
      this.db
        .prepare(
          `
            INSERT INTO live_runtime (id, broadcast_json, started_at, match_ends_at, next_match_at)
            VALUES (1, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              broadcast_json = excluded.broadcast_json,
              started_at = excluded.started_at,
              match_ends_at = excluded.match_ends_at,
              next_match_at = excluded.next_match_at
          `
        )
        .run(
          JSON.stringify(live.broadcast),
          live.startedAt,
          live.matchEndsAt,
          live.nextMatchAt
        );
    });
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fighters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        epithet TEXT NOT NULL,
        origin TEXT NOT NULL,
        archetype TEXT NOT NULL,
        hometown TEXT NOT NULL,
        personality TEXT NOT NULL,
        temperament TEXT NOT NULL,
        preferred_sport TEXT NOT NULL,
        style TEXT NOT NULL,
        weapon TEXT NOT NULL,
        shield TEXT NOT NULL,
        signature_move TEXT NOT NULL,
        quirk TEXT NOT NULL,
        bio TEXT NOT NULL,
        traits_json TEXT NOT NULL,
        attributes_json TEXT NOT NULL,
        injuries_json TEXT NOT NULL,
        is_alive INTEGER NOT NULL,
        created_at_match INTEGER NOT NULL,
        legend_score INTEGER NOT NULL,
        stats_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS fighter_loot (
        id TEXT PRIMARY KEY,
        fighter_id TEXT NOT NULL,
        name TEXT NOT NULL,
        tier TEXT NOT NULL,
        source TEXT NOT NULL,
        description TEXT NOT NULL,
        bonuses_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS match_history (
        id TEXT PRIMARY KEY,
        list_index INTEGER NOT NULL,
        match_index INTEGER NOT NULL,
        season INTEGER NOT NULL,
        label TEXT NOT NULL,
        kind TEXT NOT NULL,
        category TEXT NOT NULL,
        arena TEXT NOT NULL,
        is_lethal INTEGER NOT NULL,
        is_showcase INTEGER NOT NULL,
        participant_labels_json TEXT NOT NULL,
        winner_labels_json TEXT NOT NULL,
        score_line TEXT NOT NULL,
        summary TEXT NOT NULL,
        casualties_json TEXT NOT NULL,
        loot_transfers_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memorials (
        id TEXT PRIMARY KEY,
        list_index INTEGER NOT NULL,
        fighter_id TEXT NOT NULL,
        fighter_name TEXT NOT NULL,
        epithet TEXT,
        origin TEXT NOT NULL,
        match_index INTEGER NOT NULL,
        cause TEXT NOT NULL,
        wins INTEGER,
        losses INTEGER,
        kills INTEGER,
        championships INTEGER,
        legend_score INTEGER
      );

      CREATE TABLE IF NOT EXISTS headlines (
        list_index INTEGER PRIMARY KEY,
        headline TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS live_runtime (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        broadcast_json TEXT NOT NULL,
        started_at TEXT NOT NULL,
        match_ends_at TEXT NOT NULL,
        next_match_at TEXT NOT NULL
      );
    `);
  }

  private syncStructuredState(state: LeagueState): void {
    this.db.exec(`
      DELETE FROM fighter_loot;
      DELETE FROM fighters;
      DELETE FROM match_history;
      DELETE FROM memorials;
      DELETE FROM headlines;
    `);

    const insertFighter = this.db.prepare(`
      INSERT INTO fighters (
        id, name, epithet, origin, archetype, hometown, personality, temperament,
        preferred_sport, style, weapon, shield, signature_move, quirk, bio,
        traits_json, attributes_json, injuries_json, is_alive, created_at_match,
        legend_score, stats_json
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      )
    `);
    const insertLoot = this.db.prepare(`
      INSERT INTO fighter_loot (
        id, fighter_id, name, tier, source, description, bonuses_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertMatch = this.db.prepare(`
      INSERT INTO match_history (
        id, list_index, match_index, season, label, kind, category, arena,
        is_lethal, is_showcase, participant_labels_json, winner_labels_json,
        score_line, summary, casualties_json, loot_transfers_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertMemorial = this.db.prepare(`
      INSERT INTO memorials (
        id, list_index, fighter_id, fighter_name, epithet, origin, match_index,
        cause, wins, losses, kills, championships, legend_score
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertHeadline = this.db.prepare(`
      INSERT INTO headlines (list_index, headline) VALUES (?, ?)
    `);

    for (const fighter of state.fighters) {
      insertFighter.run(
        fighter.id,
        fighter.name,
        fighter.epithet,
        fighter.origin,
        fighter.archetype,
        fighter.hometown,
        fighter.personality,
        fighter.temperament,
        fighter.preferredSport,
        fighter.style,
        fighter.weapon,
        fighter.shield,
        fighter.signatureMove,
        fighter.quirk,
        fighter.bio,
        JSON.stringify(fighter.traits),
        JSON.stringify(fighter.attributes),
        JSON.stringify(fighter.injuries),
        fighter.isAlive ? 1 : 0,
        fighter.createdAtMatch,
        fighter.legendScore,
        JSON.stringify(fighter.stats)
      );

      for (const loot of fighter.loot) {
        insertLoot.run(
          loot.id,
          fighter.id,
          loot.name,
          loot.tier,
          loot.source,
          loot.description,
          JSON.stringify(loot.bonuses)
        );
      }
    }

    state.history.forEach((record, index) => {
      insertMatch.run(
        record.id,
        index,
        record.index,
        record.season,
        record.label,
        record.kind,
        record.category,
        record.arena,
        record.isLethal ? 1 : 0,
        record.isShowcase ? 1 : 0,
        JSON.stringify(record.participantLabels),
        JSON.stringify(record.winnerLabels),
        record.scoreLine,
        record.summary,
        JSON.stringify(record.casualties),
        JSON.stringify(record.lootTransfers)
      );
    });

    state.memorials.forEach((memorial, index) => {
      insertMemorial.run(
        memorial.id,
        index,
        memorial.fighterId,
        memorial.fighterName,
        memorial.epithet ?? null,
        memorial.origin,
        memorial.matchIndex,
        memorial.cause,
        memorial.wins ?? null,
        memorial.losses ?? null,
        memorial.kills ?? null,
        memorial.championships ?? null,
        memorial.legendScore ?? null
      );
    });

    state.headlines.forEach((headline, index) => {
      insertHeadline.run(index, headline);
    });
  }

  private upsertMeta(key: string, value: string): void {
    this.db
      .prepare(
        `
          INSERT INTO meta (key, value)
          VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `
      )
      .run(key, value);
  }

  private withTransaction(run: () => void): void {
    this.db.exec("BEGIN");
    try {
      run();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
