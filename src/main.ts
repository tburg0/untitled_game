import Phaser from "phaser";
import QRCode from "qrcode";
import "./styles.css";
import { BroadcastAudio } from "./audio/BroadcastAudio";
import {
  ANNOUNCER_STYLE_OPTIONS,
  announcerStyleLabel,
  announcerStyleSummary,
  DEFAULT_BROADCAST_SETTINGS,
  sanitizeBroadcastSettings,
  type BroadcastPresentationSettings
} from "./broadcast/presentation";
import {
  ARCHETYPES,
  PERSONALITIES,
  SHIELDS,
  SPORTS,
  STYLES,
  TEMPERAMENTS,
  WEAPONS
} from "./game/simulation/content";
import type {
  CreateFighterResponse,
  LeagueApiSnapshot,
  LiveBroadcastState
} from "./game/simulation/api";
import {
  type CreateFighterInput,
  type LeagueDashboard
} from "./game/simulation/engine";
import type { Fighter } from "./game/simulation/types";
import { BroadcastScene } from "./phaser/BroadcastScene";

type RouteMode = "broadcast" | "league";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("App root not found.");
}

if (window.location.pathname === "/") {
  window.history.replaceState({}, "", "/league");
}

const routeMode = resolveRouteMode();
app.innerHTML = routeMode === "broadcast" ? createBroadcastShell() : createLeagueShell();
document.body.dataset.route = routeMode;

const API_POLL_MS = 3000;
const BROADCAST_SETTINGS_STORAGE_KEY = "ial-broadcast-settings";
const COMPANION_URL_STORAGE_KEY = "ial-companion-url";

const refs = {
  liveSummary: byId<HTMLParagraphElement>("live-summary"),
  liveMeta: byId<HTMLParagraphElement>("live-meta"),
  ticker: byId<HTMLParagraphElement>("ticker"),
  announcerStyleTag: maybeById<HTMLSpanElement>("announcer-style-tag"),
  announcerStyleNote: maybeById<HTMLParagraphElement>("announcer-style-note"),
  announcerStyle: maybeById<HTMLSelectElement>("announcer-style"),
  masterVolume: maybeById<HTMLInputElement>("master-volume"),
  crowdVolume: maybeById<HTMLInputElement>("crowd-volume"),
  effectsVolume: maybeById<HTMLInputElement>("effects-volume"),
  ambienceVolume: maybeById<HTMLInputElement>("ambience-volume"),
  masterValue: maybeById<HTMLSpanElement>("master-value"),
  crowdValue: maybeById<HTMLSpanElement>("crowd-value"),
  effectsValue: maybeById<HTMLSpanElement>("effects-value"),
  ambienceValue: maybeById<HTMLSpanElement>("ambience-value"),
  audioToggle: maybeById<HTMLButtonElement>("audio-toggle"),
  fullscreenToggle: maybeById<HTMLButtonElement>("fullscreen-toggle"),
  broadcastStageShell: maybeById<HTMLDivElement>("broadcast-stage-shell"),
  qrImage: maybeById<HTMLImageElement>("qr-image"),
  qrLink: maybeById<HTMLAnchorElement>("qr-link"),
  companionUrl: maybeById<HTMLInputElement>("companion-url"),
  metrics: maybeById<HTMLDivElement>("metrics"),
  headlines: maybeById<HTMLDivElement>("headlines"),
  active: maybeById<HTMLDivElement>("active-fighters"),
  hall: maybeById<HTMLDivElement>("hall-of-fame"),
  history: maybeById<HTMLDivElement>("history-feed"),
  memorial: maybeById<HTMLDivElement>("memorial-wall"),
  creatorStatus: maybeById<HTMLParagraphElement>("creator-status"),
  form: maybeById<HTMLFormElement>("creator-form")
};

const broadcastAudio = new BroadcastAudio();
const broadcastScene = new BroadcastScene();
let latestLive: LiveBroadcastState | undefined;
let snapshotPollTimer: number | undefined;
let eventSource: EventSource | undefined;
let broadcastSettings = loadBroadcastSettings();
let audioEnabled = false;
let lastAudioIntroMatchId: string | undefined;

broadcastScene.setEventListener((event) => {
  refs.ticker.textContent = event.text;
  if (audioEnabled && latestLive) {
    broadcastAudio.playEvent(latestLive.broadcast, event);
  }
});

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "arena-stage",
  width: 960,
  height: 540,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: 960,
    height: 540
  },
  scene: [broadcastScene]
});

bindUi();
applyBroadcastSettings();
void refreshQrCode();
void initializeApp();

async function initializeApp(): Promise<void> {
  try {
    const snapshot = await fetchJson<LeagueApiSnapshot>("/api/bootstrap");
    applySnapshot(snapshot);
  } catch {
    refs.liveSummary.textContent = "Waiting for the backend league.";
    refs.liveMeta.textContent = "The server is not responding yet.";
    refs.ticker.textContent = "Run `npm run dev` to boot the always-on league backend.";
  }

  startEventStream();
}

function bindUi(): void {
  [
    refs.masterVolume,
    refs.crowdVolume,
    refs.effectsVolume,
    refs.ambienceVolume
  ].forEach((input) => {
    input?.addEventListener("input", handleSettingsChange);
  });
  refs.announcerStyle?.addEventListener("change", handleSettingsChange);

  refs.audioToggle?.addEventListener("click", async () => {
    try {
      await broadcastAudio.unlock();
      audioEnabled = true;
      broadcastAudio.setRunning(true);
      refs.audioToggle!.textContent = "Audio Live";
      refs.audioToggle!.disabled = true;
      if (latestLive) {
        broadcastAudio.playMatchIntro(latestLive.broadcast);
        lastAudioIntroMatchId = latestLive.broadcast.id;
      }
    } catch {
      refs.audioToggle!.textContent = "Audio Blocked";
    }
  });

  refs.fullscreenToggle?.addEventListener("click", async () => {
    const target = refs.broadcastStageShell ?? document.documentElement;
    if (!document.fullscreenElement) {
      await target.requestFullscreen?.();
      return;
    }
    await document.exitFullscreen();
  });

  refs.companionUrl?.addEventListener("change", async () => {
    saveCompanionUrl(refs.companionUrl?.value ?? "");
    await refreshQrCode();
  });

  refs.form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(refs.form!);
    const fighterInput: CreateFighterInput = {
      name: String(formData.get("name") ?? ""),
      epithet: String(formData.get("epithet") ?? ""),
      hometown: String(formData.get("hometown") ?? ""),
      archetype: String(formData.get("archetype") ?? ""),
      personality: String(formData.get("personality") ?? ""),
      temperament: String(formData.get("temperament") ?? ""),
      preferredSport: String(formData.get("preferredSport") ?? ""),
      style: String(formData.get("style") ?? ""),
      weapon: String(formData.get("weapon") ?? ""),
      shield: String(formData.get("shield") ?? ""),
      signatureMove: String(formData.get("signatureMove") ?? ""),
      quirk: String(formData.get("quirk") ?? ""),
      bio: String(formData.get("bio") ?? ""),
      aggression: Number(formData.get("aggression") ?? 5),
      teamwork: Number(formData.get("teamwork") ?? 5),
      showmanship: Number(formData.get("showmanship") ?? 5),
      survival: Number(formData.get("survival") ?? 5)
    };

    if (refs.creatorStatus) {
      refs.creatorStatus.textContent = "Sending fighter to the live league server...";
    }

    try {
      const result = await postJson<CreateFighterResponse>("/api/fighters", fighterInput);
      renderDashboard(result.dashboard);
      if (refs.creatorStatus) {
        refs.creatorStatus.textContent = `${result.fighter.name} is now queued for the live league.`;
      }
      refs.form?.reset();
    } catch {
      if (refs.creatorStatus) {
        refs.creatorStatus.textContent = "The backend could not save that fighter right now.";
      }
    }
  });
}

function handleSettingsChange(): void {
  broadcastSettings = sanitizeBroadcastSettings({
    masterVolume: sliderValue(refs.masterVolume),
    crowdVolume: sliderValue(refs.crowdVolume),
    effectsVolume: sliderValue(refs.effectsVolume),
    ambienceVolume: sliderValue(refs.ambienceVolume),
    announcerStyle:
      (refs.announcerStyle?.value as BroadcastPresentationSettings["announcerStyle"]) ??
      broadcastSettings.announcerStyle
  });

  saveBroadcastSettings(broadcastSettings);
  applyBroadcastSettings();
  renderLive(latestLive);
}

function applyBroadcastSettings(): void {
  broadcastSettings = sanitizeBroadcastSettings(broadcastSettings);
  setRange(refs.masterVolume, refs.masterValue, broadcastSettings.masterVolume);
  setRange(refs.crowdVolume, refs.crowdValue, broadcastSettings.crowdVolume);
  setRange(refs.effectsVolume, refs.effectsValue, broadcastSettings.effectsVolume);
  setRange(refs.ambienceVolume, refs.ambienceValue, broadcastSettings.ambienceVolume);

  if (refs.announcerStyle) {
    refs.announcerStyle.value = broadcastSettings.announcerStyle;
  }
  if (refs.announcerStyleTag) {
    refs.announcerStyleTag.textContent = announcerStyleLabel(broadcastSettings.announcerStyle);
  }
  if (refs.announcerStyleNote) {
    refs.announcerStyleNote.textContent = announcerStyleSummary(
      broadcastSettings.announcerStyle
    );
  }

  broadcastAudio.updateSettings(broadcastSettings);
  broadcastScene.setAnnouncerStyle(broadcastSettings.announcerStyle);
}

function startEventStream(): void {
  eventSource?.close();

  try {
    eventSource = new EventSource("/api/events");
  } catch {
    startPolling();
    return;
  }

  const stopFallback = () => stopPolling();

  eventSource.addEventListener("snapshot", (raw) => {
    stopFallback();
    const event = JSON.parse((raw as MessageEvent).data) as {
      snapshot: LeagueApiSnapshot;
    };
    applySnapshot(event.snapshot);
  });

  eventSource.addEventListener("live", (raw) => {
    stopFallback();
    const event = JSON.parse((raw as MessageEvent).data) as {
      live: LiveBroadcastState;
    };
    applyLive(event.live);
  });

  eventSource.addEventListener("dashboard", (raw) => {
    stopFallback();
    const event = JSON.parse((raw as MessageEvent).data) as {
      dashboard: LeagueDashboard;
    };
    renderDashboard(event.dashboard);
  });

  eventSource.onerror = () => {
    startPolling();
  };
}

function startPolling(): void {
  if (snapshotPollTimer !== undefined) {
    return;
  }

  snapshotPollTimer = window.setInterval(async () => {
    try {
      const snapshot = await fetchJson<LeagueApiSnapshot>("/api/bootstrap");
      applySnapshot(snapshot);
    } catch {
      // Keep the last known state on screen until the stream comes back.
    }
  }, API_POLL_MS);
}

function stopPolling(): void {
  if (snapshotPollTimer === undefined) {
    return;
  }

  window.clearInterval(snapshotPollTimer);
  snapshotPollTimer = undefined;
}

function applySnapshot(snapshot: LeagueApiSnapshot): void {
  latestLive = snapshot.live;
  renderDashboard(snapshot.dashboard);
  renderLive(snapshot.live);
  syncBroadcast(snapshot.live);
}

function applyLive(live: LiveBroadcastState): void {
  latestLive = live;
  renderLive(live);
  syncBroadcast(live);
}

function syncBroadcast(live: LiveBroadcastState): void {
  broadcastScene.syncLiveState(live);
  if (audioEnabled && lastAudioIntroMatchId !== live.broadcast.id) {
    broadcastAudio.playMatchIntro(live.broadcast);
    lastAudioIntroMatchId = live.broadcast.id;
  }
}

function renderLive(live?: LiveBroadcastState): void {
  if (!live) {
    refs.liveSummary.textContent = "Waiting for the live backend.";
    refs.liveMeta.textContent = "No server snapshot yet.";
    refs.ticker.textContent = "The league server will push updates here once it is online.";
    return;
  }

  const deskLabel = announcerStyleLabel(broadcastSettings.announcerStyle);
  const modeLabel = live.realtime ? "Realtime combat" : "Broadcast replay";
  refs.liveSummary.textContent =
    live.status === "live"
      ? live.broadcast.summary
      : `Intermission after ${live.broadcast.label}. Winners: ${live.broadcast.winnerLabels.join(", ") || "None"}.`;
  refs.liveMeta.textContent = [
    `Season ${live.broadcast.season}`,
    `Match ${live.broadcast.matchIndex}`,
    live.broadcast.scoreLine,
    modeLabel,
    `Desk ${deskLabel}`
  ].join(" | ");

  if (live.realtime && live.combat?.recentEvents.length) {
    refs.ticker.textContent =
      live.combat.recentEvents[live.combat.recentEvents.length - 1]?.text ??
      live.broadcast.summary;
    return;
  }

  refs.ticker.textContent =
    live.status === "live"
      ? live.broadcast.summary
      : "Intermission. The production crew is loading the next matchup.";
}

function renderDashboard(dashboard?: LeagueDashboard): void {
  if (
    !dashboard ||
    !refs.metrics ||
    !refs.headlines ||
    !refs.active ||
    !refs.hall ||
    !refs.history ||
    !refs.memorial
  ) {
    return;
  }

  const fightersById = new Map(
    dashboard.state.fighters.map((fighter) => [fighter.id, fighter])
  );
  const alive = dashboard.state.fighters.filter((fighter) => fighter.isAlive).length;
  const userAlive = dashboard.state.fighters.filter(
    (fighter) => fighter.origin === "user" && fighter.isAlive
  ).length;

  refs.metrics.innerHTML = [
    metricCard("Matches", String(dashboard.state.matchIndex)),
    metricCard("Season", String(dashboard.state.season)),
    metricCard("Alive", String(alive)),
    metricCard("Sidelined", String(dashboard.sidelinedFighters.length)),
    metricCard("User Fighters", String(userAlive)),
    metricCard("Memorials", String(dashboard.state.memorials.length))
  ].join("");

  refs.headlines.innerHTML = dashboard.state.headlines
    .map((headline) => `<p class="headline">${escapeHtml(headline)}</p>`)
    .join("");

  refs.active.innerHTML = dashboard.activeFighters
    .map((fighter) => fighterCard(fighter))
    .join("");

  refs.hall.innerHTML = dashboard.hallOfFame
    .map(
      (fighter, index) => `
        <article class="hall-row">
          <span class="hall-rank">#${index + 1}</span>
          <div>
            <p class="hall-name">${escapeHtml(fighter.name)}</p>
            <p class="hall-meta">${escapeHtml(fighter.origin.toUpperCase())} | Legend ${fighter.legendScore} | ${fighter.stats.wins} wins</p>
          </div>
        </article>
      `
    )
    .join("");

  refs.history.innerHTML = dashboard.state.history
    .slice(0, 8)
    .map(
      (record) => `
        <article class="feed-item">
          <p class="feed-title">${escapeHtml(record.label)} <span>${escapeHtml(record.scoreLine)}</span></p>
          <p class="feed-body">${escapeHtml(record.summary)}</p>
          <p class="feed-meta">Winners: ${escapeHtml(record.winnerLabels.join(", ") || "None")}</p>
        </article>
      `
    )
    .join("");

  refs.memorial.innerHTML = dashboard.state.memorials
    .slice(0, 8)
    .map((memorial) => {
      const fallenFighter = fightersById.get(memorial.fighterId);
      const wins = memorial.wins ?? fallenFighter?.stats.wins ?? 0;
      const losses = memorial.losses ?? fallenFighter?.stats.losses ?? 0;
      const kills = memorial.kills ?? fallenFighter?.stats.kills ?? 0;
      const legendScore = memorial.legendScore ?? fallenFighter?.legendScore ?? 0;
      return `
        <article class="memorial-card">
          <p class="memorial-name">${escapeHtml(memorial.fighterName)}</p>
          <p class="memorial-epithet">${escapeHtml(memorial.epithet ?? fallenFighter?.epithet ?? "")}</p>
          <p class="memorial-meta">${escapeHtml(memorial.origin.toUpperCase())} | Match ${memorial.matchIndex}</p>
          <p class="memorial-record">${wins}-${losses} career record | ${kills} kills | Legend ${legendScore}</p>
          <p class="memorial-cause">${escapeHtml(memorial.cause)}</p>
        </article>
      `;
    })
    .join("");
}

async function refreshQrCode(): Promise<void> {
  if (!refs.qrImage || !refs.qrLink) {
    return;
  }

  const stored = loadCompanionUrl();
  if (refs.companionUrl && refs.companionUrl.value.trim().length === 0) {
    refs.companionUrl.value = stored;
  }

  const base =
    refs.companionUrl?.value.trim() ||
    stored ||
    new URL("/league", window.location.origin).toString();
  const qrDataUrl = await QRCode.toDataURL(base, {
    width: 132,
    margin: 1,
    color: {
      dark: "#07101d",
      light: "#f4f8ff"
    }
  });

  refs.qrImage.src = qrDataUrl;
  refs.qrImage.alt = `QR code for ${base}`;
  refs.qrLink.href = base;
  refs.qrLink.textContent = base.replace(/^https?:\/\//, "");
}

function loadBroadcastSettings(): BroadcastPresentationSettings {
  try {
    const raw = window.localStorage.getItem(BROADCAST_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_BROADCAST_SETTINGS;
    }

    return sanitizeBroadcastSettings(JSON.parse(raw) as Partial<BroadcastPresentationSettings>);
  } catch {
    return DEFAULT_BROADCAST_SETTINGS;
  }
}

function saveBroadcastSettings(settings: BroadcastPresentationSettings): void {
  window.localStorage.setItem(
    BROADCAST_SETTINGS_STORAGE_KEY,
    JSON.stringify(settings)
  );
}

function loadCompanionUrl(): string {
  return window.localStorage.getItem(COMPANION_URL_STORAGE_KEY) ?? "";
}

function saveCompanionUrl(value: string): void {
  window.localStorage.setItem(COMPANION_URL_STORAGE_KEY, value.trim());
}

function resolveRouteMode(): RouteMode {
  return window.location.pathname.startsWith("/broadcast") ? "broadcast" : "league";
}

function createBroadcastShell(): string {
  return `
    <main class="broadcast-page">
      <header class="broadcast-topbar">
        <div>
          <p class="eyebrow">Always-on stream surface</p>
          <h1>Infinite Arena Broadcast</h1>
        </div>
        <nav class="route-links">
          <a href="/league" class="route-link">League Companion</a>
          <button id="audio-toggle" class="play-button">Enable Audio</button>
          <button id="fullscreen-toggle" class="ghost-button">Fullscreen</button>
        </nav>
      </header>

      <section id="broadcast-stage-shell" class="broadcast-stage-shell">
        <div id="arena-stage" class="arena-stage arena-stage-full"></div>
        <div class="broadcast-glass summary-glass">
          <p class="section-label">Live Call</p>
          <p id="live-summary" class="live-summary">Connecting to the backend league stream.</p>
          <p id="live-meta" class="live-meta">No server snapshot yet.</p>
          <p id="ticker" class="ticker">The stream is waiting on the backend.</p>
        </div>
        <aside class="broadcast-glass qr-glass">
          <p class="section-label">Viewer Link</p>
          <img id="qr-image" class="qr-image" alt="League QR code" />
          <a id="qr-link" class="qr-link" href="/league">/league</a>
          <label class="companion-field" for="companion-url">
            Companion URL
            <input id="companion-url" type="text" placeholder="https://your-public-league-url/league" />
          </label>
          <p class="qr-note">Point this QR at the public league page where viewers can create fighters and read records.</p>
        </aside>
      </section>

      <section class="broadcast-dock">
        <article class="broadcast-settings-card dock-card">
          <p class="settings-title">Announcer Desk</p>
          <div class="desk-chip">
            <span id="announcer-style-tag" class="desk-chip-value">Network Pro</span>
          </div>
          <select id="announcer-style">${announcerStyleOptions()}</select>
          <p id="announcer-style-note" class="setting-note">Clean play-by-play with polished desk language and balanced mix.</p>
        </article>
        <article class="broadcast-settings-card dock-card">
          <p class="settings-title">Broadcast Mix</p>
          <label class="setting-row" for="master-volume">
            <span>Master</span>
            <span id="master-value" class="setting-value">82%</span>
          </label>
          <input id="master-volume" type="range" min="0" max="100" value="82" />
          <label class="setting-row" for="crowd-volume">
            <span>Crowd</span>
            <span id="crowd-value" class="setting-value">56%</span>
          </label>
          <input id="crowd-volume" type="range" min="0" max="100" value="56" />
          <label class="setting-row" for="effects-volume">
            <span>Action FX</span>
            <span id="effects-value" class="setting-value">84%</span>
          </label>
          <input id="effects-volume" type="range" min="0" max="100" value="84" />
          <label class="setting-row" for="ambience-volume">
            <span>Atmosphere</span>
            <span id="ambience-value" class="setting-value">62%</span>
          </label>
          <input id="ambience-volume" type="range" min="0" max="100" value="62" />
        </article>
      </section>
    </main>
  `;
}

function createLeagueShell(): string {
  return `
    <main class="page">
      <header class="masthead">
        <div>
          <p class="eyebrow">24/7 spectator simulation</p>
          <h1>Infinite Arena League</h1>
          <p class="subhead">This is the companion surface for viewers: create fighters, track the live roster, read memorials, and follow the history while the separate broadcast route stays stream-ready.</p>
        </div>
        <nav class="route-links">
          <a href="/broadcast" class="route-link">Open Broadcast View</a>
        </nav>
      </header>

      <section class="hero-grid">
        <article class="broadcast-card">
          <div id="arena-stage" class="arena-stage"></div>
          <div class="broadcast-copy">
            <div class="broadcast-copy-top">
              <div>
                <p class="section-label">Live Call</p>
                <p id="live-summary" class="live-summary">Connecting to the backend league stream.</p>
                <p id="live-meta" class="live-meta">No server snapshot yet.</p>
              </div>
              <div class="desk-pill">
                <p class="desk-pill-label">Desk</p>
                <span id="announcer-style-tag" class="desk-pill-value">Network Pro</span>
              </div>
            </div>
            <p id="ticker" class="ticker">The league companion is waiting on the backend.</p>
          </div>
        </article>

        <aside class="creator-card">
          <p class="section-label">Create A Fighter</p>
          <form id="creator-form" class="creator-form">
            <input name="name" placeholder="Name" />
            <input name="epithet" placeholder="Epithet" />
            <input name="hometown" placeholder="Hometown" />
            <input name="signatureMove" placeholder="Signature move" />
            <input name="quirk" placeholder="Quirk" />
            <select name="archetype">${optionList(ARCHETYPES)}</select>
            <select name="personality">${optionList(PERSONALITIES)}</select>
            <select name="temperament">${optionList(TEMPERAMENTS)}</select>
            <select name="preferredSport">${optionList(SPORTS)}</select>
            <select name="style">${optionList(STYLES)}</select>
            <select name="weapon">${optionList(WEAPONS)}</select>
            <select name="shield">${optionList(SHIELDS)}</select>
            <label> aggression <input type="range" min="1" max="10" value="6" name="aggression" /></label>
            <label> teamwork <input type="range" min="1" max="10" value="5" name="teamwork" /></label>
            <label> showmanship <input type="range" min="1" max="10" value="6" name="showmanship" /></label>
            <label> survival <input type="range" min="1" max="10" value="6" name="survival" /></label>
            <textarea name="bio" rows="4" placeholder="Backstory and personality notes"></textarea>
            <button type="submit" class="submit-button">Add Fighter</button>
          </form>
          <p id="creator-status" class="creator-status">New fighters are created on the server and added to the live queue.</p>
        </aside>
      </section>

      <section id="metrics" class="metrics-grid"></section>

      <section class="story-grid">
        <article class="panel">
          <p class="section-label">Headlines</p>
          <div id="headlines" class="headline-stack"></div>
        </article>
        <article class="panel">
          <p class="section-label">Active Queue</p>
          <div id="active-fighters" class="fighter-list"></div>
        </article>
        <article class="panel">
          <p class="section-label">Hall Of Fame</p>
          <div id="hall-of-fame" class="hall-list"></div>
        </article>
        <article class="panel">
          <p class="section-label">Recent Match Log</p>
          <div id="history-feed" class="feed-list"></div>
        </article>
        <article class="panel wide">
          <p class="section-label">Memorial Wall</p>
          <div id="memorial-wall" class="memorial-list"></div>
        </article>
      </section>
    </main>
  `;
}

function setRange(
  input: HTMLInputElement | null,
  label: HTMLSpanElement | null,
  value: number
): void {
  if (input) {
    input.value = percentValue(value);
  }
  if (label) {
    label.textContent = `${percentValue(value)}%`;
  }
}

function fighterCard(fighter: Fighter): string {
  return `
    <article class="fighter-card">
      <p class="fighter-name">${escapeHtml(fighter.name)} <span class="tag">${escapeHtml(fighter.origin.toUpperCase())}</span></p>
      <p class="fighter-epithet">${escapeHtml(fighter.epithet)}</p>
      <p class="fighter-meta">${escapeHtml(fighter.style)} | ${escapeHtml(fighter.weapon)} | ${escapeHtml(fighter.preferredSport)}</p>
      <p class="fighter-stats">${fighter.stats.wins}-${fighter.stats.losses} record | ${fighter.stats.kills} kills | ${fighter.loot.length} loot</p>
    </article>
  `;
}

function metricCard(label: string, value: string): string {
  return `
    <article class="metric-card">
      <p class="metric-value">${escapeHtml(value)}</p>
      <p class="metric-label">${escapeHtml(label)}</p>
    </article>
  `;
}

function optionList(values: string[]): string {
  return values
    .map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`)
    .join("");
}

function announcerStyleOptions(): string {
  return ANNOUNCER_STYLE_OPTIONS.map(
    (option) =>
      `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`
  ).join("");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element: ${id}`);
  }
  return element as T;
}

function maybeById<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function sliderValue(input: HTMLInputElement | null): number {
  return Math.max(0, Math.min(100, Number(input?.value ?? 0) || 0)) / 100;
}

function percentValue(volume: number): string {
  return String(Math.round(volume * 100));
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json"
    }
  });

  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }

  return (await response.json()) as T;
}

async function postJson<T>(url: string, payload: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }

  return (await response.json()) as T;
}
