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
  private playbackRate = 1;
  private usingBrowser = false;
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
    if (this.usingBrowser) {
      window.speechSynthesis.cancel();
      window.speechSynthesis.resume();
      this.usingBrowser = false;
    }
  }

  sync(cue: SpeechCue | null): void {
    if (!cue || this.config.provider === 'off') {
      this.stop();
      return;
    }

    if (!cue.playing) {
      // The reply can arrive after the learner has raised their hand.
      if (this.abort && !this.audio && !this.usingBrowser) this.stop();
      if (this.audio && !this.audio.paused) this.audio.pause();
      if (this.usingBrowser) window.speechSynthesis.pause();
      return;
    }

    // Resume or update playback rate if same beat key.
    if (cue.key === this.lastKey) {
      this.playbackRate = Math.max(0.5, Math.min(3, cue.rate * (this.config.rate || 1)));
      if (this.audio) {
        this.audio.playbackRate = this.playbackRate;
        if (this.audio.paused && !this.audio.ended) void this.audio.play().catch(() => undefined);
      }
      if (this.usingBrowser && window.speechSynthesis.paused) window.speechSynthesis.resume();
      return;
    }

    this.stop();
    this.lastKey = cue.key;
    void this.speakText(cue.text, cue.rate * (this.config.rate || 1));
  }

  async speakText(text: string, rate = 1): Promise<void> {
    const clean = text.trim();
    if (!clean || this.config.provider === 'off') return;
    this.playbackRate = Math.max(0.5, Math.min(3, rate));

    if (this.config.provider === 'browser') {
      this.speakBrowserFallback(clean);
      return;
    }

    const ctrl = new AbortController();
    this.abort = ctrl;
    try {
      const res = await fetch('/api/tts/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Apply speed once on the audio element, including mid-utterance changes.
        body: JSON.stringify({ text: clean, rate: 1 }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        if (!ctrl.signal.aborted) this.speakBrowserFallback(clean);
        return;
      }
      const blob = await res.blob();
      if (ctrl.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      this.objectUrl = url;
      const audio = new Audio(url);
      audio.playbackRate = this.playbackRate;
      this.audio = audio;
      await audio.play().catch(() => undefined);
    } catch {
      if (!ctrl.signal.aborted) this.speakBrowserFallback(clean);
    }
  }

  private speakBrowserFallback(clean: string): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const utter = new SpeechSynthesisUtterance(clean);
    this.usingBrowser = true;
    utter.rate = this.playbackRate;
    utter.lang = /[\u4e00-\u9fff]/.test(clean) ? 'zh-CN' : 'en-US';
    if (this.config.browserVoice) {
      const match = window.speechSynthesis.getVoices().find((v) => v.name === this.config.browserVoice);
      if (match) utter.voice = match;
    }
    window.speechSynthesis.speak(utter);
  }
}
