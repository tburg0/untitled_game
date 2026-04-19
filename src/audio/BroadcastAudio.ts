import {
  DEFAULT_BROADCAST_SETTINGS,
  sanitizeBroadcastSettings,
  type AnnouncerStyle,
  type BroadcastPresentationSettings
} from "../broadcast/presentation";
import type { BroadcastMatch, MatchEvent } from "../game/simulation/types";

type AmbientStopper = () => void;
type AudioBus = "effects" | "ambience" | "crowd";

interface AmbientPalette {
  tones: Array<{ frequency: number; gain: number; lfoRate: number; type: OscillatorType }>;
  noiseFrequency: number;
  noiseGain: number;
  crowdFrequency: number;
  crowdGain: number;
}

interface AnnouncerAudioProfile {
  pitch: number;
  introWave: OscillatorType;
  combatWave: OscillatorType;
  sportWave: OscillatorType;
  hazardWave: OscillatorType;
  punch: number;
  ambienceLift: number;
  crowdLift: number;
}

export class BroadcastAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private effectsBus?: GainNode;
  private ambienceBus?: GainNode;
  private crowdBus?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private ambienceStops: AmbientStopper[] = [];
  private settings: BroadcastPresentationSettings = DEFAULT_BROADCAST_SETTINGS;

  async unlock(): Promise<void> {
    if (typeof window === "undefined" || typeof AudioContext === "undefined") {
      return;
    }

    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.effectsBus = this.context.createGain();
      this.ambienceBus = this.context.createGain();
      this.crowdBus = this.context.createGain();

      this.effectsBus.connect(this.master);
      this.ambienceBus.connect(this.master);
      this.crowdBus.connect(this.master);
      this.master.connect(this.context.destination);
      this.applyMixSettings();
    }

    if (this.context.state === "suspended") {
      await this.context.resume();
    }
  }

  updateSettings(settings: BroadcastPresentationSettings): void {
    this.settings = sanitizeBroadcastSettings(settings);
    this.applyMixSettings();
  }

  setRunning(active: boolean): void {
    if (!this.context) {
      return;
    }

    if (active) {
      void this.context.resume();
      return;
    }

    void this.context.suspend();
  }

  playMatchIntro(broadcast: BroadcastMatch): void {
    if (!this.isReady()) {
      return;
    }

    const profile = resolveAnnouncerAudioProfile(this.settings.announcerStyle);
    this.stopAmbience();

    switch (broadcast.kind) {
      case "relay-race":
        this.sting(
          scaleNotes([300, 380, 520], profile.pitch * 1.02),
          profile.sportWave,
          0.07 * profile.punch,
          0.12
        );
        break;
      case "streetball":
        this.sting(
          scaleNotes([220, 330, 440], profile.pitch * 1.08),
          profile.sportWave,
          0.08 * profile.punch,
          0.12
        );
        this.whistle(0.09 * profile.punch, 0.12, profile.sportWave === "square" ? "square" : "triangle");
        break;
      case "dodgeball":
        this.sting(
          scaleNotes([260, 320, 420], profile.pitch * 1.04),
          profile.sportWave,
          0.07 * profile.punch,
          0.11
        );
        break;
      case "beast-hunt":
        this.sting(
          scaleNotes([110, 92, 138], profile.pitch * 0.96),
          profile.combatWave,
          0.09 * profile.punch,
          0.18
        );
        this.noiseBurst(0.2, 900, 0.06 * profile.punch, 0.04);
        break;
      default:
        this.sting(
          scaleNotes([140, 180, 220], profile.pitch),
          profile.combatWave,
          0.08 * profile.punch,
          0.15
        );
        break;
    }

    this.startAmbience(broadcast, profile);
  }

  playEvent(broadcast: BroadcastMatch, event: MatchEvent): void {
    if (!this.isReady()) {
      return;
    }

    const profile = resolveAnnouncerAudioProfile(this.settings.announcerStyle);

    switch (event.type) {
      case "attack":
        this.hit(
          Math.max(0.035, Math.min(0.08, (event.value ?? 4) / 180)) * profile.punch,
          profile
        );
        break;
      case "block":
        this.tone(640 * profile.pitch, 0.05, profile.hazardWave, 0.035 * profile.punch);
        break;
      case "score":
        if (broadcast.kind === "streetball") {
          this.ballBounce(profile);
          this.swish(profile);
          if ((event.value ?? 1) > 1) {
            this.crowdRise(0.08 * profile.crowdLift);
          }
        } else {
          this.ballBounce(profile);
          this.tone(520 * profile.pitch, 0.07, profile.sportWave, 0.05 * profile.punch);
          this.crowdRise(0.03 * profile.crowdLift);
        }
        break;
      case "race":
        this.tone(360 * profile.pitch, 0.045, "triangle", 0.03 * profile.punch);
        break;
      case "hazard":
        this.noiseBurst(0.28, 420, 0.08 * profile.punch, 0.03);
        this.tone(180 * profile.pitch, 0.2, profile.hazardWave, 0.04 * profile.punch);
        break;
      case "death":
        this.noiseBurst(0.24, 180, 0.09 * profile.punch, 0.02);
        this.fallTone(profile);
        this.crowdRise(0.05 * profile.crowdLift);
        break;
      case "finish":
        this.tone(180 * profile.pitch, 0.12, "triangle", 0.04 * profile.punch);
        this.crowdRise(0.04 * profile.crowdLift);
        break;
      case "loot":
        this.sparkle(profile);
        break;
      default:
        break;
    }
  }

  private isReady(): boolean {
    return Boolean(
      this.context &&
        this.master &&
        this.effectsBus &&
        this.ambienceBus &&
        this.crowdBus &&
        this.context.state === "running"
    );
  }

  private applyMixSettings(): void {
    if (!this.master || !this.effectsBus || !this.ambienceBus || !this.crowdBus) {
      return;
    }

    this.master.gain.value = 0.18 * this.settings.masterVolume;
    this.effectsBus.gain.value = this.settings.effectsVolume;
    this.ambienceBus.gain.value = this.settings.ambienceVolume;
    this.crowdBus.gain.value = this.settings.crowdVolume;
  }

  private now(): number {
    return this.context?.currentTime ?? 0;
  }

  private resolveBus(bus: AudioBus): GainNode | undefined {
    switch (bus) {
      case "ambience":
        return this.ambienceBus;
      case "crowd":
        return this.crowdBus;
      default:
        return this.effectsBus;
    }
  }

  private sting(
    notes: number[],
    type: OscillatorType,
    volume: number,
    step: number
  ): void {
    const start = this.now();
    notes.forEach((note, index) => {
      this.tone(note, 0.11, type, volume, start + index * step);
    });
  }

  private tone(
    frequency: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    start = this.now(),
    endFrequency?: number,
    bus: AudioBus = "effects"
  ): void {
    if (!this.context) {
      return;
    }

    const destination = this.resolveBus(bus);
    if (!destination) {
      return;
    }

    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (endFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(endFrequency, start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  private hit(volume: number, profile: AnnouncerAudioProfile): void {
    this.noiseBurst(0.08, 1100, volume, 0.01);
    this.tone(110 * profile.pitch, 0.06, "triangle", volume * 0.6, this.now(), 70 * profile.pitch);
  }

  private whistle(volume: number, duration: number, type: OscillatorType): void {
    this.tone(980, duration, type, volume, this.now(), 1280);
  }

  private ballBounce(profile: AnnouncerAudioProfile): void {
    const start = this.now();
    this.tone(180 * profile.pitch, 0.05, "triangle", 0.04 * profile.punch, start, 120 * profile.pitch);
    this.tone(
      120 * profile.pitch,
      0.04,
      "triangle",
      0.03 * profile.punch,
      start + 0.06,
      80 * profile.pitch
    );
  }

  private swish(profile: AnnouncerAudioProfile): void {
    this.noiseBurst(0.09, 3600, 0.03 * profile.punch, 0.005);
    this.tone(760 * profile.pitch, 0.06, "sine", 0.028 * profile.punch);
  }

  private crowdRise(volume: number): void {
    this.noiseBurst(0.35, 700, volume, 0.05, "crowd");
  }

  private fallTone(profile: AnnouncerAudioProfile): void {
    this.tone(180 * profile.pitch, 0.25, profile.combatWave, 0.05 * profile.punch, this.now(), 55 * profile.pitch);
    this.tone(
      90 * profile.pitch,
      0.22,
      "triangle",
      0.04 * profile.punch,
      this.now() + 0.03,
      42 * profile.pitch
    );
  }

  private sparkle(profile: AnnouncerAudioProfile): void {
    const start = this.now();
    this.tone(880 * profile.pitch, 0.05, "triangle", 0.03 * profile.punch, start);
    this.tone(1180 * profile.pitch, 0.05, "triangle", 0.026 * profile.punch, start + 0.05);
    this.tone(1460 * profile.pitch, 0.06, "triangle", 0.022 * profile.punch, start + 0.1);
  }

  private startAmbience(
    broadcast: BroadcastMatch,
    profile: AnnouncerAudioProfile
  ): void {
    if (!this.context || !this.ambienceBus || !this.crowdBus) {
      return;
    }

    const now = this.now();
    const palette = resolveAmbientPalette(broadcast.kind);

    for (const voice of palette.tones) {
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = voice.type;
      oscillator.frequency.setValueAtTime(voice.frequency * profile.pitch, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(voice.gain * profile.ambienceLift, now + 0.5);
      oscillator.connect(gain).connect(this.ambienceBus);
      oscillator.start(now);

      const lfo = this.context.createOscillator();
      const lfoGain = this.context.createGain();
      lfo.type = "sine";
      lfo.frequency.value = voice.lfoRate;
      lfoGain.gain.value = voice.gain * profile.ambienceLift * 0.35;
      lfo.connect(lfoGain).connect(gain.gain);
      lfo.start(now);

      this.ambienceStops.push(() => {
        const stopAt = this.now();
        gain.gain.cancelScheduledValues(stopAt);
        gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), stopAt);
        gain.gain.exponentialRampToValueAtTime(0.0001, stopAt + 0.3);
        oscillator.stop(stopAt + 0.35);
        lfo.stop(stopAt + 0.35);
      });
    }

    this.ambienceStops.push(
      this.createLoopingNoiseLayer(
        palette.noiseFrequency,
        palette.noiseGain * profile.ambienceLift,
        "ambience"
      )
    );
    this.ambienceStops.push(
      this.createLoopingNoiseLayer(
        palette.crowdFrequency,
        palette.crowdGain * profile.crowdLift,
        "crowd"
      )
    );
  }

  private createLoopingNoiseLayer(
    filterFrequency: number,
    volume: number,
    bus: AudioBus
  ): AmbientStopper {
    if (!this.context) {
      return () => {};
    }

    const destination = this.resolveBus(bus);
    if (!destination) {
      return () => {};
    }

    const start = this.now();
    const source = this.context.createBufferSource();
    source.buffer = this.getNoiseBuffer();
    source.loop = true;
    const filter = this.context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = filterFrequency;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.7);
    source.connect(filter).connect(gain).connect(destination);
    source.start(start);

    return () => {
      const stopAt = this.now();
      gain.gain.cancelScheduledValues(stopAt);
      gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), stopAt);
      gain.gain.exponentialRampToValueAtTime(0.0001, stopAt + 0.35);
      source.stop(stopAt + 0.4);
    };
  }

  private stopAmbience(): void {
    for (const stop of this.ambienceStops) {
      stop();
    }
    this.ambienceStops = [];
  }

  private noiseBurst(
    duration: number,
    filterFrequency: number,
    volume: number,
    startOffset = 0,
    bus: AudioBus = "effects"
  ): void {
    if (!this.context) {
      return;
    }

    const destination = this.resolveBus(bus);
    if (!destination) {
      return;
    }

    const start = this.now() + startOffset;
    const source = this.context.createBufferSource();
    source.buffer = this.getNoiseBuffer();
    const filter = this.context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = filterFrequency;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter).connect(gain).connect(destination);
    source.start(start);
    source.stop(start + duration + 0.02);
  }

  private getNoiseBuffer(): AudioBuffer {
    if (!this.context) {
      throw new Error("AudioContext not initialized.");
    }

    if (this.noiseBuffer && this.noiseBuffer.sampleRate === this.context.sampleRate) {
      return this.noiseBuffer;
    }

    const length = Math.floor(this.context.sampleRate * 0.6);
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < length; index += 1) {
      channel[index] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }
}

function scaleNotes(notes: number[], factor: number): number[] {
  return notes.map((note) => note * factor);
}

function resolveAnnouncerAudioProfile(style: AnnouncerStyle): AnnouncerAudioProfile {
  switch (style) {
    case "pit-voice":
      return {
        pitch: 0.9,
        introWave: "sawtooth",
        combatWave: "sawtooth",
        sportWave: "triangle",
        hazardWave: "square",
        punch: 1.08,
        ambienceLift: 1.1,
        crowdLift: 0.9
      };
    case "night-hype":
      return {
        pitch: 1.08,
        introWave: "square",
        combatWave: "triangle",
        sportWave: "square",
        hazardWave: "triangle",
        punch: 1.1,
        ambienceLift: 0.94,
        crowdLift: 1.22
      };
    default:
      return {
        pitch: 1,
        introWave: "triangle",
        combatWave: "sawtooth",
        sportWave: "triangle",
        hazardWave: "sawtooth",
        punch: 1,
        ambienceLift: 1,
        crowdLift: 1
      };
  }
}

function resolveAmbientPalette(kind: BroadcastMatch["kind"]): AmbientPalette {
  switch (kind) {
    case "relay-race":
      return {
        tones: [
          { frequency: 132, gain: 0.012, lfoRate: 0.18, type: "triangle" },
          { frequency: 198, gain: 0.008, lfoRate: 0.25, type: "sine" }
        ],
        noiseFrequency: 1800,
        noiseGain: 0.007,
        crowdFrequency: 1450,
        crowdGain: 0.01
      };
    case "streetball":
      return {
        tones: [
          { frequency: 92, gain: 0.012, lfoRate: 0.12, type: "triangle" },
          { frequency: 184, gain: 0.007, lfoRate: 0.21, type: "triangle" }
        ],
        noiseFrequency: 1400,
        noiseGain: 0.009,
        crowdFrequency: 980,
        crowdGain: 0.014
      };
    case "dodgeball":
      return {
        tones: [
          { frequency: 102, gain: 0.011, lfoRate: 0.16, type: "triangle" },
          { frequency: 152, gain: 0.006, lfoRate: 0.24, type: "square" }
        ],
        noiseFrequency: 1100,
        noiseGain: 0.009,
        crowdFrequency: 860,
        crowdGain: 0.012
      };
    case "beast-hunt":
      return {
        tones: [
          { frequency: 58, gain: 0.014, lfoRate: 0.09, type: "sawtooth" },
          { frequency: 87, gain: 0.01, lfoRate: 0.13, type: "triangle" }
        ],
        noiseFrequency: 420,
        noiseGain: 0.012,
        crowdFrequency: 300,
        crowdGain: 0.008
      };
    default:
      return {
        tones: [
          { frequency: 74, gain: 0.013, lfoRate: 0.11, type: "sawtooth" },
          { frequency: 110, gain: 0.008, lfoRate: 0.17, type: "triangle" }
        ],
        noiseFrequency: 560,
        noiseGain: 0.01,
        crowdFrequency: 720,
        crowdGain: 0.011
      };
  }
}
