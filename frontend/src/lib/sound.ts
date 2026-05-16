// Web Audio API 기반 짧은 사운드 (외부 파일 X)
let ctx: AudioContext | null = null;
let muted = false;

export function setMuted(v: boolean) { muted = v; }
export function isMuted(): boolean { return muted; }

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(opts: {
  freq: number;
  dur: number;
  type?: OscillatorType;
  vol?: number;
  attack?: number;
  release?: number;
  delay?: number;
  sweepTo?: number;
}) {
  if (muted) return;
  const c = getCtx();
  if (!c) return;
  const t0 = c.currentTime + (opts.delay ?? 0);
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freq, t0);
  if (opts.sweepTo) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.sweepTo), t0 + opts.dur);
  }
  const vol = opts.vol ?? 0.15;
  const atk = opts.attack ?? 0.005;
  const rel = opts.release ?? 0.05;
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + atk);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
  osc.connect(gain).connect(c.destination);
  osc.start(t0);
  osc.stop(t0 + opts.dur + rel);
}

// 결!합! 외침: 드럼 펀치 (저주파 + 클릭)
export function sndDeclare() {
  tone({ freq: 220, sweepTo: 110, dur: 0.18, type: 'square', vol: 0.18 });
  tone({ freq: 1400, dur: 0.04, type: 'sine', vol: 0.06, delay: 0 });
}

// 결! 외침: 종소리 (clear bell)
export function sndGyul() {
  tone({ freq: 880, dur: 0.5, type: 'sine', vol: 0.18, release: 0.4 });
  tone({ freq: 1320, dur: 0.4, type: 'sine', vol: 0.1, delay: 0.02, release: 0.35 });
}

// 정답: 상승 3음 코드
export function sndCorrect() {
  tone({ freq: 523, dur: 0.12, type: 'triangle', vol: 0.18 });
  tone({ freq: 659, dur: 0.12, type: 'triangle', vol: 0.18, delay: 0.1 });
  tone({ freq: 784, dur: 0.22, type: 'triangle', vol: 0.2, delay: 0.2 });
}

// 오답: 하강 거친 톤
export function sndWrong() {
  tone({ freq: 280, sweepTo: 140, dur: 0.35, type: 'sawtooth', vol: 0.15 });
}

// 보너스 (결 정답): 화려한 4음
export function sndBonus() {
  tone({ freq: 523, dur: 0.1, type: 'triangle', vol: 0.16 });
  tone({ freq: 659, dur: 0.1, type: 'triangle', vol: 0.16, delay: 0.08 });
  tone({ freq: 784, dur: 0.1, type: 'triangle', vol: 0.18, delay: 0.16 });
  tone({ freq: 1047, dur: 0.32, type: 'triangle', vol: 0.2, delay: 0.24 });
}

// UI 클릭 (선택)
export function sndClick() {
  tone({ freq: 600, dur: 0.04, type: 'sine', vol: 0.07 });
}

// 게임 종료
export function sndEnd() {
  tone({ freq: 392, dur: 0.18, type: 'triangle', vol: 0.15 });
  tone({ freq: 330, dur: 0.18, type: 'triangle', vol: 0.15, delay: 0.18 });
  tone({ freq: 262, dur: 0.4, type: 'triangle', vol: 0.18, delay: 0.36, release: 0.3 });
}
