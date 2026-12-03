import { useSyncExternalStore } from 'react';

// One shared AudioContext (browsers cap how many can exist) + background music,
// behind a single remembered on/off switch.
//
// Deliberately NO sound when a player peeks at their card: a distinct sound
// for "you're the chameleon" — or any sound at all at that moment — is a tell.

const KEY = 'chameleon.sound';
let enabled = localStorage.getItem(KEY) !== 'off';
let musicWanted = false;
let ctx = null;
let music = null;
const listeners = new Set();

const audioCtx = () => {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
};

function tone(freqs, { duration = 0.12, gap = 0, gain = 0.06, type = 'sine', slideTo } = {}) {
  if (!enabled) return;
  const ac = audioCtx();
  if (!ac) return;
  freqs.forEach((freq, i) => {
    const t = ac.currentTime + i * gap;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(ac.destination);
    osc.start(t);
    osc.stop(t + duration);
  });
}

export const sfx = {
  click: () => tone([700], { duration: 0.08, gain: 0.05, slideTo: 420 }),
  success: () => tone([523.25, 659.25, 783.99], { duration: 0.2, gap: 0.1, gain: 0.05 }),
  alert: () => tone([880, 660], { duration: 0.16, gap: 0.14, gain: 0.05, type: 'triangle' }),
};

function syncMusic() {
  if (enabled && musicWanted) {
    if (!music) {
      music = new Audio('/music.mp3');
      music.loop = true;
      music.volume = 0.25;
    }
    music.play().catch(() => {}); // autoplay may need a gesture; retried on next toggle/start
  } else {
    music?.pause();
  }
}

/** Screens that want background music call this on mount and `false` on unmount. */
export function setMusicWanted(wanted) {
  musicWanted = wanted;
  syncMusic();
}

export function toggleSound() {
  enabled = !enabled;
  localStorage.setItem(KEY, enabled ? 'on' : 'off');
  syncMusic();
  listeners.forEach((fn) => fn());
}

export function useSoundEnabled() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => enabled,
  );
}
