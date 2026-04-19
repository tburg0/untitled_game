import Phaser from "phaser";
import type {
  LiveBroadcastState,
  LiveCombatProjectileState,
  LiveCombatState
} from "../game/simulation/api";
import {
  announcerStyleLabel,
  type AnnouncerStyle
} from "../broadcast/presentation";
import {
  EVENT_STEP_MS,
  INITIAL_EVENT_DELAY_MS,
  POST_MATCH_HOLD_MS
} from "../game/simulation/broadcastTiming";
import type {
  BroadcastMatch,
  BroadcastParticipant,
  MatchEvent
} from "../game/simulation/types";

type LimbName = "leftArm" | "rightArm" | "leftLeg" | "rightLeg";

interface WeaponProfile {
  kind: "firearm" | "bow" | "spear" | "heavy" | "chain" | "blade" | "grapple";
  effectColor: number;
  closeRange: boolean;
  bloodBonus: number;
  shake: number;
  limbChance: number;
}

interface ModePalette {
  accent: number;
  border: number;
}

interface ModeLabel {
  badge: string;
}

interface CommentaryCall {
  headline: string;
  subline: string;
  accent?: number;
  holdMs?: number;
}

interface TokenView {
  root: Phaser.GameObjects.Container;
  figureRoot: Phaser.GameObjects.Container;
  figure: Phaser.GameObjects.Graphics;
  label: Phaser.GameObjects.Text;
  hpBack: Phaser.GameObjects.Rectangle;
  hpFill: Phaser.GameObjects.Rectangle;
  participant: BroadcastParticipant;
  missingLimbs: Set<LimbName>;
  baseX: number;
  baseY: number;
  currentHp: number;
  maxHp: number;
  progress: number;
}

interface ProjectileView {
  node: Phaser.GameObjects.GameObject;
}

const ARENA_Y_OFFSET = 44;
const PLAYFIELD_LEFT = 96;
const PLAYFIELD_RIGHT = 612;
const PLAYFIELD_WIDTH = PLAYFIELD_RIGHT - PLAYFIELD_LEFT;
const PLAYFIELD_CENTER_X = PLAYFIELD_LEFT + PLAYFIELD_WIDTH / 2;
const PLAYFIELD_TOP = 146 + ARENA_Y_OFFSET;
const FIGHT_LANE_Y = [190, 286, 382].map((value) => value + ARENA_Y_OFFSET);
const SPORT_LANE_Y = [186, 274, 362].map((value) => value + ARENA_Y_OFFSET);
const RACE_LANE_Y = [184, 254, 324, 394].map((value) => value + ARENA_Y_OFFSET);
const RACE_START_X = 124;
const RACE_FINISH_X = 586;
const COMMENTARY_BANNER_X = 338;
const COMMENTARY_BANNER_Y = 146;
const COMMENTARY_BANNER_WIDTH = 344;
const COMMENTARY_BANNER_HEIGHT = 68;

export class BroadcastScene extends Phaser.Scene {
  private broadcast?: BroadcastMatch;
  private tokens = new Map<string, TokenView>();
  private eventIndex = 0;
  private elapsed = 0;
  private nextEventAt = INITIAL_EVENT_DELAY_MS;
  private infoText?: Phaser.GameObjects.Text;
  private titleText?: Phaser.GameObjects.Text;
  private scoreText?: Phaser.GameObjects.Text;
  private arenaText?: Phaser.GameObjects.Text;
  private winnerText?: Phaser.GameObjects.Text;
  private modeBadgeText?: Phaser.GameObjects.Text;
  private modeStatsText?: Phaser.GameObjects.Text;
  private leftScoreText?: Phaser.GameObjects.Text;
  private rightScoreText?: Phaser.GameObjects.Text;
  private teamScores = new Map<number, number>();
  private eventListener?: (event: MatchEvent) => void;
  private stageGraphics?: Phaser.GameObjects.Graphics;
  private scoreboardGraphics?: Phaser.GameObjects.Graphics;
  private decorObjects: Phaser.GameObjects.GameObject[] = [];
  private combatHits = 0;
  private bloodBursts = 0;
  private commentaryContainer?: Phaser.GameObjects.Container;
  private commentaryBackdrop?: Phaser.GameObjects.Rectangle;
  private commentaryAccent?: Phaser.GameObjects.Rectangle;
  private commentaryHeadline?: Phaser.GameObjects.Text;
  private commentarySubline?: Phaser.GameObjects.Text;
  private commentaryVoiceText?: Phaser.GameObjects.Text;
  private commentaryHideTimer?: Phaser.Time.TimerEvent;
  private intermissionBannerShown = false;
  private announcerStyle: AnnouncerStyle = "network-pro";
  private playbackPaused = false;
  private realtimeMode = false;
  private realtimeProjectiles = new Map<string, ProjectileView>();
  private lastRealtimeEventKey?: string;

  constructor(private readonly onReady?: (scene: BroadcastScene) => void) {
    super("broadcast");
  }

  setEventListener(listener: (event: MatchEvent) => void): void {
    this.eventListener = listener;
  }

  setAnnouncerStyle(style: AnnouncerStyle): void {
    this.announcerStyle = style;
    this.commentaryVoiceText?.setText(announcerStyleLabel(style).toUpperCase());
  }

  setPlaybackPaused(paused: boolean): void {
    this.playbackPaused = paused;
    if (!this.tweens) {
      return;
    }

    if (paused) {
      this.tweens.pauseAll();
      return;
    }

    this.tweens.resumeAll();
  }

  create(): void {
    this.drawBaseBackdrop();
    this.stageGraphics = this.add.graphics();
    this.scoreboardGraphics = this.add.graphics();
    this.titleText = this.add.text(24, 24, "Infinite Arena League", {
      fontFamily: "Trebuchet MS",
      fontSize: "26px",
      color: "#fff3da"
    });
    this.arenaText = this.add.text(24, 58, "Arena dormant", {
      fontFamily: "Trebuchet MS",
      fontSize: "14px",
      color: "#8dc3ff"
    });
    this.scoreText = this.add.text(24, 82, "No match loaded", {
      fontFamily: "Consolas",
      fontSize: "16px",
      color: "#d8e8ff"
    });
    this.infoText = this.add.text(24, 496, "Press play to start the automated league.", {
      fontFamily: "Trebuchet MS",
      fontSize: "16px",
      color: "#ffe3b3",
      wordWrap: { width: 900 }
    });
    this.winnerText = this.add.text(926, 22, "", {
      fontFamily: "Trebuchet MS",
      fontSize: "18px",
      color: "#7dffca",
      align: "right",
      wordWrap: { width: 270 }
    }).setOrigin(1, 0);
    this.modeBadgeText = this.add.text(652, 84, "Mode", {
      fontFamily: "Trebuchet MS",
      fontSize: "12px",
      color: "#ffd98a"
    });
    this.modeStatsText = this.add.text(652, 142, "", {
      fontFamily: "Consolas",
      fontSize: "14px",
      color: "#d8e8ff",
      lineSpacing: 8
    });
    this.leftScoreText = this.add.text(652, 110, "ALPHA 0", {
      fontFamily: "Impact, Haettenschweiler, Arial Narrow Bold, sans-serif",
      fontSize: "22px",
      color: "#7de2ff"
    });
    this.rightScoreText = this.add.text(812, 110, "OMEGA 0", {
      fontFamily: "Impact, Haettenschweiler, Arial Narrow Bold, sans-serif",
      fontSize: "22px",
      color: "#ffb47a"
    });
    this.createCommentaryBanner();
    this.onReady?.(this);
  }

  playBroadcast(broadcast: BroadcastMatch): void {
    this.broadcast = broadcast;
    this.realtimeMode = false;
    this.eventIndex = 0;
    this.elapsed = 0;
    this.nextEventAt = INITIAL_EVENT_DELAY_MS;
    this.teamScores = new Map([
      [0, 0],
      [1, 0]
    ]);
    this.playbackPaused = false;
    this.combatHits = 0;
    this.bloodBursts = 0;
    this.intermissionBannerShown = false;
    this.lastRealtimeEventKey = undefined;
    this.clearTokens();
    this.clearRealtimeProjectiles();
    this.renderArena(broadcast);

    this.titleText?.setText(
      `${broadcast.isShowcase ? "Feature Night" : "Live Arena"} | ${broadcast.label}`
    );
    this.arenaText?.setText(`${broadcast.arena} | ${broadcast.ruleLine}`);
    this.scoreText?.setText(`${resolveModeLabel(broadcast.kind).badge} | ${broadcast.scoreLine}`);
    this.infoText?.setText(broadcast.summary);
    this.winnerText?.setText(
      broadcast.isLethal ? "Lethal rules active" : "Friendly rules active"
    );

    broadcast.participants.forEach((participant, index) => {
      const position = this.getTokenPosition(index, participant.team, broadcast);
      const root = this.add.container(position.x, position.y);
      const figureRoot = this.add.container(0, 0);
      const figure = this.add.graphics();
      figureRoot.add(figure);
      const hpBack = this.add.rectangle(0, -38, 72, 6, 0x1d2b47, 1);
      const hpFill = this.add.rectangle(-36, -38, 72, 6, 0x7dffca, 1);
      hpFill.setOrigin(0, 0.5);
      const label = this.add
        .text(0, 34, truncate(participant.label, 16), {
          fontFamily: "Trebuchet MS",
          fontSize: "11px",
          color: "#ffffff"
        })
        .setOrigin(0.5, 0);

      root.add([figureRoot, hpBack, hpFill, label]);

      const token: TokenView = {
        root,
        figureRoot,
        figure,
        label,
        hpBack,
        hpFill,
        participant,
        missingLimbs: new Set(),
        baseX: position.x,
        baseY: position.y,
        currentHp: participant.maxHp,
        maxHp: participant.maxHp,
        progress: 0
      };

      redrawFigure(token);
      this.tokens.set(participant.id, token);
    });

    this.updateScoreboardPanel();
    this.updatePrimaryScoreLine();
    this.showCommentaryBanner(buildMatchIntroCommentary(broadcast, this.announcerStyle));
  }

  update(_time: number, delta: number): void {
    if (!this.broadcast || this.playbackPaused || this.realtimeMode) {
      return;
    }

    this.elapsed += delta;
    while (this.eventIndex < this.broadcast.events.length && this.elapsed >= this.nextEventAt) {
      const event = this.broadcast.events[this.eventIndex];
      this.applyEvent(event);
      this.eventIndex += 1;
      this.nextEventAt += EVENT_STEP_MS;
    }

    if (
      this.eventIndex >= this.broadcast.events.length &&
      this.elapsed > this.nextEventAt + POST_MATCH_HOLD_MS - EVENT_STEP_MS
    ) {
      this.winnerText?.setText(`Winner(s): ${this.broadcast.winnerLabels.join(", ") || "None"}`);
      this.infoText?.setText("Intermission. The production crew is loading the next matchup.");
      this.updateScoreboardPanel(true);
      if (!this.intermissionBannerShown) {
        this.intermissionBannerShown = true;
        this.showCommentaryBanner(buildIntermissionCommentary(this.broadcast, this.announcerStyle));
      }
    }
  }

  syncLiveState(live: LiveBroadcastState): void {
    if (live.realtime && live.combat) {
      if (!this.broadcast || this.broadcast.id !== live.broadcast.id || !this.realtimeMode) {
        this.playBroadcast(live.broadcast);
      }

      this.realtimeMode = true;
      this.broadcast = live.broadcast;
      this.syncRealtimeCombatState(live.broadcast, live.combat, live.status);
      return;
    }

    const wasRealtime = this.realtimeMode;
    this.realtimeMode = false;
    this.clearRealtimeProjectiles();

    if (!this.broadcast || this.broadcast.id !== live.broadcast.id || wasRealtime) {
      this.playBroadcast(live.broadcast);
    }

    if (live.status === "intermission") {
      this.winnerText?.setText(`Winner(s): ${live.broadcast.winnerLabels.join(", ") || "None"}`);
      this.infoText?.setText("Intermission. The production crew is loading the next matchup.");
      this.updateScoreboardPanel(true);
      if (!this.intermissionBannerShown) {
        this.intermissionBannerShown = true;
        this.showCommentaryBanner(buildIntermissionCommentary(live.broadcast, this.announcerStyle));
      }
    }
  }

  private syncRealtimeCombatState(
    broadcast: BroadcastMatch,
    combat: LiveCombatState,
    status: LiveBroadcastState["status"]
  ): void {
    this.titleText?.setText(
      `${broadcast.isShowcase ? "Feature Night" : "Live Arena"} | ${broadcast.label}`
    );
    this.arenaText?.setText(`${broadcast.arena} | ${broadcast.ruleLine}`);
    this.scoreText?.setText(`${resolveModeLabel(broadcast.kind).badge} | ${broadcast.scoreLine}`);

    for (const fighter of combat.fighters) {
      const token = this.tokens.get(fighter.id);
      if (!token) {
        continue;
      }

      token.root.setPosition(PLAYFIELD_LEFT + fighter.x, PLAYFIELD_TOP + fighter.y);
      token.figureRoot.setScale(fighter.facing < 0 ? -1 : 1, 1);
      token.currentHp = Math.max(0, fighter.currentHp);
      token.hpFill.width = 72 * (token.currentHp / Math.max(1, token.maxHp));
      token.hpFill.fillColor =
        token.currentHp / Math.max(1, token.maxHp) < 0.35 ? 0xff6b6b : 0x7dffca;

      if (!fighter.isAlive) {
        token.figureRoot.alpha = 0.42;
        token.label.alpha = 0.7;
      } else {
        token.figureRoot.alpha = 1;
        token.label.alpha = 1;
      }
    }

    this.syncRealtimeProjectiles(combat.projectiles);
    this.updateScoreboardPanel(status === "intermission");
    this.updatePrimaryScoreLine();

    const latestEvent = combat.recentEvents[combat.recentEvents.length - 1];
    if (latestEvent) {
      const eventKey = [
        latestEvent.tick,
        latestEvent.type,
        latestEvent.actorId ?? "",
        latestEvent.targetId ?? "",
        latestEvent.text
      ].join(":");

      if (eventKey !== this.lastRealtimeEventKey) {
        this.lastRealtimeEventKey = eventKey;
        this.infoText?.setText(latestEvent.text);
        this.eventListener?.(latestEvent);
        this.handleRealtimeEventEffect(latestEvent);

        const actor = latestEvent.actorId ? this.tokens.get(latestEvent.actorId) : undefined;
        const target = latestEvent.targetId ? this.tokens.get(latestEvent.targetId) : undefined;
        const commentary = buildEventCommentary(
          broadcast,
          latestEvent,
          this.announcerStyle,
          actor?.participant.label,
          target?.participant.label
        );
        this.showCommentaryBanner(commentary);
      }
    } else {
      this.infoText?.setText(broadcast.summary);
    }

    if (status === "intermission") {
      this.winnerText?.setText(`Winner(s): ${broadcast.winnerLabels.join(", ") || "None"}`);
      if (!this.intermissionBannerShown) {
        this.intermissionBannerShown = true;
        this.showCommentaryBanner(buildIntermissionCommentary(broadcast, this.announcerStyle));
      }
    } else {
      this.winnerText?.setText(
        broadcast.isLethal ? "Lethal rules active" : "Friendly rules active"
      );
    }
  }

  private createCommentaryBanner(): void {
    this.commentaryBackdrop = this.add
      .rectangle(0, 0, COMMENTARY_BANNER_WIDTH, COMMENTARY_BANNER_HEIGHT, 0x07111e, 0.94)
      .setStrokeStyle(2, 0x8dc3ff, 0.42);
    this.commentaryAccent = this.add.rectangle(
      -COMMENTARY_BANNER_WIDTH / 2 + 10,
      0,
      8,
      COMMENTARY_BANNER_HEIGHT - 18,
      0x8dc3ff,
      1
    );
    this.commentaryHeadline = this.add
      .text(-COMMENTARY_BANNER_WIDTH / 2 + 26, -18, "", {
        fontFamily: "Impact, Haettenschweiler, Arial Narrow Bold, sans-serif",
        fontSize: "19px",
        color: "#fff3da"
      })
      .setOrigin(0, 0.5);
    this.commentarySubline = this.add
      .text(-COMMENTARY_BANNER_WIDTH / 2 + 26, -2, "", {
        fontFamily: "Trebuchet MS",
        fontSize: "12px",
        color: "#d8e8ff",
        wordWrap: { width: COMMENTARY_BANNER_WIDTH - 54 }
      })
      .setOrigin(0, 0);
    this.commentaryVoiceText = this.add
      .text(COMMENTARY_BANNER_WIDTH / 2 - 18, -20, announcerStyleLabel(this.announcerStyle).toUpperCase(), {
        fontFamily: "Consolas",
        fontSize: "10px",
        color: "#8dc3ff"
      })
      .setOrigin(1, 0.5);

    this.commentaryContainer = this.add
      .container(COMMENTARY_BANNER_X, COMMENTARY_BANNER_Y, [
        this.commentaryBackdrop,
        this.commentaryAccent,
        this.commentaryHeadline,
        this.commentarySubline,
        this.commentaryVoiceText
      ])
      .setVisible(false)
      .setAlpha(0)
      .setDepth(60);
  }

  private showCommentaryBanner(call: CommentaryCall | null): void {
    if (
      !call ||
      !this.commentaryContainer ||
      !this.commentaryBackdrop ||
      !this.commentaryAccent ||
      !this.commentaryHeadline ||
      !this.commentarySubline
    ) {
      return;
    }

    const accent = call.accent ?? resolveModePalette(this.broadcast?.kind ?? "iron-duel").accent;
    this.commentaryHideTimer?.remove(false);
    this.tweens.killTweensOf(this.commentaryContainer);

    this.commentaryBackdrop
      .setFillStyle(0x07111e, 0.94)
      .setStrokeStyle(2, lighten(accent, 42), 0.56);
    this.commentaryAccent.setFillStyle(accent, 1);
    this.commentaryHeadline.setText(truncate(call.headline.toUpperCase(), 32));
    this.commentarySubline.setText(truncate(call.subline, 94));
    this.commentaryVoiceText?.setText(announcerStyleLabel(this.announcerStyle).toUpperCase());

    this.commentaryContainer
      .setVisible(true)
      .setAlpha(0)
      .setY(COMMENTARY_BANNER_Y - 12);

    this.tweens.add({
      targets: this.commentaryContainer,
      alpha: 1,
      y: COMMENTARY_BANNER_Y,
      duration: 180,
      ease: "Quad.out"
    });

    this.commentaryHideTimer = this.time.delayedCall(call.holdMs ?? 1800, () => {
      if (!this.commentaryContainer) {
        return;
      }

      this.tweens.killTweensOf(this.commentaryContainer);
      this.tweens.add({
        targets: this.commentaryContainer,
        alpha: 0,
        y: COMMENTARY_BANNER_Y - 10,
        duration: 220,
        ease: "Quad.in",
        onComplete: () => this.commentaryContainer?.setVisible(false)
      });
    });
  }

  private drawBaseBackdrop(): void {
    this.cameras.main.setBackgroundColor("#08101e");
    const backdrop = this.add.graphics();
    backdrop.fillGradientStyle(0x09162d, 0x09162d, 0x142744, 0x142744, 1);
    backdrop.fillRect(0, 0, 960, 540);
    backdrop.lineStyle(1, 0x2b4264, 0.6);
    for (let x = 0; x < 960; x += 48) {
      backdrop.lineBetween(x, 110, x, 470);
    }
    for (let y = 110; y < 470; y += 48) {
      backdrop.lineBetween(0, y, 960, y);
    }
    backdrop.lineStyle(4, 0xffcc66, 0.15);
    backdrop.strokeRect(24, 124, 912, 320);
  }

  private renderArena(broadcast: BroadcastMatch): void {
    this.stageGraphics?.clear();
    this.scoreboardGraphics?.clear();
    for (const object of this.decorObjects) {
      object.destroy();
    }
    this.decorObjects = [];

    switch (broadcast.kind) {
      case "relay-race":
        this.drawRaceTrack();
        break;
      case "dodgeball":
        this.drawDodgeballCourt();
        break;
      case "streetball":
        this.drawStreetballCourt();
        break;
      default:
        this.drawCombatPit(broadcast.kind === "beast-hunt");
        break;
    }

    this.drawScoreboardShell(broadcast);
  }

  private drawScoreboardShell(broadcast: BroadcastMatch): void {
    if (!this.scoreboardGraphics) {
      return;
    }

    const palette = resolveModePalette(broadcast.kind);
    this.scoreboardGraphics.fillStyle(0x0b1626, 0.88);
    this.scoreboardGraphics.fillRoundedRect(634, 72, 292, 166, 18);
    this.scoreboardGraphics.lineStyle(2, palette.border, 0.95);
    this.scoreboardGraphics.strokeRoundedRect(634, 72, 292, 166, 18);
    this.scoreboardGraphics.fillStyle(palette.accent, 0.22);
    this.scoreboardGraphics.fillRoundedRect(646, 82, 106, 26, 10);
    this.scoreboardGraphics.lineStyle(1, 0xffffff, 0.08);
    this.scoreboardGraphics.lineBetween(778, 98, 778, 228);
  }

  private drawRaceTrack(): void {
    if (!this.stageGraphics) {
      return;
    }

    this.stageGraphics.fillStyle(0x0a2239, 0.94);
    this.stageGraphics.fillRoundedRect(PLAYFIELD_LEFT, 142 + ARENA_Y_OFFSET, PLAYFIELD_WIDTH, 286, 32);
    this.stageGraphics.lineStyle(3, 0x7db4ff, 0.3);
    for (let lane = 0; lane < 4; lane += 1) {
      const y = 162 + ARENA_Y_OFFSET + lane * 70;
      this.stageGraphics.lineBetween(RACE_START_X - 8, y, RACE_FINISH_X + 14, y);
    }
    this.stageGraphics.lineStyle(3, 0xffffff, 1);
    this.stageGraphics.lineBetween(RACE_FINISH_X, 152 + ARENA_Y_OFFSET, RACE_FINISH_X, 418 + ARENA_Y_OFFSET);
    for (let row = 0; row < 16; row += 1) {
      this.stageGraphics.fillStyle(row % 2 === 0 ? 0xffffff : 0x111111, 1);
      this.stageGraphics.fillRect(RACE_FINISH_X, 152 + ARENA_Y_OFFSET + row * 16, 16, 16);
    }
    this.stageGraphics.fillStyle(0xffd166, 0.2);
    this.stageGraphics.fillRoundedRect(RACE_START_X - 24, 154 + ARENA_Y_OFFSET, 22, 264, 8);
    this.decorObjects.push(
      this.add.text(RACE_FINISH_X - 26, 438 + ARENA_Y_OFFSET, "Finish", {
        fontFamily: "Trebuchet MS",
        fontSize: "14px",
        color: "#ffd98a"
      })
    );
  }

  private drawDodgeballCourt(): void {
    if (!this.stageGraphics) {
      return;
    }

    this.stageGraphics.fillStyle(0x173456, 0.92);
    this.stageGraphics.fillRoundedRect(PLAYFIELD_LEFT + 10, 152 + ARENA_Y_OFFSET, PLAYFIELD_WIDTH - 20, 248, 26);
    this.stageGraphics.lineStyle(4, 0x8dc3ff, 0.9);
    this.stageGraphics.strokeRoundedRect(PLAYFIELD_LEFT + 10, 152 + ARENA_Y_OFFSET, PLAYFIELD_WIDTH - 20, 248, 26);
    this.stageGraphics.lineStyle(4, 0xff6b6b, 0.95);
    this.stageGraphics.lineBetween(PLAYFIELD_CENTER_X, 152 + ARENA_Y_OFFSET, PLAYFIELD_CENTER_X, 400 + ARENA_Y_OFFSET);
    this.stageGraphics.lineStyle(2, 0xcbe7ff, 0.65);
    this.stageGraphics.lineBetween(PLAYFIELD_LEFT + 128, 152 + ARENA_Y_OFFSET, PLAYFIELD_LEFT + 128, 400 + ARENA_Y_OFFSET);
    this.stageGraphics.lineBetween(PLAYFIELD_RIGHT - 128, 152 + ARENA_Y_OFFSET, PLAYFIELD_RIGHT - 128, 400 + ARENA_Y_OFFSET);
    for (let ball = 0; ball < 4; ball += 1) {
      this.decorObjects.push(
        this.add.circle(
          PLAYFIELD_CENTER_X - 18 + ball * 12,
          276 + ARENA_Y_OFFSET + (ball % 2) * 14,
          6,
          0xffb347
        )
      );
    }
  }

  private drawStreetballCourt(): void {
    if (!this.stageGraphics) {
      return;
    }

    this.stageGraphics.fillStyle(0x5a341f, 0.95);
    this.stageGraphics.fillRoundedRect(PLAYFIELD_LEFT + 12, 152 + ARENA_Y_OFFSET, PLAYFIELD_WIDTH - 24, 248, 24);
    this.stageGraphics.lineStyle(4, 0xe9c38b, 0.95);
    this.stageGraphics.strokeRoundedRect(PLAYFIELD_LEFT + 12, 152 + ARENA_Y_OFFSET, PLAYFIELD_WIDTH - 24, 248, 24);
    this.stageGraphics.lineBetween(PLAYFIELD_CENTER_X, 152 + ARENA_Y_OFFSET, PLAYFIELD_CENTER_X, 400 + ARENA_Y_OFFSET);
    this.stageGraphics.strokeCircle(PLAYFIELD_CENTER_X, 276 + ARENA_Y_OFFSET, 34);
    this.stageGraphics.strokeRect(PLAYFIELD_LEFT + 12, 214 + ARENA_Y_OFFSET, 78, 124);
    this.stageGraphics.strokeRect(PLAYFIELD_RIGHT - 90, 214 + ARENA_Y_OFFSET, 78, 124);
    this.stageGraphics.strokeCircle(PLAYFIELD_LEFT + 96, 276 + ARENA_Y_OFFSET, 48);
    this.stageGraphics.strokeCircle(PLAYFIELD_RIGHT - 96, 276 + ARENA_Y_OFFSET, 48);

    this.decorObjects.push(
      this.add.rectangle(PLAYFIELD_LEFT + 48, 276 + ARENA_Y_OFFSET, 10, 80, 0xe5eef9),
      this.add.rectangle(PLAYFIELD_RIGHT - 48, 276 + ARENA_Y_OFFSET, 10, 80, 0xe5eef9),
      this.add.rectangle(PLAYFIELD_LEFT + 36, 238 + ARENA_Y_OFFSET, 26, 18, 0xe5eef9),
      this.add.rectangle(PLAYFIELD_RIGHT - 36, 238 + ARENA_Y_OFFSET, 26, 18, 0xe5eef9)
    );
    this.decorObjects.push(
      this.add
        .ellipse(PLAYFIELD_LEFT + 60, 266 + ARENA_Y_OFFSET, 24, 8, 0xff7a45, 1)
        .setStrokeStyle(2, 0xfefefe),
      this.add
        .ellipse(PLAYFIELD_RIGHT - 60, 266 + ARENA_Y_OFFSET, 24, 8, 0xff7a45, 1)
        .setStrokeStyle(2, 0xfefefe)
    );
  }

  private drawCombatPit(beastHunt: boolean): void {
    if (!this.stageGraphics) {
      return;
    }

    this.stageGraphics.fillStyle(beastHunt ? 0x182012 : 0x2a2018, 0.94);
    this.stageGraphics.fillRoundedRect(PLAYFIELD_LEFT, PLAYFIELD_TOP, PLAYFIELD_WIDTH, 260, 28);
    this.stageGraphics.lineStyle(4, beastHunt ? 0x8ed081 : 0xffb347, 0.38);
    this.stageGraphics.strokeRoundedRect(PLAYFIELD_LEFT, PLAYFIELD_TOP, PLAYFIELD_WIDTH, 260, 28);
    this.stageGraphics.lineStyle(2, 0xf7d38b, 0.18);
    this.stageGraphics.strokeCircle(PLAYFIELD_CENTER_X, 276 + ARENA_Y_OFFSET, 88);
    this.stageGraphics.strokeCircle(PLAYFIELD_CENTER_X, 276 + ARENA_Y_OFFSET, 160);

    if (beastHunt) {
      this.decorObjects.push(
        this.add.text(PLAYFIELD_LEFT + 20, 160 + ARENA_Y_OFFSET, "Bone Fence", {
          fontFamily: "Trebuchet MS",
          fontSize: "14px",
          color: "#a6d98d"
        })
      );
      this.decorObjects.push(
        this.add.rectangle(PLAYFIELD_CENTER_X - 26, 292 + ARENA_Y_OFFSET, 12, 56, 0xd7d7d7, 0.25).setAngle(24),
        this.add.rectangle(PLAYFIELD_CENTER_X + 30, 212 + ARENA_Y_OFFSET, 10, 48, 0xd7d7d7, 0.22).setAngle(-18)
      );
      return;
    }

    this.decorObjects.push(
      this.add.rectangle(PLAYFIELD_LEFT + 62, 184 + ARENA_Y_OFFSET, 32, 8, 0xb9c6d8, 0.3).setAngle(-32),
      this.add.rectangle(PLAYFIELD_RIGHT - 62, 354 + ARENA_Y_OFFSET, 32, 8, 0xb9c6d8, 0.3).setAngle(28)
    );
  }

  private updateScoreboardPanel(isIntermission = false): void {
    if (!this.broadcast) {
      return;
    }

    const modeLabel = resolveModeLabel(this.broadcast.kind);
    const teamZero = this.teamScores.get(0) ?? 0;
    const teamOne = this.teamScores.get(1) ?? 0;
    const alphaAlive = countActiveByTeam(this.tokens, 0);
    const omegaAlive = countActiveByTeam(this.tokens, 1);

    this.modeBadgeText?.setText(modeLabel.badge);

    switch (this.broadcast.kind) {
      case "relay-race": {
        const alphaMeters = averageProgressByTeam(this.tokens, 0);
        const omegaMeters = averageProgressByTeam(this.tokens, 1);
        const leader = alphaMeters === omegaMeters ? "Dead heat" : alphaMeters > omegaMeters ? "Alpha lead" : "Omega lead";
        this.leftScoreText?.setText(`ALPHA ${alphaMeters}`);
        this.rightScoreText?.setText(`OMEGA ${omegaMeters}`);
        this.modeStatsText?.setText(
          `Mode: relay lanes\nFinish: ${RACE_FINISH_X - RACE_START_X}m\nLead: ${leader}\n${isIntermission ? "Crew reset in progress" : "Clean handoffs win"}`
        );
        break;
      }
      case "streetball":
        this.leftScoreText?.setText(`ALPHA ${teamZero}`);
        this.rightScoreText?.setText(`OMEGA ${teamOne}`);
        this.modeStatsText?.setText(
          `Mode: hoops\nBuckets: first to flow\nPaint: live\n${isIntermission ? "Next tipoff loading" : "Arc shots and drives"}`
        );
        break;
      case "dodgeball":
        this.leftScoreText?.setText(`ALPHA ${teamZero}`);
        this.rightScoreText?.setText(`OMEGA ${teamOne}`);
        this.modeStatsText?.setText(
          `Mode: tags\nBalls: hot center line\nPressure: nonstop\n${isIntermission ? "Gym reset underway" : "Clean hits count"}`
        );
        break;
      default:
        this.leftScoreText?.setText(`ALPHA ${alphaAlive}`);
        this.rightScoreText?.setText(`OMEGA ${omegaAlive}`);
        this.modeStatsText?.setText(
          `Mode: ${this.broadcast.kind === "beast-hunt" ? "beast hunt" : "combat"}\nHits: ${this.combatHits}\nBlood: ${this.bloodBursts}\n${this.broadcast.isLethal ? "Fatal rules: on" : "Fatal rules: off"}`
        );
        break;
    }
  }

  private updatePrimaryScoreLine(): void {
    if (!this.broadcast) {
      return;
    }

    const badge = resolveModeLabel(this.broadcast.kind).badge;
    switch (this.broadcast.kind) {
      case "relay-race":
        this.scoreText?.setText(
          `${badge} | Alpha ${averageProgressByTeam(this.tokens, 0)} - ${averageProgressByTeam(this.tokens, 1)} Omega`
        );
        break;
      case "streetball":
      case "dodgeball":
        this.scoreText?.setText(
          `${badge} | Alpha ${this.teamScores.get(0) ?? 0} - ${this.teamScores.get(1) ?? 0} Omega`
        );
        break;
      default:
        this.scoreText?.setText(
          `${badge} | Alpha ${countActiveByTeam(this.tokens, 0)} - ${countActiveByTeam(this.tokens, 1)} Omega survivors`
        );
        break;
    }
  }

  private applyEvent(event: MatchEvent): void {
    this.infoText?.setText(event.text);
    this.eventListener?.(event);

    const actor = event.actorId ? this.tokens.get(event.actorId) : undefined;
    const target = event.targetId ? this.tokens.get(event.targetId) : undefined;
    const commentary = this.broadcast
      ? buildEventCommentary(
          this.broadcast,
          event,
          this.announcerStyle,
          actor?.participant.label,
          target?.participant.label
        )
      : null;

    if (event.type === "hazard") {
      this.cameras.main.shake(220, 0.005);
      if (event.actorId) {
        const hazardTarget = this.tokens.get(event.actorId);
        if (hazardTarget) {
          this.spawnImpactBurst(hazardTarget.root.x, hazardTarget.root.y - 12, 0xffd166, 10, 12);
        }
      }
      this.updateScoreboardPanel();
      this.updatePrimaryScoreLine();
      this.showCommentaryBanner(commentary);
      return;
    }

    switch (event.type) {
      case "attack":
      case "block":
        if (actor && target) {
          this.animateCombatExchange(actor, target, event);
        }
        this.updateScoreboardPanel();
        this.updatePrimaryScoreLine();
        break;
      case "score":
        if (event.team !== undefined) {
          this.teamScores.set(
            event.team,
            (this.teamScores.get(event.team) ?? 0) + (event.value ?? 1)
          );
          this.scoreText?.setText(buildScoreLine(this.teamScores));
        }
        if (this.broadcast?.kind === "streetball" && actor) {
          this.animateStreetballPlay(actor, event);
        } else if (this.broadcast?.kind === "dodgeball" && actor) {
          this.animateDodgeballPlay(actor, event);
        } else if (actor) {
          this.bounceToken(actor);
        }
        this.updateScoreboardPanel();
        this.updatePrimaryScoreLine();
        break;
      case "race":
        if (actor) {
          this.animateRaceStride(actor, event.value ?? 0);
        }
        this.updateScoreboardPanel();
        this.updatePrimaryScoreLine();
        break;
      case "death":
        if (target) {
          this.handleCombatFinish(target, true, event.value);
        }
        this.updateScoreboardPanel();
        this.updatePrimaryScoreLine();
        break;
      case "finish":
        if (target) {
          this.handleCombatFinish(target, false, event.value);
        }
        this.updateScoreboardPanel();
        this.updatePrimaryScoreLine();
        break;
      case "loot":
        if (actor) {
          this.spawnLootBurst(actor.root.x, actor.root.y - 16);
        }
        this.updateScoreboardPanel();
        this.updatePrimaryScoreLine();
        break;
      default:
        break;
    }

    this.showCommentaryBanner(commentary);
  }

  private animateCombatExchange(
    actor: TokenView,
    target: TokenView,
    event: MatchEvent
  ): void {
    const profile = resolveWeaponProfile(actor.participant.weapon, actor.participant.style);
    const direction = actor.participant.team === 0 ? 1 : -1;
    const actorLaunchX = profile.closeRange
      ? target.root.x - direction * 18
      : actor.baseX + direction * 26;
    const currentTargetX = target.root.x;
    const currentTargetY = target.root.y;

    this.tweens.add({
      targets: actor.root,
      x: actorLaunchX,
      y: target.root.y - 6,
      duration: 170,
      yoyo: true,
      ease: "Quad.out"
    });
    this.renderWeaponStrike(profile, actor, target, direction, event.type === "block");
    this.tweens.add({
      targets: actor.figureRoot,
      scaleX: 1.12,
      scaleY: 1.12,
      duration: 170,
      yoyo: true
    });

    this.tweens.add({
      targets: target.root,
      x: currentTargetX + direction * (profile.closeRange ? 18 : 12),
      y: currentTargetY + Phaser.Math.Between(-3, 3),
      duration: 100 + profile.shake * 20,
      yoyo: true
    });

    target.currentHp = Math.max(0, target.currentHp - (event.value ?? 0));
      target.hpFill.width = 72 * (target.currentHp / target.maxHp);
    target.hpFill.fillColor =
      target.currentHp / target.maxHp < 0.35 ? 0xff6b6b : 0x7dffca;

    if (event.type === "block") {
      this.spawnImpactBurst(target.root.x, target.root.y - 6, profile.effectColor, 8, 8);
      return;
    }

    const damage = event.value ?? 0;
    this.combatHits += 1;
    this.spawnBloodBurst(
      target.root.x + direction * 8,
      target.root.y - 4,
      damage >= 8 ? 12 + profile.bloodBonus * 2 : 6 + profile.bloodBonus
    );
    this.bloodBursts += 1;
    if (profile.shake > 0) {
      this.cameras.main.shake(90 + profile.shake * 18, 0.0018 + profile.shake * 0.0003);
    }

    if (damage >= 9 && Math.random() < profile.limbChance) {
      this.detachRandomLimb(target, 1);
    }
  }

  private renderWeaponStrike(
    profile: WeaponProfile,
    actor: TokenView,
    target: TokenView,
    direction: number,
    blocked: boolean
  ): void {
    switch (profile.kind) {
      case "firearm":
        this.spawnProjectileTrail(actor, target, direction, profile, blocked, false);
        break;
      case "bow":
        this.spawnProjectileTrail(actor, target, direction, profile, blocked, true);
        break;
      case "heavy":
        this.spawnHammerArc(actor, target, direction, profile);
        break;
      case "spear":
        this.spawnSpearThrust(actor, target, direction, profile);
        break;
      case "chain":
        this.spawnChainSlash(actor, target, direction, profile);
        break;
      case "grapple":
        this.spawnGrappleBurst(target, direction, profile);
        break;
      default:
        this.spawnBladeSlash(actor, target, direction, profile);
        break;
    }

    if (blocked) {
      this.spawnImpactBurst(target.root.x, target.root.y - 12, 0xffd166, 6, 10);
    }
  }

  private spawnProjectileTrail(
    actor: TokenView,
    target: TokenView,
    direction: number,
    profile: WeaponProfile,
    blocked: boolean,
    arrow: boolean
  ): void {
    const muzzle = this.add.circle(
      actor.root.x + direction * 18,
      actor.root.y - 10,
      5,
      0xfff0b8,
      0.95
    );
    this.decorObjects.push(muzzle);
    this.tweens.add({
      targets: muzzle,
      alpha: 0,
      scaleX: 1.8,
      scaleY: 1.8,
      duration: 140,
      onComplete: () => muzzle.destroy()
    });

    if (arrow) {
      const projectile = this.add.graphics();
      projectile.lineStyle(3, profile.effectColor, 1);
      projectile.beginPath();
      projectile.moveTo(-8, 0);
      projectile.lineTo(8, 0);
      projectile.moveTo(8, 0);
      projectile.lineTo(3, -4);
      projectile.moveTo(8, 0);
      projectile.lineTo(3, 4);
      projectile.strokePath();
      projectile.setPosition(actor.root.x + direction * 16, actor.root.y - 10);
      projectile.setAngle(direction === 1 ? 0 : 180);
      this.decorObjects.push(projectile);
      this.tweens.add({
        targets: projectile,
        x: target.root.x - direction * 4,
        y: target.root.y - 10,
        duration: 260,
        ease: "Linear",
        onComplete: () => {
          if (!blocked) {
            this.spawnImpactBurst(target.root.x, target.root.y - 10, profile.effectColor, 7, 9);
          }
          projectile.destroy();
        }
      });
      return;
    }
    const projectile = this.add.rectangle(actor.root.x, actor.root.y - 10, 16, 3, profile.effectColor, 1);
    projectile.setAngle(direction === 1 ? 0 : 180);
    this.decorObjects.push(projectile);
    this.tweens.add({
      targets: projectile,
      x: target.root.x - direction * 4,
      y: target.root.y - 10,
      duration: 180,
      ease: "Linear",
      onComplete: () => {
        if (!blocked) {
          this.spawnImpactBurst(target.root.x, target.root.y - 10, profile.effectColor, 7, 9);
        }
        projectile.destroy();
      }
    });
  }

  private spawnHammerArc(
    actor: TokenView,
    target: TokenView,
    direction: number,
    profile: WeaponProfile
  ): void {
    const arc = this.add.graphics();
    arc.lineStyle(5, profile.effectColor, 0.95);
    arc.beginPath();
    arc.moveTo(actor.root.x + direction * 10, actor.root.y - 26);
    arc.lineTo(
      actor.root.x + direction * 40,
      actor.root.y - 54
    );
    arc.lineTo(
      target.root.x - direction * 8,
      target.root.y + 4
    );
    arc.strokePath();
    this.decorObjects.push(arc);
    this.tweens.add({
      targets: arc,
      alpha: 0,
      duration: 180,
      onComplete: () => arc.destroy()
    });
  }

  private spawnSpearThrust(
    actor: TokenView,
    target: TokenView,
    direction: number,
    profile: WeaponProfile
  ): void {
    const spear = this.add.graphics();
    spear.lineStyle(4, profile.effectColor, 0.95);
    spear.beginPath();
    spear.moveTo(actor.root.x + direction * 6, actor.root.y - 4);
    spear.lineTo(target.root.x - direction * 14, target.root.y + 2);
    spear.lineTo(target.root.x - direction * 22, target.root.y - 6);
    spear.moveTo(target.root.x - direction * 14, target.root.y + 2);
    spear.lineTo(target.root.x - direction * 22, target.root.y + 8);
    spear.strokePath();
    this.decorObjects.push(spear);
    this.tweens.add({
      targets: spear,
      alpha: 0,
      duration: 150,
      onComplete: () => spear.destroy()
    });
  }

  private spawnChainSlash(
    actor: TokenView,
    target: TokenView,
    direction: number,
    profile: WeaponProfile
  ): void {
    const chain = this.add.graphics();
    chain.lineStyle(3, profile.effectColor, 0.92);
    chain.beginPath();
    chain.moveTo(actor.root.x + direction * 8, actor.root.y - 8);
    for (let link = 1; link <= 5; link += 1) {
      const progress = link / 5;
      chain.lineTo(
        Phaser.Math.Linear(actor.root.x + direction * 8, target.root.x - direction * 10, progress),
        Phaser.Math.Linear(actor.root.y - 8, target.root.y + 8, progress) + (link % 2 === 0 ? -6 : 6)
      );
    }
    chain.strokePath();
    this.decorObjects.push(chain);
    this.tweens.add({
      targets: chain,
      alpha: 0,
      duration: 170,
      onComplete: () => chain.destroy()
    });
  }

  private spawnGrappleBurst(target: TokenView, direction: number, profile: WeaponProfile): void {
    const ring = this.add.circle(
      target.root.x - direction * 8,
      target.root.y - 10,
      12,
      profile.effectColor,
      0.18
    );
    ring.setStrokeStyle(4, profile.effectColor, 0.95);
    this.decorObjects.push(ring);
    this.tweens.add({
      targets: ring,
      scaleX: 1.6,
      scaleY: 1.6,
      alpha: 0,
      duration: 180,
      onComplete: () => ring.destroy()
    });
  }

  private spawnBladeSlash(
    actor: TokenView,
    target: TokenView,
    direction: number,
    profile: WeaponProfile
  ): void {
    const slash = this.add.graphics();
    slash.lineStyle(4, profile.effectColor, 0.94);
    slash.beginPath();
    slash.moveTo(actor.root.x + direction * 12, actor.root.y - 20);
    slash.lineTo(
      actor.root.x + direction * 34,
      actor.root.y - 42
    );
    slash.lineTo(
      target.root.x - direction * 8,
      target.root.y + 10
    );
    slash.strokePath();
    this.decorObjects.push(slash);
    this.tweens.add({
      targets: slash,
      alpha: 0,
      duration: 160,
      onComplete: () => slash.destroy()
    });
  }

  private animateStreetballPlay(actor: TokenView, event: MatchEvent): void {
    const hoopX = actor.participant.team === 0 ? PLAYFIELD_RIGHT - 60 : PLAYFIELD_LEFT + 60;
    const hoopY = 266 + ARENA_Y_OFFSET;
    const start = new Phaser.Math.Vector2(
      actor.root.x + (actor.participant.team === 0 ? 18 : -18),
      actor.root.y - 16
    );
    const control = new Phaser.Math.Vector2(480, 170);
    const end = new Phaser.Math.Vector2(hoopX, hoopY);
    const ball = this.add.circle(start.x, start.y, 8, 0xff8f3d, 1);
    ball.setStrokeStyle(2, 0x2b180d);
    this.decorObjects.push(ball);

    const motion = { t: 0 };
    const curve = new Phaser.Curves.QuadraticBezier(start, control, end);
    this.tweens.add({
      targets: motion,
      t: 1,
      duration: 560,
      ease: "Quad.out",
      onUpdate: () => {
        const point = curve.getPoint(motion.t);
        ball.setPosition(point.x, point.y);
      },
      onComplete: () => {
        this.spawnImpactBurst(hoopX, hoopY, 0xffd166, 8, 10);
        ball.destroy();
      }
    });

    this.tweens.add({
      targets: actor.root,
      x: actor.baseX + (actor.participant.team === 0 ? 26 : -26),
      duration: 220,
      yoyo: true,
      ease: "Sine.out"
    });

    if ((event.value ?? 1) > 1) {
      this.cameras.main.flash(120, 255, 210, 120, false);
    }
  }

  private animateDodgeballPlay(actor: TokenView, event: MatchEvent): void {
    const target = this.pickSportTarget(actor.participant.team);
    const ball = this.add.circle(actor.root.x, actor.root.y - 10, 7, 0xff6b6b, 1);
    ball.setStrokeStyle(2, 0xfff1d0);
    this.decorObjects.push(ball);

    const targetX = target?.root.x ?? (actor.participant.team === 0 ? PLAYFIELD_RIGHT - 64 : PLAYFIELD_LEFT + 64);
    const targetY = target?.root.y ?? actor.root.y;
    this.tweens.add({
      targets: ball,
      x: targetX,
      y: targetY - 8,
      duration: 300,
      ease: "Quad.out",
      onComplete: () => {
        this.spawnImpactBurst(targetX, targetY - 8, 0xff6b6b, 9, 8);
        if (target) {
          this.tweens.add({
            targets: target.root,
            x: target.root.x + (actor.participant.team === 0 ? 16 : -16),
            duration: 110,
            yoyo: true
          });
        }
        ball.destroy();
      }
    });

    this.tweens.add({
      targets: actor.figureRoot,
      scaleX: 1.08,
      scaleY: 1.08,
      duration: 130,
      yoyo: true
    });

    if ((event.value ?? 1) > 1) {
      this.cameras.main.shake(120, 0.002);
    }
  }

  private animateRaceStride(actor: TokenView, amount: number): void {
    actor.progress = Math.min(100, actor.progress + amount);
    const laneTravel = RACE_FINISH_X - RACE_START_X - 22;
    const targetX = actor.baseX + laneTravel * (actor.progress / 100);

    this.tweens.add({
      targets: actor.root,
      x: targetX,
      duration: 420,
      ease: "Sine.out"
    });
    this.tweens.add({
      targets: actor.figureRoot,
      y: -4,
      duration: 110,
      yoyo: true,
      repeat: 1
    });
    this.spawnDust(actor.root.x, actor.root.y + 18);
  }

  private handleCombatFinish(
    target: TokenView,
    fatal: boolean,
    damage?: number
  ): void {
    this.spawnBloodBurst(target.root.x, target.root.y + 4, fatal ? 18 : 10);
    this.detachRandomLimb(target, fatal ? 2 : (damage ?? 0) >= 8 ? 1 : 0);
    this.tweens.add({
      targets: target.figureRoot,
      angle: fatal ? 92 : 68,
      alpha: fatal ? 0.3 : 0.5,
      duration: 260
    });
    this.tweens.add({
      targets: target.label,
      alpha: fatal ? 0.6 : 0.75,
      duration: 260
    });
  }

  private handleRealtimeEventEffect(event: MatchEvent): void {
    const actor = event.actorId ? this.tokens.get(event.actorId) : undefined;
    const target = event.targetId ? this.tokens.get(event.targetId) : undefined;

    switch (event.type) {
      case "attack":
        if (target) {
          this.combatHits += 1;
          this.spawnImpactBurst(target.root.x, target.root.y - 10, 0xffb47a, 8, 12);
          this.spawnBloodBurst(
            target.root.x,
            target.root.y - 4,
            Math.max(6, Math.min(14, Math.round((event.value ?? 6) / 1.2)))
          );
          this.bloodBursts += 1;
          this.cameras.main.shake(80, 0.0018);
        }
        break;
      case "block":
        if (target) {
          this.spawnImpactBurst(target.root.x, target.root.y - 12, 0xffd166, 7, 10);
        }
        break;
      case "death":
        if (target) {
          this.handleCombatFinish(target, true, event.value);
        }
        break;
      case "finish":
        if (target) {
          this.handleCombatFinish(target, false, event.value);
        }
        break;
      case "loot":
        if (actor) {
          this.spawnLootBurst(actor.root.x, actor.root.y - 18);
        }
        break;
      default:
        break;
    }
  }

  private detachRandomLimb(target: TokenView, count: number): void {
    if (target.participant.role === "beast" || count <= 0) {
      return;
    }

    const limbPool: LimbName[] = ["leftArm", "rightArm", "leftLeg", "rightLeg"];
    const available = limbPool.filter((limb) => !target.missingLimbs.has(limb));

    for (let index = 0; index < count && available.length > 0; index += 1) {
      const limbIndex = Phaser.Math.Between(0, available.length - 1);
      const [limb] = available.splice(limbIndex, 1);
      target.missingLimbs.add(limb);
      this.spawnDetachedLimb(target, limb);
    }

    redrawFigure(target);
  }

  private spawnDetachedLimb(target: TokenView, limb: LimbName): void {
    const color = Phaser.Display.Color.HexStringToColor(target.participant.color).color;
    const origin = limbOrigin(target.root.x, target.root.y, limb);
    const chunk = this.add.graphics();
    chunk.lineStyle(4, color, 1);
    if (limb.includes("Arm")) {
      chunk.lineBetween(-6, 0, 6, 4);
    } else {
      chunk.lineBetween(-4, 0, 4, 10);
    }
    chunk.setPosition(origin.x, origin.y);
    this.decorObjects.push(chunk);
    this.spawnBloodBurst(origin.x, origin.y, 8);

    this.tweens.add({
      targets: chunk,
      x: origin.x + Phaser.Math.Between(-34, 34),
      y: origin.y + Phaser.Math.Between(18, 48),
      angle: Phaser.Math.Between(-180, 180),
      alpha: 0.18,
      duration: 720,
      ease: "Quad.out",
      onComplete: () => chunk.destroy()
    });
  }

  private spawnBloodBurst(x: number, y: number, droplets: number): void {
    for (let index = 0; index < droplets; index += 1) {
      const size = Phaser.Math.Between(2, 5);
      const drop = this.add.circle(x, y, size, index % 3 === 0 ? 0x901414 : 0xc32626, 0.9);
      this.decorObjects.push(drop);
      this.tweens.add({
        targets: drop,
        x: x + Phaser.Math.Between(-26, 26),
        y: y + Phaser.Math.Between(-10, 30),
        alpha: 0,
        duration: Phaser.Math.Between(340, 700),
        ease: "Quad.out",
        onComplete: () => drop.destroy()
      });
    }

    const stain = this.add.ellipse(x, y + 18, Phaser.Math.Between(16, 28), Phaser.Math.Between(6, 12), 0x6c1010, 0.32);
    this.decorObjects.push(stain);
    this.tweens.add({
      targets: stain,
      alpha: 0.16,
      duration: 1600
    });
  }

  private spawnImpactBurst(
    x: number,
    y: number,
    color: number,
    sparks: number,
    radius: number
  ): void {
    for (let index = 0; index < sparks; index += 1) {
      const spark = this.add.rectangle(x, y, 6, 2, color, 0.9);
      spark.setAngle(Phaser.Math.Between(0, 360));
      this.decorObjects.push(spark);
      this.tweens.add({
        targets: spark,
        x: x + Phaser.Math.Between(-radius, radius),
        y: y + Phaser.Math.Between(-radius, radius),
        alpha: 0,
        scaleX: 0.2,
        scaleY: 0.2,
        duration: Phaser.Math.Between(180, 300),
        ease: "Quad.out",
        onComplete: () => spark.destroy()
      });
    }
  }

  private spawnLootBurst(x: number, y: number): void {
    for (let index = 0; index < 6; index += 1) {
      const chip = this.add.rectangle(x, y, 6, 6, index % 2 === 0 ? 0xffd166 : 0xf8f1d4, 1);
      chip.setAngle(Phaser.Math.Between(0, 360));
      this.decorObjects.push(chip);
      this.tweens.add({
        targets: chip,
        x: x + Phaser.Math.Between(-18, 18),
        y: y + Phaser.Math.Between(-20, 10),
        alpha: 0,
        angle: Phaser.Math.Between(-180, 180),
        duration: 420,
        ease: "Quad.out",
        onComplete: () => chip.destroy()
      });
    }
  }

  private spawnDust(x: number, y: number): void {
    const puff = this.add.ellipse(x, y, 18, 8, 0xf7d38b, 0.24);
    this.decorObjects.push(puff);
    this.tweens.add({
      targets: puff,
      alpha: 0,
      scaleX: 1.6,
      scaleY: 1.3,
      duration: 340,
      onComplete: () => puff.destroy()
    });
  }

  private bounceToken(token: TokenView): void {
    this.tweens.add({
      targets: token.figureRoot,
      y: -6,
      duration: 120,
      yoyo: true
    });
  }

  private pickSportTarget(team: number): TokenView | undefined {
    const targets = [...this.tokens.values()].filter(
      (token) => token.participant.team !== team
    );
    return Phaser.Utils.Array.GetRandom(targets);
  }

  private getTokenPosition(
    index: number,
    team: number,
    broadcast: BroadcastMatch
  ): { x: number; y: number } {
    if (broadcast.kind === "relay-race") {
      return {
        x: RACE_START_X,
        y: RACE_LANE_Y[index] ?? RACE_LANE_Y[RACE_LANE_Y.length - 1]
      };
    }

    const teamMembers = broadcast.participants.filter(
      (participant) => participant.team === team
    );
    const participant = broadcast.participants[index];
    const teamIndex = teamMembers.findIndex((member) => member.id === participant.id);

    if (broadcast.kind === "streetball") {
      return {
        x: team === 0 ? PLAYFIELD_LEFT + 142 : PLAYFIELD_RIGHT - 142,
        y: SPORT_LANE_Y[teamIndex] ?? SPORT_LANE_Y[SPORT_LANE_Y.length - 1]
      };
    }

    if (broadcast.kind === "dodgeball") {
      return {
        x: team === 0 ? PLAYFIELD_LEFT + 126 : PLAYFIELD_RIGHT - 126,
        y: SPORT_LANE_Y[teamIndex] ?? SPORT_LANE_Y[SPORT_LANE_Y.length - 1]
      };
    }

    return {
      x: team === 0 ? PLAYFIELD_LEFT + 150 : PLAYFIELD_RIGHT - 118,
      y: FIGHT_LANE_Y[teamIndex] ?? FIGHT_LANE_Y[FIGHT_LANE_Y.length - 1]
    };
  }

  private clearTokens(): void {
    for (const token of this.tokens.values()) {
      token.root.destroy(true);
    }
    this.tokens.clear();
  }

  private syncRealtimeProjectiles(projectiles: LiveCombatProjectileState[]): void {
    const activeIds = new Set(projectiles.map((projectile) => projectile.id));

    for (const [id, view] of this.realtimeProjectiles) {
      if (activeIds.has(id)) {
        continue;
      }
      view.node.destroy();
      this.realtimeProjectiles.delete(id);
    }

    for (const projectile of projectiles) {
      let view = this.realtimeProjectiles.get(projectile.id);
      if (!view) {
        const node = createProjectileNode(this, projectile);
        view = { node };
        this.realtimeProjectiles.set(projectile.id, view);
      }

      const screenX = PLAYFIELD_LEFT + projectile.x;
      const screenY = PLAYFIELD_TOP + projectile.y;
      if ("setPosition" in view.node) {
        (view.node as Phaser.GameObjects.Shape).setPosition(screenX, screenY);
      }
      if ("setAngle" in view.node) {
        (view.node as Phaser.GameObjects.Shape).setAngle(
          Phaser.Math.RadToDeg(Math.atan2(projectile.vy, projectile.vx))
        );
      }
    }
  }

  private clearRealtimeProjectiles(): void {
    for (const view of this.realtimeProjectiles.values()) {
      view.node.destroy();
    }
    this.realtimeProjectiles.clear();
  }
}

function redrawFigure(token: TokenView): void {
  const { figure, participant, missingLimbs } = token;
  const color = Phaser.Display.Color.HexStringToColor(participant.color).color;
  figure.clear();
  figure.lineStyle(participant.role === "beast" ? 5 : 4, color, 1);
  figure.fillStyle(lighten(color, 10), participant.role === "beast" ? 0.22 : 0.12);

  if (participant.role === "beast") {
    drawBeast(figure, participant);
    return;
  }

  const stanceOffset = resolveStanceOffset(participant.style);
  const armSpread = resolveArmSpread(participant.style);

  figure.strokeCircle(0, -22, 10);
  figure.fillTriangle(-6, -12, 6, -12, 0, 10);
  figure.beginPath();
  figure.moveTo(0, -12);
  figure.lineTo(0, 14);
  if (!missingLimbs.has("leftArm")) {
    figure.moveTo(0, -6);
    figure.lineTo(-armSpread, 4);
  }
  if (!missingLimbs.has("rightArm")) {
    figure.moveTo(0, -6);
    figure.lineTo(armSpread + stanceOffset, 4);
  }
  if (!missingLimbs.has("leftLeg")) {
    figure.moveTo(0, 14);
    figure.lineTo(-10, 30);
  }
  if (!missingLimbs.has("rightLeg")) {
    figure.moveTo(0, 14);
    figure.lineTo(12 + stanceOffset * 0.5, 30);
  }
  figure.strokePath();

  if (!missingLimbs.has("rightArm")) {
    drawWeapon(figure, participant.weapon, color, armSpread + stanceOffset);
  }
  if (!missingLimbs.has("leftArm")) {
    drawShield(figure, participant.shield, color);
  }
}

function drawBeast(
  graphics: Phaser.GameObjects.Graphics,
  participant: BroadcastParticipant
): void {
  graphics.fillEllipse(0, 2, 44, 22);
  graphics.strokeEllipse(0, 2, 44, 22);
  graphics.fillCircle(18, -12, 10);
  graphics.strokeCircle(18, -12, 10);
  graphics.beginPath();
  graphics.moveTo(-18, 8);
  graphics.lineTo(-22, 26);
  graphics.moveTo(-4, 8);
  graphics.lineTo(-8, 28);
  graphics.moveTo(10, 8);
  graphics.lineTo(6, 28);
  graphics.moveTo(24, 4);
  graphics.lineTo(20, 26);
  graphics.moveTo(-20, -2);
  graphics.lineTo(-32, -12);
  graphics.moveTo(24, -18);
  graphics.lineTo(30, -28);
  graphics.lineTo(36, -16);
  graphics.strokePath();
  if (participant.weapon.includes("bone")) {
    graphics.fillCircle(34, -16, 3);
  }
}

function drawWeapon(
  graphics: Phaser.GameObjects.Graphics,
  weapon: string,
  color: number,
  armSpread: number
): void {
  graphics.lineStyle(3, lighten(color, 35), 1);

  if (weapon.includes("bow")) {
    graphics.strokeEllipse(armSpread + 4, 0, 10, 24);
    graphics.lineBetween(armSpread - 1, -12, armSpread - 1, 12);
    return;
  }

  if (weapon.includes("spear")) {
    graphics.lineBetween(armSpread - 4, -10, armSpread + 12, 24);
    graphics.fillTriangle(armSpread + 10, 18, armSpread + 18, 28, armSpread + 8, 30);
    return;
  }

  if (weapon.includes("pistols")) {
    graphics.lineBetween(armSpread - 2, 2, armSpread + 10, -2);
    graphics.lineBetween(armSpread, 7, armSpread + 12, 5);
    return;
  }

  if (weapon.includes("hammer") || weapon.includes("mace")) {
    graphics.lineBetween(armSpread - 2, -2, armSpread + 8, 18);
    graphics.fillRect(armSpread + 4, 16, 10, 6);
    return;
  }

  graphics.lineBetween(armSpread - 2, -2, armSpread + 10, 18);
}

function drawShield(
  graphics: Phaser.GameObjects.Graphics,
  shield: string,
  color: number
): void {
  if (shield === "none") {
    return;
  }

  graphics.lineStyle(3, lighten(color, 25), 1);
  graphics.fillStyle(lighten(color, 10), 0.12);

  if (shield === "buckler") {
    graphics.fillCircle(-18, 2, 6);
    graphics.strokeCircle(-18, 2, 6);
    return;
  }

  graphics.fillRoundedRect(-28, -10, 14, 24, 6);
  graphics.strokeRoundedRect(-28, -10, 14, 24, 6);
}

function resolveStanceOffset(style: string): number {
  if (style.includes("wrestling") || style.includes("grappling")) {
    return -4;
  }
  if (style.includes("shooting") || style.includes("counter")) {
    return 4;
  }
  if (style.includes("parkour")) {
    return 6;
  }
  return 0;
}

function resolveArmSpread(style: string): number {
  if (style.includes("sword") || style.includes("kick")) {
    return 18;
  }
  if (style.includes("mma") || style.includes("boxing")) {
    return 15;
  }
  return 13;
}

function limbOrigin(x: number, y: number, limb: LimbName): Phaser.Math.Vector2 {
  switch (limb) {
    case "leftArm":
      return new Phaser.Math.Vector2(x - 16, y - 4);
    case "rightArm":
      return new Phaser.Math.Vector2(x + 16, y - 2);
    case "leftLeg":
      return new Phaser.Math.Vector2(x - 8, y + 18);
    case "rightLeg":
      return new Phaser.Math.Vector2(x + 10, y + 18);
    default:
      return new Phaser.Math.Vector2(x, y);
  }
}

function lighten(color: number, amount: number): number {
  const rgb = Phaser.Display.Color.IntegerToRGB(color);
  return Phaser.Display.Color.GetColor(
    Math.min(255, rgb.r + amount),
    Math.min(255, rgb.g + amount),
    Math.min(255, rgb.b + amount)
  );
}

function buildScoreLine(teamScores: Map<number, number>): string {
  return `Team Alpha ${teamScores.get(0) ?? 0} - ${teamScores.get(1) ?? 0} Team Omega`;
}

function truncate(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length - 1)}...` : value;
}

function createProjectileNode(
  scene: Phaser.Scene,
  projectile: LiveCombatProjectileState
): Phaser.GameObjects.GameObject {
  switch (projectile.kind) {
    case "arrow": {
      const arrow = scene.add.rectangle(0, 0, 14, 3, projectile.color, 1);
      arrow.setStrokeStyle(1, 0xf8f1d4);
      return arrow;
    }
    case "spear": {
      const spear = scene.add.rectangle(0, 0, 18, 4, projectile.color, 1);
      spear.setStrokeStyle(1, 0xe8f3ff);
      return spear;
    }
    case "chain": {
      const chain = scene.add.ellipse(0, 0, 12, 6, projectile.color, 1);
      chain.setStrokeStyle(1, 0xf3e7ff);
      return chain;
    }
    default: {
      const bullet = scene.add.rectangle(0, 0, 10, 3, projectile.color, 1);
      bullet.setStrokeStyle(1, 0xfff8d6);
      return bullet;
    }
  }
}

function resolveWeaponProfile(weapon: string, style: string): WeaponProfile {
  if (weapon.includes("pistols")) {
    return {
      kind: "firearm",
      effectColor: 0xfff1a8,
      closeRange: false,
      bloodBonus: 1,
      shake: 1,
      limbChance: 0.22
    };
  }

  if (weapon.includes("bow")) {
    return {
      kind: "bow",
      effectColor: 0xa0ffea,
      closeRange: false,
      bloodBonus: 1,
      shake: 1,
      limbChance: 0.24
    };
  }

  if (weapon.includes("spear")) {
    return {
      kind: "spear",
      effectColor: 0x8dc3ff,
      closeRange: true,
      bloodBonus: 2,
      shake: 1,
      limbChance: 0.46
    };
  }

  if (weapon.includes("chain")) {
    return {
      kind: "chain",
      effectColor: 0xe0c3ff,
      closeRange: true,
      bloodBonus: 2,
      shake: 2,
      limbChance: 0.52
    };
  }

  if (weapon.includes("hammer") || weapon.includes("mace") || weapon.includes("baton")) {
    return {
      kind: "heavy",
      effectColor: 0xffb47a,
      closeRange: true,
      bloodBonus: 1,
      shake: 3,
      limbChance: 0.34
    };
  }

  if (style.includes("wrestling") || style.includes("grappling") || style.includes("mma")) {
    return {
      kind: "grapple",
      effectColor: 0x7dffca,
      closeRange: true,
      bloodBonus: 0,
      shake: 2,
      limbChance: 0.18
    };
  }

  return {
    kind: "blade",
    effectColor: 0xfff1d0,
    closeRange: true,
    bloodBonus: 2,
    shake: 2,
    limbChance: 0.5
  };
}

function resolveModePalette(kind: BroadcastMatch["kind"]): ModePalette {
  switch (kind) {
    case "relay-race":
      return { accent: 0x7db4ff, border: 0x9ad4ff };
    case "dodgeball":
      return { accent: 0xff6b6b, border: 0xff9b7a };
    case "streetball":
      return { accent: 0xffb347, border: 0xf4d19b };
    case "beast-hunt":
      return { accent: 0x93d379, border: 0xb4f0a1 };
    default:
      return { accent: 0xffb47a, border: 0xffd98a };
  }
}

function resolveModeLabel(kind: BroadcastMatch["kind"]): ModeLabel {
  switch (kind) {
    case "relay-race":
      return { badge: "RELAY RACE" };
    case "dodgeball":
      return { badge: "DODGEBALL" };
    case "streetball":
      return { badge: "STREETBALL" };
    case "team-brawl":
      return { badge: "TEAM BRAWL" };
    case "beast-hunt":
      return { badge: "BEAST HUNT" };
    default:
      return { badge: "IRON DUEL" };
  }
}

function buildMatchIntroCommentary(
  broadcast: BroadcastMatch,
  announcerStyle: AnnouncerStyle
): CommentaryCall {
  const accent = resolveModePalette(broadcast.kind).accent;
  const deskLabel = announcerStyleLabel(announcerStyle);

  if (announcerStyle === "pit-voice") {
    switch (broadcast.kind) {
      case "relay-race":
        return {
          headline: "The Lanes Awaken",
          subline: `${deskLabel} calls ${broadcast.arena}. ${broadcast.ruleLine}`,
          accent,
          holdMs: 1800
        };
      case "streetball":
        return {
          headline: "Blacktop Under Lights",
          subline: `${broadcast.arena} opens with sharper elbows tonight.`,
          accent,
          holdMs: 1800
        };
      case "dodgeball":
        return {
          headline: "Center Line Tension",
          subline: `${broadcast.arena} resets. The first clean hit will wake the room.`,
          accent,
          holdMs: 1800
        };
      case "beast-hunt":
        return {
          headline: "The Beast Gate Opens",
          subline: `${broadcast.arena} goes cold. ${broadcast.summary}`,
          accent,
          holdMs: 1900
        };
      default:
        return {
          headline: "Steel Meets Bone",
          subline: `${broadcast.arena} prepares another hard lesson.`,
          accent,
          holdMs: 1800
        };
    }
  }

  if (announcerStyle === "night-hype") {
    switch (broadcast.kind) {
      case "relay-race":
        return {
          headline: "Track Heat Live",
          subline: `${broadcast.arena} is buzzing and the lanes are open.`,
          accent,
          holdMs: 1600
        };
      case "streetball":
        return {
          headline: "Street Lights Up",
          subline: `${broadcast.arena} is hot and the court is live right now.`,
          accent,
          holdMs: 1600
        };
      case "dodgeball":
        return {
          headline: "Gym Riot Ready",
          subline: `${broadcast.arena} is loaded at center line. ${broadcast.ruleLine}`,
          accent,
          holdMs: 1600
        };
      case "beast-hunt":
        return {
          headline: "Monster Night Begins",
          subline: `${broadcast.summary} Stay with us because this one gets weird fast.`,
          accent,
          holdMs: 1750
        };
      default:
        return {
          headline: "Main Card Live",
          subline: `${broadcast.arena} is hot and somebody is about to own the feed.`,
          accent,
          holdMs: 1600
        };
    }
  }

  switch (broadcast.kind) {
    case "relay-race":
      return {
        headline: "Track Cameras Live",
        subline: `${broadcast.arena} opens the lanes. ${broadcast.ruleLine}`,
        accent,
        holdMs: 1700
      };
    case "streetball":
      return {
        headline: "Blacktop Broadcast",
        subline: `${broadcast.arena} is live. ${broadcast.summary}`,
        accent,
        holdMs: 1700
      };
    case "dodgeball":
      return {
        headline: "Gym Floor Ready",
        subline: `${broadcast.arena} resets at center line. ${broadcast.ruleLine}`,
        accent,
        holdMs: 1700
      };
    case "beast-hunt":
      return {
        headline: "The Hunt Is Open",
        subline: `${broadcast.arena} goes dark. ${broadcast.summary}`,
        accent,
        holdMs: 1800
      };
    case "team-brawl":
      return {
        headline: broadcast.isShowcase ? "Feature Teams Walk Out" : "Teams To Center",
        subline: `${broadcast.arena} loads a full squad clash. ${broadcast.ruleLine}`,
        accent,
        holdMs: 1700
      };
    default:
      return {
        headline: broadcast.isShowcase ? "Main Event Walkout" : "Duel Cameras Up",
        subline: `${broadcast.arena}. ${broadcast.ruleLine}`,
        accent,
        holdMs: 1700
      };
  }
}

function buildIntermissionCommentary(
  broadcast: BroadcastMatch,
  announcerStyle: AnnouncerStyle
): CommentaryCall {
  const winnerSummary =
    broadcast.winnerLabels.length > 0
      ? `Winner(s): ${broadcast.winnerLabels.join(", ")}.`
      : "No clear winners were called.";

  if (announcerStyle === "pit-voice") {
    return {
      headline: "Desk In The Dark",
      subline: `${winnerSummary} The arena hands us a breath before the next ordeal.`,
      accent: resolveModePalette(broadcast.kind).accent,
      holdMs: 2300
    };
  }

  if (announcerStyle === "night-hype") {
    return {
      headline: "Quick Reset",
      subline: `${winnerSummary} Stay locked in. The next one is already on deck.`,
      accent: resolveModePalette(broadcast.kind).accent,
      holdMs: 2100
    };
  }

  return {
    headline: "Desk Reset",
    subline: `${winnerSummary} The next matchup is loading now.`,
    accent: resolveModePalette(broadcast.kind).accent,
    holdMs: 2200
  };
}

function buildEventCommentary(
  broadcast: BroadcastMatch,
  event: MatchEvent,
  announcerStyle: AnnouncerStyle,
  actorLabel?: string,
  targetLabel?: string
): CommentaryCall | null {
  const modeAccent = resolveModePalette(broadcast.kind).accent;
  const actorShort = actorLabel ? truncate(actorLabel, 18) : undefined;
  const targetShort = targetLabel ? truncate(targetLabel, 18) : undefined;

  switch (event.type) {
    case "attack":
      if ((event.value ?? 0) < 8) {
        return null;
      }
      if (announcerStyle === "pit-voice") {
        return {
          headline: broadcast.kind === "beast-hunt" ? "Fangs Find Flesh" : "Brutal Contact",
          subline: event.text,
          accent: 0xffb47a,
          holdMs: 1450
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: actorShort ? `${actorShort} Brings Heat` : "Big Hit Landed",
          subline: event.text,
          accent: 0xffb47a,
          holdMs: 1350
        };
      }
      return {
        headline: broadcast.kind === "beast-hunt" ? "Monster Contact" : "Heavy Contact",
        subline: event.text,
        accent: 0xffb47a,
        holdMs: 1350
      };
    case "block":
      if ((event.value ?? 0) < 7) {
        return null;
      }
      if (announcerStyle === "pit-voice") {
        return {
          headline: "Shield Holds",
          subline: event.text,
          accent: 0x8dc3ff,
          holdMs: 1250
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: "No Fly Zone",
          subline: event.text,
          accent: 0x8dc3ff,
          holdMs: 1200
        };
      }
      return {
        headline: "Stonewall Defense",
        subline: event.text,
        accent: 0x8dc3ff,
        holdMs: 1200
      };
    case "score":
      if (broadcast.kind === "streetball") {
        if (announcerStyle === "pit-voice") {
          return {
            headline: (event.value ?? 1) > 1 ? "The Arc Cuts Deep" : "Points Draw Blood",
            subline: event.text,
            accent: 0xffb347,
            holdMs: 1500
          };
        }
        if (announcerStyle === "night-hype") {
          return {
            headline: (event.value ?? 1) > 1 ? "Heat Check Money" : "Bucket Drops",
            subline: event.text,
            accent: 0xffb347,
            holdMs: 1500
          };
        }
        return {
          headline:
            (event.value ?? 1) > 1
              ? "Deep Shot Drops"
              : `Bucket For ${resolveTeamLabel(event.team)}`,
          subline: event.text,
          accent: 0xffb347,
          holdMs: 1500
        };
      }
      if (broadcast.kind === "dodgeball") {
        if (announcerStyle === "pit-voice") {
          return {
            headline: "Ball Finds A Body",
            subline: event.text,
            accent: 0xff6b6b,
            holdMs: 1500
          };
        }
        if (announcerStyle === "night-hype") {
          return {
            headline: "Tag On The Tape",
            subline: event.text,
            accent: 0xff6b6b,
            holdMs: 1500
          };
        }
        return {
          headline: "Direct Hit",
          subline: event.text,
          accent: 0xff6b6b,
          holdMs: 1500
        };
      }
      if (announcerStyle === "pit-voice") {
        return {
          headline: "Scoreline Shifts",
          subline: event.text,
          accent: modeAccent,
          holdMs: 1450
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: "Board Lights Up",
          subline: event.text,
          accent: modeAccent,
          holdMs: 1450
        };
      }
      return {
        headline: "Point On The Board",
        subline: event.text,
        accent: modeAccent,
        holdMs: 1450
      };
    case "race":
      if ((event.value ?? 0) < 12) {
        return null;
      }
      if (announcerStyle === "pit-voice") {
        return {
          headline: actorShort ? `${actorShort} Breaks Loose` : "Stride Opens Up",
          subline: event.text,
          accent: 0x7db4ff,
          holdMs: 1250
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: actorShort ? `${actorShort} Hits Turbo` : "Big Burst",
          subline: event.text,
          accent: 0x7db4ff,
          holdMs: 1250
        };
      }
      return {
        headline: actorShort ? `${actorShort} Surges` : "Burst Of Speed",
        subline: event.text,
        accent: 0x7db4ff,
        holdMs: 1250
      };
    case "hazard":
      if (announcerStyle === "pit-voice") {
        return {
          headline: broadcast.kind === "beast-hunt" ? "The Pit Bites Back" : "Arena Turns Cruel",
          subline: event.text,
          accent: 0xffd166,
          holdMs: 1800
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: "Chaos On Cue",
          subline: event.text,
          accent: 0xffd166,
          holdMs: 1800
        };
      }
      return {
        headline: broadcast.kind === "beast-hunt" ? "Arena Turns Wild" : "Arena Twist",
        subline: event.text,
        accent: 0xffd166,
        holdMs: 1800
      };
    case "death":
      if (announcerStyle === "pit-voice") {
        return {
          headline: "A Name Falls Silent",
          subline:
            actorShort && targetShort
              ? `${actorShort} ends ${targetShort}.`
              : event.text,
          accent: 0xff6b6b,
          holdMs: 2300
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: "That Ends The Night",
          subline:
            actorShort && targetShort
              ? `${actorShort} just erased ${targetShort}.`
              : event.text,
          accent: 0xff6b6b,
          holdMs: 2200
        };
      }
      return {
        headline: broadcast.isLethal ? "Fatal Finish" : "Career Ends Here",
        subline:
          actorShort && targetShort
            ? `${actorShort} drops ${targetShort}.`
            : event.text,
        accent: 0xff6b6b,
        holdMs: 2200
      };
    case "finish":
      if (broadcast.kind === "relay-race") {
        if (announcerStyle === "pit-voice") {
          return {
            headline: "Tape Torn Open",
            subline: event.text,
            accent: 0x7db4ff,
            holdMs: 1800
          };
        }
        if (announcerStyle === "night-hype") {
          return {
            headline: "Finish Line Flash",
            subline: event.text,
            accent: 0x7db4ff,
            holdMs: 1800
          };
        }
        return {
          headline: "Ribbon Broken",
          subline: event.text,
          accent: 0x7db4ff,
          holdMs: 1800
        };
      }
      if (announcerStyle === "pit-voice") {
        return {
          headline:
            broadcast.category === "sport"
              ? `${resolveTeamLabel(event.team)} Buries It`
              : "The Ref Has Seen Enough",
          subline: event.text,
          accent: modeAccent,
          holdMs: 1700
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline:
            broadcast.category === "sport"
              ? `${resolveTeamLabel(event.team)} Shuts The Door`
              : "Wrap It Up",
          subline: event.text,
          accent: modeAccent,
          holdMs: 1700
        };
      }
      return {
        headline:
          broadcast.category === "sport"
            ? `${resolveTeamLabel(event.team)} Seals It`
            : "Fight Stopped",
        subline: event.text,
        accent: modeAccent,
        holdMs: 1700
      };
    case "loot":
      if (announcerStyle === "pit-voice") {
        return {
          headline: actorShort ? `${actorShort} Claims The Spoils` : "Spoils Taken",
          subline: event.text,
          accent: 0xffd166,
          holdMs: 1500
        };
      }
      if (announcerStyle === "night-hype") {
        return {
          headline: actorShort ? `${actorShort} Levels Up` : "Prize Grab",
          subline: event.text,
          accent: 0xffd166,
          holdMs: 1500
        };
      }
      return {
        headline: actorShort ? `${actorShort} Cashes In` : "Prize Claimed",
        subline: event.text,
        accent: 0xffd166,
        holdMs: 1500
      };
    default:
      return null;
  }
}

function resolveTeamLabel(team?: number): string {
  if (team === 0) {
    return "Alpha";
  }
  if (team === 1) {
    return "Omega";
  }
  return "The Field";
}

function countActiveByTeam(tokens: Map<string, TokenView>, team: number): number {
  return [...tokens.values()].filter(
    (token) => token.participant.team === team && token.currentHp > 0
  ).length;
}

function averageProgressByTeam(tokens: Map<string, TokenView>, team: number): number {
  const teamTokens = [...tokens.values()].filter((token) => token.participant.team === team);
  if (teamTokens.length === 0) {
    return 0;
  }

  const average = teamTokens.reduce((total, token) => total + token.progress, 0) / teamTokens.length;
  return Math.round(average);
}
