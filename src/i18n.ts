export type Locale = 'zh-CN' | 'zh-TW' | 'en';

export interface UiStrings {
  brand: string;
  liveConnected: string;
  liveOffline: string;
  voiceSettings: string;
  voiceProvider: string;
  providerEdge: string;
  providerKokoro: string;
  providerBrowser: string;
  providerOff: string;
  providerOpenai: string;
  providerVolcano: string;
  providerWebhook: string;
  providerCommand: string;
  save: string;
  saved: string;
  testVoice: string;
  close: string;
  raiseHandTitle: string;
  raiseHandDesc: string;
  copyPrompt: string;
  copied: string;
  waitingPush: string;
  apiKeyHint: string;
}

export const STRINGS: Record<Locale, UiStrings> = {
  'zh-CN': {
    brand: 'AI 黑板课堂',
    liveConnected: '已连接本地 Agent',
    liveOffline: '演示模式',
    voiceSettings: '语音配置',
    voiceProvider: '语音引擎',
    providerEdge: 'Edge-TTS 神经语音（零算力免费高拟真，推荐）',
    providerKokoro: 'Kokoro-82M（纯本地开源离线模型）',
    providerBrowser: '浏览器内置朗读（离线兜底）',
    providerOff: '静音（仅字幕）',
    providerOpenai: 'OpenAI 兼容接口（含本地 Kokoro/CosyVoice）',
    providerVolcano: '火山引擎 / 豆包 TTS',
    providerWebhook: '自定义 HTTP Webhook',
    providerCommand: '自定义本地命令',
    save: '保存配置',
    saved: '已保存到 ~/.blackboard-skill/tts.json',
    testVoice: '试听一句',
    close: '关闭',
    raiseHandTitle: '已生成黑板提问锚点',
    raiseHandDesc: '复制下面这段带板书坐标的上下文，发给你的 Claude / Codex / WorkBuddy；它生成插讲拍后，这块黑板会自动热更新续播：',
    copyPrompt: '一键复制提问',
    copied: '已复制，去对话框粘贴即可',
    waitingPush: '等待宿主 Agent 推送插讲拍…',
    apiKeyHint: '留空则保留已保存的密钥',
  },
  'zh-TW': {
    brand: 'AI 黑板課堂',
    liveConnected: '已連線本機 Agent',
    liveOffline: '示範模式',
    voiceSettings: '語音設定',
    voiceProvider: '語音引擎',
    providerEdge: 'Edge-TTS 神經語音（免算力高擬真，推薦）',
    providerKokoro: 'Kokoro-82M（純本機開源離線模型）',
    providerBrowser: '瀏覽器內建朗讀（離線備援）',
    providerOff: '靜音（僅字幕）',
    providerOpenai: 'OpenAI 相容介面（含本機 Kokoro/CosyVoice）',
    providerVolcano: '火山引擎 / 豆包 TTS',
    providerWebhook: '自訂 HTTP Webhook',
    providerCommand: '自訂本機指令',
    save: '儲存設定',
    saved: '已儲存至 ~/.blackboard-skill/tts.json',
    testVoice: '試聽一句',
    close: '關閉',
    raiseHandTitle: '已產生黑板提問錨點',
    raiseHandDesc: '複製下方帶有板書錨點的上下文，貼給你的 Claude / Codex / WorkBuddy；它產生補充講解後，這塊黑板會自動熱更新續播：',
    copyPrompt: '一鍵複製提問',
    copied: '已複製，回到對話框貼上即可',
    waitingPush: '等待宿主 Agent 推送補充講解…',
    apiKeyHint: '留空將保留已儲存的金鑰',
  },
  en: {
    brand: 'Blackboard Skill',
    liveConnected: 'Local Agent Live',
    liveOffline: 'Demo Mode',
    voiceSettings: 'Voice (TTS)',
    voiceProvider: 'TTS Provider',
    providerEdge: 'Edge-TTS Neural (Zero-GPU, natural voice)',
    providerKokoro: 'Kokoro-82M (Local open-source offline)',
    providerBrowser: 'Browser Web Speech (Fallback)',
    providerOff: 'Muted (Subtitles only)',
    providerOpenai: 'OpenAI-compatible (/v1/audio/speech)',
    providerVolcano: 'Volcano / Doubao TTS',
    providerWebhook: 'Custom HTTP Webhook',
    providerCommand: 'Custom Local Command',
    save: 'Save Config',
    saved: 'Saved to ~/.blackboard-skill/tts.json',
    testVoice: 'Test Voice',
    close: 'Close',
    raiseHandTitle: 'Raise-Hand Context Ready',
    raiseHandDesc: 'Copy this anchored question into Claude Code / Codex / WorkBuddy. Once your agent pushes the follow-up beats, this blackboard will hot-update and resume automatically:',
    copyPrompt: 'Copy Anchored Prompt',
    copied: 'Copied! Paste into your agent chat.',
    waitingPush: 'Waiting for host agent to push follow-up beats…',
    apiKeyHint: 'Leave blank to keep existing secret',
  },
};

export function detectLocale(sampleText?: string): Locale {
  if (sampleText) {
    const cjk = (sampleText.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (cjk < 4) return 'en';
    if (/[題圖設驗證講課點線這個們]/.test(sampleText)) return 'zh-TW';
    return 'zh-CN';
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'zh-cn';
  if (nav.startsWith('zh-tw') || nav.startsWith('zh-hk')) return 'zh-TW';
  if (nav.startsWith('zh')) return 'zh-CN';
  return 'en';
}
