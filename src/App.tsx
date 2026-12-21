import { useCallback, useEffect, useRef, useState } from 'react';
import 'katex/dist/katex.min.css';
import './blackboard/blackboard.css';
import './app.css';
import ClassroomPlayer, { type SpeechCue } from './blackboard/ClassroomPlayer.tsx';
import { DEMO_LESSONS } from './blackboard/demo-lessons.ts';
import type { Lesson } from './blackboard/types.ts';
import Icon from './Icon.tsx';
import { detectLocale, PLAYER, STRINGS, type Locale } from './i18n.ts';
import { LocalTtsDriver, type PublicTtsConfig, type TtsProvider } from './tts-client.ts';

const FALLBACK_TTS: PublicTtsConfig = {
  provider: 'edge',
  rate: 1,
  browserVoice: '',
  edge: { voice: 'auto' },
  kokoro: { baseUrl: 'http://127.0.0.1:8880/v1', voice: 'zf_xiaobei', model: 'kokoro' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'alloy', format: 'mp3', hasApiKey: false },
  volcano: { resourceId: 'seed-tts-2.0', speaker: 'zh_female_shuangkuaisisi_moon_bigtts', hasApiKey: false },
  webhook: { url: '', hasHeaders: false },
  command: { bin: '', args: [], contentType: 'audio/wav' },
};

export default function App() {
  const [lesson, setLesson] = useState<Lesson>(DEMO_LESSONS[0]);
  const [lessonList, setLessonList] = useState<{ id: string; title: string }[]>(
    DEMO_LESSONS.map((l) => ({ id: l.id, title: l.title })),
  );
  const [jumpTo, setJumpTo] = useState<{ beatId: string; nonce: number } | null>(null);
  const [connected, setConnected] = useState(false);
  const [preferredLocale, setLocale] = useState<Locale | null>(null);
  const locale = preferredLocale ?? detectLocale(lesson.problem || lesson.title);
  const [port, setPort] = useState(4321);
  const [playerKey, setPlayerKey] = useState(0);
  const drawer = useRef<HTMLDialogElement>(null);
  const [ttsConfig, setTtsConfig] = useState<PublicTtsConfig>(FALLBACK_TTS);
  const [showTts, setShowTts] = useState(false);
  const [ttsSaved, setTtsSaved] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  // Editable form state for TTS drawer
  const [draftProvider, setDraftProvider] = useState<TtsProvider>('edge');
  const [draftRate, setDraftRate] = useState(1);
  const [draftEdgeVoice, setDraftEdgeVoice] = useState('auto');
  const [draftKokoroUrl, setDraftKokoroUrl] = useState(FALLBACK_TTS.kokoro.baseUrl);
  const [draftKokoroVoice, setDraftKokoroVoice] = useState(FALLBACK_TTS.kokoro.voice);
  const [draftOpenaiBase, setDraftOpenaiBase] = useState(FALLBACK_TTS.openai.baseUrl);
  const [draftOpenaiKey, setDraftOpenaiKey] = useState('');
  const [draftOpenaiModel, setDraftOpenaiModel] = useState(FALLBACK_TTS.openai.model);
  const [draftOpenaiVoice, setDraftOpenaiVoice] = useState(FALLBACK_TTS.openai.voice);
  const [draftVolcKey, setDraftVolcKey] = useState('');
  const [draftVolcSpeaker, setDraftVolcSpeaker] = useState(FALLBACK_TTS.volcano.speaker);
  const [draftWebhookUrl, setDraftWebhookUrl] = useState('');
  const [draftCmdBin, setDraftCmdBin] = useState('');
  const [draftCmdArgs, setDraftCmdArgs] = useState('');

  const ttsDriverRef = useRef<LocalTtsDriver | null>(null);
  if (!ttsDriverRef.current) ttsDriverRef.current = new LocalTtsDriver(FALLBACK_TTS);

  const syncDraft = useCallback((cfg: PublicTtsConfig) => {
    setDraftProvider(cfg.provider);
    setDraftRate(cfg.rate || 1);
    setDraftEdgeVoice(cfg.edge?.voice || 'auto');
    setDraftKokoroUrl(cfg.kokoro?.baseUrl || FALLBACK_TTS.kokoro.baseUrl);
    setDraftKokoroVoice(cfg.kokoro?.voice || FALLBACK_TTS.kokoro.voice);
    setDraftOpenaiBase(cfg.openai.baseUrl);
    setDraftOpenaiModel(cfg.openai.model);
    setDraftOpenaiVoice(cfg.openai.voice);
    setDraftVolcSpeaker(cfg.volcano.speaker);
    setDraftWebhookUrl(cfg.webhook.url);
    setDraftCmdBin(cfg.command.bin);
    setDraftCmdArgs(cfg.command.args.join(' '));
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const el = drawer.current;
    if (!showTts || !el) return;
    setSaveFailed(false);
    setTtsSaved(false);
    el.showModal();
    return () => el.close();
  }, [showTts]);

  useEffect(() => {
    let active = true;
    let revision = 0;
    const updateLesson = (data: { lesson: Lesson; revision: number; jumpTo?: { beatId: string; nonce: number } | null }) => {
      revision = data.revision;
      setLesson(data.lesson);
      setJumpTo(data.jumpTo ?? null);
      // Full replacements may reuse the same lesson ID. Insertions keep player preferences.
      if (!data.jumpTo) setPlayerKey((key) => key + 1);
    };
    const updateVoice = (cfg: PublicTtsConfig) => {
      setTtsConfig(cfg);
      ttsDriverRef.current?.setConfig(cfg);
      syncDraft(cfg);
    };
    const load = async () => {
      const before = revision;
      try {
        const res = await fetch('/api/state');
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        if (data.port) setPort(data.port);
        if (data.tts) updateVoice(data.tts);
        if (before !== revision) return; // A newer event arrived while fetching.
        if (data.lesson && data.revision !== revision) updateLesson(data);
        if (Array.isArray(data.lessons)) setLessonList(data.lessons);
      } catch {
        // Standalone Vite preview without backend server falls back to demos.
      }
    };
    void load();

    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/events');
      es.addEventListener('ready', (ev) => {
        setConnected(true);
        const server = JSON.parse((ev as MessageEvent).data);
        if (revision !== server.revision) void load();
      });
      es.addEventListener('lesson', (ev) => {
        const data = JSON.parse((ev as MessageEvent).data);
        if (!data.lesson || data.revision === revision) return;
        updateLesson(data);
        const { id, title } = data.lesson;
        setLessonList((prev) => prev.some((l) => l.id === id)
          ? prev.map((l) => l.id === id ? { id, title } : l)
          : [{ id, title }, ...prev]);
      });
      es.addEventListener('tts_config', (ev) => updateVoice(JSON.parse((ev as MessageEvent).data)));
      es.onerror = () => setConnected(false);
    } catch {
      setConnected(false);
    }

    return () => {
      active = false;
      es?.close();
      ttsDriverRef.current?.stop();
    };
  }, [syncDraft]);

  const t = STRINGS[locale];

  const handleSelectLesson = async (id: string) => {
    if (connected) {
      await fetch('/api/lessons/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      }).catch(() => undefined);
    } else {
      const found = DEMO_LESSONS.find((l) => l.id === id);
      if (found) {
        setLesson(found);
        setJumpTo(null);
        setPlayerKey((key) => key + 1);
      }
    }
  };

  const handleSpeech = useCallback((cue: SpeechCue | null) => {
    ttsDriverRef.current?.sync(cue);
  }, []);

  const handleSaveTts = async () => {
    setTtsSaved(false);
    setSaveFailed(false);
    const patch = {
      provider: draftProvider,
      rate: draftRate,
      edge: { voice: draftEdgeVoice },
      kokoro: { baseUrl: draftKokoroUrl.trim(), voice: draftKokoroVoice.trim() },
      openai: {
        baseUrl: draftOpenaiBase.trim(),
        apiKey: draftOpenaiKey.trim(),
        model: draftOpenaiModel.trim(),
        voice: draftOpenaiVoice.trim(),
      },
      volcano: {
        apiKey: draftVolcKey.trim(),
        speaker: draftVolcSpeaker.trim(),
      },
      webhook: { url: draftWebhookUrl.trim() },
      command: {
        bin: draftCmdBin.trim(),
        args: draftCmdArgs.trim() ? draftCmdArgs.trim().split(/\s+/) : [],
      },
    };
    try {
      const res = await fetch('/api/tts/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error('Could not save voice settings');
      const saved = (await res.json()) as PublicTtsConfig;
      setTtsConfig(saved);
      ttsDriverRef.current?.setConfig(saved);
      setDraftOpenaiKey('');
      setDraftVolcKey('');
      setTtsSaved(true);
      setTimeout(() => setTtsSaved(false), 2500);
    } catch {
      setSaveFailed(true);
    }
  };

  const handleTestVoice = () => {
    const sample = locale === 'en'
      ? 'Welcome to Blackboard Skill. Let us work through this step by step.'
      : locale === 'zh-TW'
        ? '歡迎來到黑板課堂，我們一步一步把這道題講透。'
        : '欢迎来到黑板课堂，我们一步一步把这道题讲透。';
    ttsDriverRef.current?.stop();
    void ttsDriverRef.current?.speakText(sample, ttsConfig.rate);
  };

  const ui = PLAYER[locale];
  const muted = ttsConfig.provider === 'off';
  const status = connected ? t.liveConnected : t.liveOffline;

  return (
    <div className="sm-shell">
      <header className="sm-topbar">
        <div className="sm-brand">
          <Icon name="board" size={24} />
          {t.brand}
        </div>
        <label className="sm-picker sm-lesson">
          <Icon name="book" size={17} />
          <select className="sm-select" value={lesson.id} aria-label={ui.lesson}
            onChange={(e) => void handleSelectLesson(e.target.value)}>
            {lessonList.map((item) => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
          </select>
          <Icon name="down" size={16} />
        </label>

        <div className="sm-status" title={status}>
          <span className={`sm-dot${connected ? ' is-live' : ''}`} />
          <span>{status}</span>
        </div>
        <label className="sm-picker sm-locale">
          <Icon name="globe" size={16} />
          <select className="sm-select" value={locale} onChange={(e) => setLocale(e.target.value as Locale)} aria-label="Language">
            <option value="zh-CN">简体中文</option>
            <option value="zh-TW">繁體中文</option>
            <option value="en">English</option>
          </select>
          <Icon name="down" size={15} />
        </label>
        <button type="button" className="sm-btn sm-voice" title={t.voiceSettings} onClick={() => setShowTts(true)}>
          <Icon name={muted ? 'mute' : 'sound'} size={17} />
          {muted ? ui.muted : t.voiceSettings}
        </button>
      </header>

      <main className="sm-stage">
        <ClassroomPlayer
          key={playerKey}
          lesson={lesson}
          port={port}
          locale={locale}
          active={!showTts}
          jumpTo={jumpTo}
          onSpeech={handleSpeech}
        />
      </main>

      {showTts && (
        <dialog className="sm-drawer" ref={drawer} onCancel={() => setShowTts(false)} aria-label={t.voiceSettings}
          onClick={(e) => { if (e.target === e.currentTarget) setShowTts(false); }}>
          <div className="sm-drawer-body">
            <h3><Icon name="sound" />{t.voiceSettings}</h3>
            <label className="sm-field">
              <span>{t.voiceProvider}</span>
              <select value={draftProvider} onChange={(e) => setDraftProvider(e.target.value as TtsProvider)}>
                <option value="edge">{t.providerEdge}</option>
                <option value="kokoro">{t.providerKokoro}</option>
                <option value="browser">{t.providerBrowser}</option>
                <option value="off">{t.providerOff}</option>
                <option value="openai">{t.providerOpenai}</option>
                <option value="volcano">{t.providerVolcano}</option>
                <option value="webhook">{t.providerWebhook}</option>
                <option value="command">{t.providerCommand}</option>
              </select>
            </label>

            <label className="sm-field">
              <span>Rate ({draftRate}x)</span>
              <input
                type="range"
                min="0.7"
                max="1.6"
                step="0.05"
                value={draftRate}
                onChange={(e) => setDraftRate(Number(e.target.value))}
              />
            </label>

            {draftProvider === 'edge' && (
              <label className="sm-field">
                <span>Edge Neural Voice</span>
                <select value={draftEdgeVoice} onChange={(e) => setDraftEdgeVoice(e.target.value)}>
                  <option value="auto">Auto (按语言自动选音色)</option>
                  <option value="zh-CN-XiaoxiaoNeural">晓晓 zh-CN-XiaoxiaoNeural (温柔女声)</option>
                  <option value="zh-CN-YunxiNeural">云希 zh-CN-YunxiNeural (自然男声)</option>
                  <option value="zh-CN-XiaoyiNeural">晓伊 zh-CN-XiaoyiNeural (活泼女声)</option>
                  <option value="zh-TW-HsiaoChenNeural">曉臻 zh-TW-HsiaoChenNeural (台灣女聲)</option>
                  <option value="zh-TW-YunJheNeural">雲哲 zh-TW-YunJheNeural (台灣男聲)</option>
                  <option value="en-US-AriaNeural">Aria en-US-AriaNeural (English Female)</option>
                  <option value="en-US-GuyNeural">Guy en-US-GuyNeural (English Male)</option>
                </select>
              </label>
            )}

            {draftProvider === 'kokoro' && (
              <>
                <label className="sm-field">
                  <span>Local Kokoro Base URL</span>
                  <input value={draftKokoroUrl} onChange={(e) => setDraftKokoroUrl(e.target.value)} placeholder="http://127.0.0.1:8880/v1" />
                </label>
                <label className="sm-field">
                  <span>Kokoro Voice</span>
                  <select value={draftKokoroVoice} onChange={(e) => setDraftKokoroVoice(e.target.value)}>
                    <option value="auto">Auto (中文 zf_xiaobei / English af_heart)</option>
                    <option value="zf_xiaobei">zf_xiaobei (中文女声)</option>
                    <option value="zf_xiaoni">zf_xiaoni (中文女声)</option>
                    <option value="zm_yunjian">zm_yunjian (中文男声)</option>
                    <option value="af_heart">af_heart (English Female)</option>
                    <option value="bf_emma">bf_emma (British Female)</option>
                  </select>
                </label>
              </>
            )}

            {draftProvider === 'openai' && (
              <>
                <label className="sm-field">
                  <span>Base URL</span>
                  <input value={draftOpenaiBase} onChange={(e) => setDraftOpenaiBase(e.target.value)} placeholder="https://api.openai.com/v1" />
                </label>
                <label className="sm-field">
                  <span>API Key {ttsConfig.openai.hasApiKey ? '✓' : ''}</span>
                  <input type="password" value={draftOpenaiKey} onChange={(e) => setDraftOpenaiKey(e.target.value)} placeholder={t.apiKeyHint} />
                </label>
                <label className="sm-field">
                  <span>Model</span>
                  <input value={draftOpenaiModel} onChange={(e) => setDraftOpenaiModel(e.target.value)} />
                </label>
                <label className="sm-field">
                  <span>Voice</span>
                  <input value={draftOpenaiVoice} onChange={(e) => setDraftOpenaiVoice(e.target.value)} />
                </label>
              </>
            )}

            {draftProvider === 'volcano' && (
              <>
                <label className="sm-field">
                  <span>API Key {ttsConfig.volcano.hasApiKey ? '✓' : ''}</span>
                  <input type="password" value={draftVolcKey} onChange={(e) => setDraftVolcKey(e.target.value)} placeholder={t.apiKeyHint} />
                </label>
                <label className="sm-field">
                  <span>Speaker</span>
                  <input value={draftVolcSpeaker} onChange={(e) => setDraftVolcSpeaker(e.target.value)} />
                </label>
              </>
            )}

            {draftProvider === 'webhook' && (
              <label className="sm-field">
                <span>Webhook URL (POST &#123; text, rate &#125; → audio/*)</span>
                <input value={draftWebhookUrl} onChange={(e) => setDraftWebhookUrl(e.target.value)} placeholder="http://127.0.0.1:8880/tts" />
              </label>
            )}

            {draftProvider === 'command' && (
              <>
                <label className="sm-field">
                  <span>Binary</span>
                  <input value={draftCmdBin} onChange={(e) => setDraftCmdBin(e.target.value)} placeholder="piper" />
                </label>
                <label className="sm-field">
                  <span>Args (use &#123;&#123;text&#125;&#125; placeholder; audio to stdout)</span>
                  <input value={draftCmdArgs} onChange={(e) => setDraftCmdArgs(e.target.value)} placeholder="--model zh.onnx --output-raw {{text}}" />
                </label>
              </>
            )}

            <div className="sm-row">
              <button type="button" className="sm-btn is-primary" onClick={() => void handleSaveTts()}>
                {t.save}
              </button>
              <button type="button" className="sm-btn" disabled={muted} onClick={handleTestVoice}>
                {t.testVoice}
              </button>
              <button type="button" className="sm-btn" onClick={() => setShowTts(false)}>
                {t.close}
              </button>
            </div>
            {saveFailed && <p role="alert">{t.saveFailed}</p>}
            {ttsSaved && <p className="sm-hint">✓ {t.saved}</p>}
          </div>
        </dialog>
      )}
    </div>
  );
}
