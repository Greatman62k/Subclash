import { useSyncExternalStore } from 'react';
import beatStartUrl from './sounds/beatStart.mp3';
import confirmUrl from './sounds/confirm.mp3';
import goodUrl from './sounds/good.mp3';
import greatUrl from './sounds/great.mp3';
import lockUrl from './sounds/lock.mp3';
import missUrl from './sounds/miss.mp3';
import musicUrl from './sounds/music.mp3';
import revealIntroUrl from './sounds/revealIntro.mp3';
import { tickFrequency } from './count-ticks';
import { readMuted, writeMuted } from './sound-prefs';

/**
 * The game's sound effects: seven short clips (about 40 KB in all; the background track is described under `unlockAudio`) played
 * through the Web Audio API, which starts them with no delay. Which clip plays
 * for which moment is decided in one place, the table below; the files come
 * from tools/build-sounds.py.
 *
 * Browsers only let sound start after a tap, so the audio context is created
 * and resumed by the player's first tap (`unlockAudio`, or any `playSound`
 * called from a tap handler). The one sound that is not a clip, the pick
 * thud, is synthesised below. Nothing here ever throws or blocks play: no
 * audio support, a file that will not load, or a muted player all mean silence.
 */
export type SoundName = 'lock' | 'confirm' | 'revealIntro' | 'beatStart' | 'great' | 'good' | 'miss';

const SOURCES: Record<SoundName, string> = {
  lock: lockUrl, // a pick is locked in, more battles to go
  confirm: confirmUrl, // the last pick, a result posted, a chart square placed
  revealIntro: revealIntroUrl, // "Counting the votes"
  beatStart: beatStartUrl, // a battle's bars start to fill
  great: greatUrl, // verdict: Bullseye
  good: goodUrl, // verdict: Called it
  miss: missUrl, // verdict: Not this time
};

const NAMES = Object.keys(SOURCES) as SoundName[];

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

let muted = readMuted(storage());
const listeners = new Set<() => void>();

let context: AudioContext | null = null;
let destination: GainNode | null = null;
const encoded = new Map<SoundName, ArrayBuffer>();
const decoded = new Map<SoundName, AudioBuffer>();
let fetching: Promise<void> | null = null;
const playing = new Map<SoundName, { source: AudioBufferSourceNode; gain: GainNode }>();
// Bumped by every stop, so a clip still loading when it is stopped never starts.
const stopped = new Map<SoundName, number>();

const audioContext = (): AudioContext | null => {
  if (context) return context;
  try {
    const Ctor: unknown = Reflect.get(window, 'AudioContext') ?? Reflect.get(window, 'webkitAudioContext');
    if (typeof Ctor !== 'function') return null;
    context = Reflect.construct(Ctor, []) as AudioContext;
    destination = context.createGain();
    destination.connect(context.destination);
    return context;
  } catch {
    return null;
  }
};

/**
 * The background track (about 600 KB, mono). It is not part of the clip table:
 * it loops on its own bus well under the effects, fades in when it starts and
 * out when sound is muted, and is fetched only when it is about to play, so it
 * never delays the effects. It starts on the first tap after `startMusic` has
 * been called (the expanded game does that), and follows the same mute button.
 */
const MUSIC_LEVEL = 0.35;
const MUSIC_FADE_IN_SECONDS = 3;

let musicWanted = false;
let musicLoading = false;
let musicBuffer: AudioBuffer | null = null;
let musicNode: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

const loadMusic = async (ctx: AudioContext): Promise<AudioBuffer | null> => {
  if (musicBuffer) return musicBuffer;
  try {
    const res = await fetch(musicUrl);
    if (!res.ok) return null;
    const bytes = await res.arrayBuffer();
    // Older Safari only has the callback form of decodeAudioData.
    musicBuffer = await new Promise<AudioBuffer>((resolve, reject) => {
      void ctx.decodeAudioData(bytes, resolve, reject);
    });
    return musicBuffer;
  } catch {
    return null;
  }
};

const beginMusic = (): void => {
  const ctx = context;
  if (!musicWanted || muted || musicNode || musicLoading || !ctx || !destination) return;
  musicLoading = true;
  void loadMusic(ctx)
    .then((buffer) => {
      if (!buffer || !musicWanted || muted || musicNode || !context || !destination) return;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      source.loop = true;
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(MUSIC_LEVEL, context.currentTime + MUSIC_FADE_IN_SECONDS);
      source.connect(gain);
      gain.connect(destination);
      source.start();
      musicNode = { source, gain };
    })
    .catch(() => undefined)
    .finally(() => {
      musicLoading = false;
    });
};

const endMusic = (): void => {
  const current = musicNode;
  const ctx = context;
  musicNode = null;
  if (!current || !ctx) return;
  try {
    current.gain.gain.cancelScheduledValues(ctx.currentTime);
    current.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
    current.source.stop(ctx.currentTime + 1);
  } catch {
    // already stopped
  }
};

/** Asks for the background track. It begins with the player's next tap, never before. */
export const startMusic = (): void => {
  musicWanted = true;
  beginMusic();
};

if (typeof document !== 'undefined') {
  // A hidden tab or a closed view is silent: pause the whole context and pick it up again on return.
  document.addEventListener('visibilitychange', () => {
    const ctx = context;
    if (!ctx) return;
    if (document.visibilityState === 'hidden') {
      void ctx.suspend().catch(() => undefined);
    } else if (!muted) {
      void ctx.resume().catch(() => undefined);
    }
  });
}

/** Call from a tap handler: creates the audio context and lets it start. */
export const unlockAudio = (): void => {
  const ctx = audioContext();
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  beginMusic();
};

const fetchOne = async (name: SoundName): Promise<void> => {
  try {
    const res = await fetch(SOURCES[name]);
    if (res.ok) encoded.set(name, await res.arrayBuffer());
  } catch {
    // a missing clip is a silent moment, nothing more
  }
};

/** Downloads the clips (the bytes only, no audio context needed). Safe to call again. */
export const preloadSounds = (): Promise<void> => {
  if (muted) return Promise.resolve();
  fetching ??= Promise.all(NAMES.map(fetchOne)).then(() => undefined);
  return fetching;
};

const bufferFor = async (name: SoundName): Promise<AudioBuffer | null> => {
  const ready = decoded.get(name);
  if (ready) return ready;
  const ctx = audioContext();
  if (!ctx) return null;
  await preloadSounds();
  const bytes = encoded.get(name);
  if (!bytes) return null;
  try {
    // Older Safari only has the callback form of decodeAudioData.
    const buffer = await new Promise<AudioBuffer>((resolve, reject) => {
      void ctx.decodeAudioData(bytes.slice(0), resolve, reject);
    });
    decoded.set(name, buffer);
    return buffer;
  } catch {
    return null;
  }
};

/** Fades out a clip that is playing, quickly enough that it does not click. */
const fadeOut = (name: SoundName): void => {
  const current = playing.get(name);
  const ctx = context;
  if (!current || !ctx) return;
  playing.delete(name);
  try {
    current.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
    current.source.stop(ctx.currentTime + 0.08);
  } catch {
    // already finished
  }
};

/** Stops a clip, whether it is playing or still loading. */
export const stopSound = (name: SoundName): void => {
  stopped.set(name, (stopped.get(name) ?? 0) + 1);
  fadeOut(name);
};

export const playSound = (name: SoundName): void => {
  if (muted || document.visibilityState === 'hidden') return;
  unlockAudio();
  const stops = stopped.get(name) ?? 0;
  void bufferFor(name).then((buffer) => {
    const ctx = context;
    if (!buffer || !ctx || !destination || muted || (stopped.get(name) ?? 0) !== stops) return;
    fadeOut(name); // the same clip again replaces itself rather than stacking
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(destination);
    source.onended = () => {
      if (playing.get(name)?.source === source) playing.delete(name);
    };
    playing.set(name, { source, gain });
    source.start();
  });
};

/**
 * A soft knock for picking a fighter, made on the spot instead of loaded: a sine
 * that drops from 170 Hz to 55 Hz in about 0.12 s with a fast attack. It needs
 * the audio context to be running already (the tap that picks calls
 * `unlockAudio`, so from the second pick on it is always ready) and, like every
 * sound here, it stays silent when muted or hidden and never throws.
 */
export const playThud = (): void => {
  if (muted || document.visibilityState === 'hidden') return;
  unlockAudio();
  const ctx = context;
  if (!ctx || !destination || ctx.state !== 'running') return;
  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(170, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.12);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t);
    osc.stop(t + 0.16);
  } catch {
    // no sound, which is fine
  }
};

/**
 * One tick of the score counting up, made on the spot like the thud: a short
 * triangle blip (about 45 ms) at the pitch of `index` (1 is the first), so a
 * count-up climbs a scale. Quiet on purpose, because it sits under the verdict
 * sting. It stays silent when muted, hidden, or before the audio context is
 * running (a count-up that starts with no earlier tap is silent, not late), and
 * never throws.
 */
export const playTick = (index: number): void => {
  if (muted || document.visibilityState === 'hidden') return;
  const ctx = context;
  if (!ctx || !destination || ctx.state !== 'running') return;
  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(tickFrequency(index), t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.16, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t);
    osc.stop(t + 0.06);
  } catch {
    // no sound, which is fine
  }
};

type Blip = {
  type: OscillatorType;
  from: number;
  to: number;
  seconds: number;
  peak: number;
  /** Seconds after now at which the blip starts. */
  delay?: number;
};

/** One short synthesised note. Silent when muted, hidden or before the audio context is running; never throws. */
const blip = ({ type, from, to, seconds, peak, delay = 0 }: Blip): void => {
  if (muted || document.visibilityState === 'hidden') return;
  const ctx = context;
  if (!ctx || !destination || ctx.state !== 'running') return;
  try {
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  } catch {
    // no sound, which is fine
  }
};

/** A soft tap for a plain button: Next battle, Skip, choosing a chart square. */
export const playTap = (): void => {
  blip({ type: 'triangle', from: 560, to: 400, seconds: 0.07, peak: 0.14 });
};

/** A tiny tick as the crowd slider passes a notch; the centre notch is a little higher and louder. */
export const playDetent = (centre: boolean): void => {
  blip({ type: 'sine', from: centre ? 1300 : 900, to: centre ? 1300 : 900, seconds: 0.03, peak: centre ? 0.1 : 0.06 });
};

/** Something went wrong (a post, a subscribe or a placement failed): two short falling notes, quiet and not harsh. */
export const playNope = (): void => {
  blip({ type: 'triangle', from: 260, to: 170, seconds: 0.16, peak: 0.18 });
  blip({ type: 'triangle', from: 200, to: 120, seconds: 0.2, peak: 0.18, delay: 0.12 });
};

/** The Showdown battle appears: a rising sweep over a low thud, so the double stakes are felt before they are read. */
export const playShowdown = (): void => {
  blip({ type: 'sawtooth', from: 110, to: 440, seconds: 0.4, peak: 0.1 });
  blip({ type: 'sine', from: 90, to: 45, seconds: 0.3, peak: 0.4, delay: 0.38 });
};

export const setMuted = (next: boolean): void => {
  if (next === muted) return;
  muted = next;
  writeMuted(storage(), muted);
  if (muted) {
    for (const name of [...playing.keys()]) stopSound(name);
    endMusic();
  } else {
    void preloadSounds();
    beginMusic();
  }
  listeners.forEach((listener) => listener());
};

/** The mute state, for the toggle button. */
export const useMuted = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => muted,
    () => false
  );
