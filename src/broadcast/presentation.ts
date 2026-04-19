export type AnnouncerStyle = "network-pro" | "pit-voice" | "night-hype";

export interface BroadcastPresentationSettings {
  masterVolume: number;
  crowdVolume: number;
  effectsVolume: number;
  ambienceVolume: number;
  announcerStyle: AnnouncerStyle;
}

export interface AnnouncerStyleOption {
  value: AnnouncerStyle;
  label: string;
  summary: string;
}

export const DEFAULT_BROADCAST_SETTINGS: BroadcastPresentationSettings = {
  masterVolume: 0.82,
  crowdVolume: 0.56,
  effectsVolume: 0.84,
  ambienceVolume: 0.62,
  announcerStyle: "network-pro"
};

export const ANNOUNCER_STYLE_OPTIONS: AnnouncerStyleOption[] = [
  {
    value: "network-pro",
    label: "Network Pro",
    summary: "Clean play-by-play with polished desk language and balanced mix."
  },
  {
    value: "pit-voice",
    label: "Pit Voice",
    summary: "Grimmer arena calls with heavier danger cues and darker atmosphere."
  },
  {
    value: "night-hype",
    label: "Night Hype",
    summary: "Flashy late-night energy with louder momentum swings and bigger reactions."
  }
];

export function sanitizeBroadcastSettings(
  input?: Partial<BroadcastPresentationSettings> | null
): BroadcastPresentationSettings {
  return {
    masterVolume: clampVolume(input?.masterVolume, DEFAULT_BROADCAST_SETTINGS.masterVolume),
    crowdVolume: clampVolume(input?.crowdVolume, DEFAULT_BROADCAST_SETTINGS.crowdVolume),
    effectsVolume: clampVolume(input?.effectsVolume, DEFAULT_BROADCAST_SETTINGS.effectsVolume),
    ambienceVolume: clampVolume(input?.ambienceVolume, DEFAULT_BROADCAST_SETTINGS.ambienceVolume),
    announcerStyle: isAnnouncerStyle(input?.announcerStyle)
      ? input.announcerStyle
      : DEFAULT_BROADCAST_SETTINGS.announcerStyle
  };
}

export function announcerStyleLabel(style: AnnouncerStyle): string {
  return (
    ANNOUNCER_STYLE_OPTIONS.find((option) => option.value === style)?.label ??
    ANNOUNCER_STYLE_OPTIONS[0].label
  );
}

export function announcerStyleSummary(style: AnnouncerStyle): string {
  return (
    ANNOUNCER_STYLE_OPTIONS.find((option) => option.value === style)?.summary ??
    ANNOUNCER_STYLE_OPTIONS[0].summary
  );
}

function isAnnouncerStyle(value: unknown): value is AnnouncerStyle {
  return ANNOUNCER_STYLE_OPTIONS.some((option) => option.value === value);
}

function clampVolume(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return fallback;
  }

  return Math.min(1, Math.max(0, value));
}
