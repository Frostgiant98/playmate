export type GameSound =
  | 'button'
  | 'game_start'
  | 'turn'
  | 'accepted'
  | 'invalid'
  | 'move'
  | 'opponent_move'
  | 'roll'
  | 'result'
  | 'capture'
  | 'home'
  | 'win'
  | 'lose'
  | 'draw'
  | 'reveal'
  | 'rematch';

const SOUND_KEY = 'playmate_sound_muted';

/** One lightweight sound bus and AudioContext shared by all Playmate games. */
export class GameAudio {
  private context: AudioContext | null = null;
  private muted = readMuted();
  private readonly liveOscillators = new Set<OscillatorNode>();

  get isMuted(): boolean {
    return this.muted;
  }

  activate(): void {
    if (this.muted) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') void this.context.resume();
    } catch {
      // Audio is optional on unsupported devices and under autoplay policies.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      window.localStorage.setItem(SOUND_KEY, muted ? '1' : '0');
    } catch {
      // The in-memory setting still applies for this page session.
    }
    if (muted) {
      for (const oscillator of this.liveOscillators) {
        try { oscillator.stop(); } catch { /* Already stopped. */ }
      }
      this.liveOscillators.clear();
    }
  }

  play(sound: GameSound): void {
    if (this.muted || !this.context || this.context.state !== 'running') return;
    const phrases: Record<GameSound, number[]> = {
      button: [440], game_start: [440, 554, 659], turn: [523], accepted: [392, 523],
      invalid: [220, 196], move: [330], opponent_move: [246], roll: [196, 294, 392],
      result: [587], capture: [740, 554], home: [523, 659, 784],
      win: [392, 494, 587, 784], lose: [330, 277, 220], draw: [294, 247],
      reveal: [493, 622], rematch: [392, 587],
    };
    const now = this.context.currentTime;
    phrases[sound].forEach((frequency, index) => {
      const oscillator = this.context!.createOscillator();
      const gain = this.context!.createGain();
      const start = now + index * 0.055;
      const length = sound === 'roll' ? 0.075 : 0.11;
      oscillator.type = sound === 'invalid' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      oscillator.connect(gain);
      gain.connect(this.context!.destination);
      oscillator.onended = () => this.liveOscillators.delete(oscillator);
      this.liveOscillators.add(oscillator);
      oscillator.start(start);
      oscillator.stop(start + length + 0.01);
    });
  }

  destroy(): void {
    for (const oscillator of this.liveOscillators) {
      try { oscillator.stop(); } catch { /* Already stopped. */ }
    }
    this.liveOscillators.clear();
    // The sound bus is shared by all game modules. Suspend its single context
    // when a game unmounts so switching games cannot create overlapping ones.
    if (this.context?.state === 'running') void this.context.suspend();
  }
}

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(SOUND_KEY) === '1';
  } catch {
    return false;
  }
}

export const sharedGameAudio = new GameAudio();
