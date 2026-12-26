/**
 * TinyTalk Audio Engine
 * - Web Speech API (en-US) with iOS Safari / Android Chrome compatibility
 * - Web Audio API synthesized kid-friendly sound effects (zero external files)
 */

const PREFERRED_VOICE_NAMES = [
  'Samantha',
  'Google US English',
  'Ava',
  'Allison',
  'Nicky',
  'Karen',
  'Aria',
  'Jenny',
  'Zira'
];

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.unlocked = false;
    this.soundEffects = true;
    this.speechRate = 0.82;
    this.selectedVoice = null;
    this.speakTimer = null;
    this.speakToken = 0;
    this.activeUtterance = null;
    this.voicesBound = false;

    this._initVoices();
  }

  _initVoices() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const pickVoice = () => {
      const voices = window.speechSynthesis.getVoices() || [];
      if (!voices.length) return;

      const enUsVoices = voices.filter((v) =>
        (v.lang || '').toLowerCase().replace('_', '-').startsWith('en-us')
      );

      for (const name of PREFERRED_VOICE_NAMES) {
        const match = enUsVoices.find((v) =>
          v.name.toLowerCase().includes(name.toLowerCase())
        );
        if (match) {
          this.selectedVoice = match;
          return;
        }
      }

      const localEnUs = enUsVoices.find((v) => v.localService);
      if (localEnUs) {
        this.selectedVoice = localEnUs;
        return;
      }

      if (enUsVoices.length) {
        this.selectedVoice = enUsVoices[0];
        return;
      }

      const anyEn = voices.find((v) =>
        (v.lang || '').toLowerCase().startsWith('en')
      );
      if (anyEn) {
        this.selectedVoice = anyEn;
      }
    };

    pickVoice();
    if (!this.voicesBound && 'onvoiceschanged' in window.speechSynthesis) {
      this.voicesBound = true;
      window.speechSynthesis.onvoiceschanged = pickVoice;
    }
  }

  configure({ speechRate, soundEffects } = {}) {
    if (typeof speechRate === 'number' && !Number.isNaN(speechRate)) {
      this.speechRate = Math.min(1.0, Math.max(0.7, speechRate));
    }
    if (typeof soundEffects === 'boolean') {
      this.soundEffects = soundEffects;
    }
  }

  /**
   * Must be called inside a user gesture (e.g., tapping PLAY) to satisfy
   * iOS Safari & Android Chrome autoplay restrictions.
   */
  unlock() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        if (!this.ctx) {
          this.ctx = new AudioCtx();
        }
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        // Play an inaudible 1-sample buffer to unlock iOS Web Audio cleanly
        const buffer = this.ctx.createBuffer(1, 1, 22050);
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.ctx.destination);
        source.start(0);
      }
    } catch {
      // Ignore audio context restrictions gracefully
    }

    try {
      if ('speechSynthesis' in window && !this.unlocked) {
        window.speechSynthesis.cancel();
        const warmup = new SpeechSynthesisUtterance('');
        warmup.lang = 'en-US';
        warmup.volume = 0;
        window.speechSynthesis.speak(warmup);
        this._initVoices();
      }
    } catch {
      // Ignore speech warmup errors gracefully
    }

    this.unlocked = true;
  }

  stopSpeech() {
    this.speakToken += 1;
    if (this.speakTimer) {
      clearTimeout(this.speakTimer);
      this.speakTimer = null;
    }
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // Ignore cancel error
    }
    this.activeUtterance = null;
  }

  /**
   * Speaks English text cleanly with queue clearing and iOS Safari anti-drop delay.
   */
  speak(text, { rate = this.speechRate, pitch = 1.05 } = {}) {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }

    this.stopSpeech();
    const myToken = this.speakToken;

    // Defer slightly after cancel() to prevent iOS Safari from silently dropping speech
    this.speakTimer = setTimeout(() => {
      if (myToken !== this.speakToken) return;
      this.speakTimer = null;

      try {
        if (!this.selectedVoice) {
          this._initVoices();
        }
        const utterance = new SpeechSynthesisUtterance(String(text));
        utterance.lang = 'en-US';
        utterance.rate = Math.min(1.0, Math.max(0.7, rate));
        utterance.pitch = pitch;
        utterance.volume = 1;
        if (this.selectedVoice) {
          utterance.voice = this.selectedVoice;
        }

        // Hold reference to prevent premature GC on mobile browsers
        this.activeUtterance = utterance;
        utterance.onend = () => {
          if (this.activeUtterance === utterance) {
            this.activeUtterance = null;
          }
        };
        utterance.onerror = () => {
          if (this.activeUtterance === utterance) {
            this.activeUtterance = null;
          }
        };

        window.speechSynthesis.speak(utterance);
      } catch {
        // Ignore TTS failure so gameplay never breaks
      }
    }, 45);
  }

  _ensureContext() {
    if (!this.soundEffects) return null;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  _tone(ctx, { freq, endFreq, startOffset = 0, duration = 0.14, type = 'sine', gain = 0.18 }) {
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    }

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(gain, now + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playTap() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    this._tone(ctx, { freq: 520, endFreq: 680, duration: 0.075, type: 'sine', gain: 0.14 });
  }

  playPageTurn() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    this._tone(ctx, { freq: 420, endFreq: 560, duration: 0.07, type: 'triangle', gain: 0.11 });
  }

  playCorrect() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    // Cheerful C5 - E5 - G5 chime
    this._tone(ctx, { freq: 523.25, startOffset: 0, duration: 0.16, type: 'triangle', gain: 0.2 });
    this._tone(ctx, { freq: 659.25, startOffset: 0.09, duration: 0.18, type: 'triangle', gain: 0.2 });
    this._tone(ctx, { freq: 783.99, startOffset: 0.18, duration: 0.3, type: 'sine', gain: 0.22 });
  }

  playWrong() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    // Gentle, non-punitive wooden boop
    this._tone(ctx, { freq: 270, endFreq: 215, startOffset: 0, duration: 0.18, type: 'sine', gain: 0.14 });
  }

  playCelebrate() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this._tone(ctx, {
        freq,
        startOffset: idx * 0.1,
        duration: idx === notes.length - 1 ? 0.42 : 0.18,
        type: idx === notes.length - 1 ? 'sine' : 'triangle',
        gain: 0.2
      });
    });
  }

  playStickerUnlock() {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const notes = [587.33, 739.99, 880.0, 1174.66];
    notes.forEach((freq, idx) => {
      this._tone(ctx, {
        freq,
        startOffset: idx * 0.08,
        duration: 0.26,
        type: 'sine',
        gain: 0.18
      });
    });
  }
}

export const audio = new AudioEngine();
