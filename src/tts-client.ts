import type { SpeechCue } from './blackboard/ClassroomPlayer.tsx';

export type TtsProvider = 'edge' | 'kokoro' | 'browser' | 'off' | 'openai' | 'volcano' | 'webhook' | 'command';

export interface PublicTtsConfig {
  provider: TtsProvider;
  rate: number;
  browserVoice: string;
  edge: { voice: string };
  kokoro: { baseUrl: string; voice: string; model: string };
  openai: { baseUrl: string; model: string; voice: string; format: string; hasApiKey: boolean };
  volcano: { resourceId: string; speaker: string; hasApiKey: boolean };
  webhook: { url: string; hasHeaders: boolean };
  command: { bin: string; args: string[]; contentType: string };
}

export class LocalTtsDriver {
  private lastKey = '';
  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private abort: AbortController | null = null;
  private config: PublicTtsConfig;

  constructor(config: PublicTtsConfig) {
    this.config = config;
  }

  setConfig(config: PublicTtsConfig): void {
    const changed = config.provider !== this.config.provider || config.browserVoice !== this.config.browserVoice;
    this.config = config;
    if (changed) this.stop();
  }

  stop(): void {
    this.lastKey = '';
    this.abort?.abort();
    this.abort = null;
    if (this.audio) {
      this.audio.pause();
      this.audio.src = '';
      this.audio = null;
    }
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  sync(cue: SpeechCue | null): void {
    if (!cue || this.config.provider === 'off') {
      this.stop();
      return;
    }

    if (!cue.playing) {
      if (this.audio && !this.audio.paused) this.audio.pause();
      if (this.config.provider === 'browser' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.pause();
      }
      return;
    }

    // Resume or update playback rate if same beat key.
    if (cue.key === this.lastKey) {
      const effectiveRate = Math.max(0.5, Math.min(3, cue.rate * (this.config.rate || 1)));
      if (this.audio) {
        this.audio.playbackRate = effectiveRate;
        if (this.audio.paused) void this.audio.play().catch(() => undefined);
      }
      if (this.config.provider === 'browser' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      }
      return;
    }

    this.stop();
    this.lastKey = cue.key;
    void this.speakText(cue.text, cue.rate * (this.config.rate || 1));
  }

  async speakText(text: string, rate = 1): Promise<void> {
    const clean = text.trim();
    if (!clean || this.config.provider === 'off') return;

    if (this.config.provider === 'browser') {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const utter = new SpeechSynthesisUtterance(clean);
      utter.rate = Math.max(0.5, Math.min(3, rate));
      const isCjk = /[\u4e00-\u9fff]/.test(clean);
      utter.lang = isCjk ? 'zh-CN' : 'en-US';
      if (this.config.browserVoice) {
        const match = window.speechSynthesis.getVoices().find((v) => v.name === this.config.browserVoice);
        if (match) utter.voice = match;
      }
      window.speechSynthesis.speak(utter);
      return;
    }

    const ctrl = new AbortController();
    this.abort = ctrl;
    try {
      const res = await fetch('/api/tts/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, rate }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        this.speakBrowserFallback(clean, rate);
        return;
      }
      const blob = await res.blob();
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      this.objectUrl = url;
      const audio = new Audio(url);
      audio.playbackRate = Math.max(0.5, Math.min(3, rate));
      this.audio = audio;
      await audio.play().catch(() => undefined);
    } catch {
      if (!ctrl.signal.aborted) this.speakBrowserFallback(clean, rate);
    }
  }

  private speakBrowserFallback(clean: string, rate: number): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = Math.max(0.5, Math.min(3, rate));
    utter.lang = /[\u4e00-\u9fff]/.test(clean) ? 'zh-CN' : 'en-US';
    window.speechSynthesis.speak(utter);
  }
}
