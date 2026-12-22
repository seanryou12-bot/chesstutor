// 수를 둘 때 나는 소리. 파일 없이 Web Audio로 그때그때 만든다.
// kind: 'move'(일반) | 'capture'(잡기) | 'check'(체크) | 'end'(체크메이트)
export const SOUNDS = {
  off: '소리 없음',
  wood: '나무 말',
  gun: '총소리',
  marble: '구슬 소리',
  typewriter: '타자기',
  bell: '종소리',
};

let ctx = null;
let master = null;
let noiseBuffer = null;

function setup() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.connect(ctx.destination);
    const length = ctx.sampleRate; // 1초짜리 백색 소음을 돌려 쓴다
    noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// 지수적으로 줄어드는 소리 크기 곡선
function envelope(gain, t, peak, dur, attack = 0.002) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

// 잡음 한 번 ("딱", "탁", 총성의 바탕). filter: 'lowpass' | 'highpass' | 'bandpass'
function noise(t, dur, { filter = 'lowpass', freq = 2000, to = freq, q = 1, gain = 0.5, attack = 0.001 } = {}) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  const biquad = ctx.createBiquadFilter();
  biquad.type = filter;
  biquad.Q.value = q;
  biquad.frequency.setValueAtTime(freq, t);
  if (to !== freq) biquad.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  envelope(g, t, gain, dur, attack);
  source.connect(biquad).connect(g).connect(master);
  source.start(t, Math.random() * 0.5, dur + 0.05);
}

// 음 하나 ("퉁", "딩")
function tone(t, freq, dur, { type = 'sine', to = freq, gain = 0.4, attack = 0.002 } = {}) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain();
  envelope(g, t, gain, dur, attack);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

const PLAYERS = {
  // 나무판에 말을 내려놓는 "딱"
  wood(t, kind) {
    const heavy = kind === 'capture' || kind === 'end';
    noise(t, 0.05, { filter: 'bandpass', freq: 1400, q: 1.5, gain: heavy ? 0.9 : 0.6 });
    tone(t, 220, 0.09, { to: 110, gain: heavy ? 0.7 : 0.45 });
    if (heavy) {
      noise(t + 0.07, 0.05, { filter: 'bandpass', freq: 1000, q: 1.5, gain: 0.55 });
      tone(t + 0.07, 170, 0.09, { to: 90, gain: 0.4 });
    }
    if (kind === 'check' || kind === 'end') tone(t + 0.12, 880, 0.25, { type: 'triangle', gain: 0.18 });
  },

  // 총성: 넓은 폭발음과 낮은 울림
  gun(t, kind) {
    const shot = (at, power) => {
      noise(at, 0.32, { filter: 'lowpass', freq: 5000, to: 400, gain: 0.9 * power, attack: 0.0005 });
      noise(at, 0.07, { filter: 'highpass', freq: 3000, gain: 0.6 * power, attack: 0.0005 });
      tone(at, 140, 0.25, { to: 38, gain: 0.8 * power });
      noise(at + 0.04, 0.6, { filter: 'lowpass', freq: 900, to: 200, gain: 0.25 * power, attack: 0.02 }); // 메아리
    };
    shot(t, kind === 'move' ? 0.65 : 1);
    if (kind === 'capture') shot(t + 0.16, 0.7);
    if (kind === 'check') tone(t + 0.18, 1800, 0.35, { to: 1500, gain: 0.12 }); // 튕기는 소리
    if (kind === 'end') {
      shot(t + 0.18, 1);
      shot(t + 0.36, 1);
    }
  },

  // 유리구슬이 부딪히는 "딸깍" "딩"
  marble(t, kind) {
    const clink = (at, f, gain = 0.35) => {
      tone(at, f, 0.18, { gain });
      tone(at, f * 1.51, 0.12, { gain: gain * 0.5 });
      tone(at, f * 2.42, 0.07, { gain: gain * 0.3 });
      noise(at, 0.012, { filter: 'highpass', freq: 5000, gain: 0.25 });
    };
    if (kind === 'move') clink(t, 2300);
    if (kind === 'capture') {
      clink(t, 1800, 0.45);
      clink(t + 0.07, 2700, 0.3);
    }
    if (kind === 'check') {
      clink(t, 2300);
      clink(t + 0.09, 2900);
      clink(t + 0.18, 3500);
    }
    if (kind === 'end') [2000, 2400, 2900, 3500, 4200].forEach((f, i) => clink(t + i * 0.08, f, 0.3));
  },

  // 타자기 자판 소리, 체크에는 줄바꿈 종
  typewriter(t, kind) {
    const key = (at, power = 1) => {
      noise(at, 0.018, { filter: 'highpass', freq: 1800, gain: 0.6 * power });
      noise(at + 0.012, 0.03, { filter: 'bandpass', freq: 700, q: 2, gain: 0.5 * power });
      tone(at, 160, 0.05, { to: 90, gain: 0.35 * power });
    };
    const bell = (at) => {
      tone(at, 2400, 0.7, { gain: 0.22 });
      tone(at, 4800, 0.4, { gain: 0.08 });
    };
    key(t);
    if (kind === 'capture') key(t + 0.07, 1.2);
    if (kind === 'check') bell(t + 0.1);
    if (kind === 'end') {
      key(t + 0.07, 1.2);
      noise(t + 0.18, 0.18, { filter: 'bandpass', freq: 900, to: 400, q: 1, gain: 0.5 }); // 캐리지 리턴
      bell(t + 0.38);
    }
  },

  // 맑은 종소리
  bell(t, kind) {
    const ring = (at, f, gain = 0.3, dur = 0.9) => {
      tone(at, f, dur, { gain });
      tone(at, f * 2.76, dur * 0.5, { gain: gain * 0.35 });
      tone(at, f * 5.4, dur * 0.25, { gain: gain * 0.15 });
    };
    if (kind === 'move') ring(t, 880, 0.25, 0.6);
    if (kind === 'capture') ring(t, 660, 0.35, 0.9);
    if (kind === 'check') {
      ring(t, 880, 0.25, 0.5);
      ring(t + 0.12, 1175, 0.25, 0.8);
    }
    if (kind === 'end') [523, 659, 784, 1047].forEach((f, i) => ring(t + i * 0.14, f, 0.28, 1.2));
  },
};

// 소리를 낸다. volume은 0~1
export function playSound(name, kind, volume = 0.7) {
  const play = PLAYERS[name];
  if (!play || volume <= 0) return;
  try {
    setup();
    master.gain.value = volume;
    play(ctx.currentTime + 0.01, kind);
  } catch {
    // 오디오를 쓸 수 없는 환경에서는 조용히 넘어간다
  }
}

// 설정에서 고를 때 들려주는 짧은 시연: 일반 수 → 잡기
export function previewSound(name, volume = 0.7) {
  playSound(name, 'move', volume);
  setTimeout(() => playSound(name, 'capture', volume), 450);
}
