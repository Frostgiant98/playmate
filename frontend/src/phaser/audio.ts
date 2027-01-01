export type GameSound =
  | 'move'
  | 'opponent_move'
  | 'win'
  | 'lose'
  | 'draw'
  | 'rematch';

export class GameAudio {
  private context: AudioContext | null = null;
  private muted = false;

  get isMuted(): boolean {
    return this.muted;
  }

  activate(): void {
    if (this.muted) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') {
        void this.context.resume();
      }
    } catch {
      // Audio is optional.
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  play(sound: GameSound): void {
    if (this.muted) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') {
        void this.context.resume();
      }

      const frequencies: Record<GameSound, number[]> = {
        move: [330],
        opponent_move: [246],
        win: [392, 494, 587, 784],
        lose: [330, 277, 220],
        draw: [294, 247],
        rematch: [392, 587],
      };
      const now = this.context.currentTime;

      frequencies[sound].forEach((frequency, index) => {
        const oscillator = this.context!.createOscillator();
        const gain = this.context!.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + index * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.08, now + index * 0.07 + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.07 + 0.12);
        oscillator.connect(gain);
        gain.connect(this.context!.destination);
        oscillator.start(now + index * 0.07);
        oscillator.stop(now + index * 0.07 + 0.13);
      });
    } catch {
      // Audio is optional; browsers may block it or lack Web Audio.
    }
  }

  destroy(): void {
    if (this.context) {
      void this.context.close();
      this.context = null;
    }
  }
}
