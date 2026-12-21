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
  saveFailed: string;
  testVoice: string;
  close: string;
  raiseHandDesc: string;
  copyPrompt: string;
  copied: string;
  apiKeyHint: string;
}

export const STRINGS: Record<Locale, UiStrings> = {
  'zh-CN': {
    brand: 'AI 黑板课堂',
    liveConnected: '本地已连接',
    liveOffline: '演示模式',
    voiceSettings: '语音',
    voiceProvider: '语音引擎',
    providerEdge: 'Edge-TTS 神经语音（在线）',
    providerKokoro: 'Kokoro-82M（纯本地开源离线模型）',
    providerBrowser: '浏览器内置朗读',
    providerOff: '静音（仅字幕）',
    providerOpenai: 'OpenAI 兼容接口（含本地 Kokoro/CosyVoice）',
    providerVolcano: '火山引擎 / 豆包 TTS',
    providerWebhook: '自定义 HTTP Webhook',
    providerCommand: '自定义本地命令',
    save: '保存配置',
    saved: '已保存到 ~/.blackboard-skill/tts.json',
    testVoice: '试听已保存的语音',
    saveFailed: '保存失败，请检查本地服务是否已连接。',
    close: '关闭',
    raiseHandDesc: '复制问题和当前板书上下文，粘贴到你的 Agent 对话中。收到补充讲解后，黑板会自动续播。',
    copyPrompt: '复制提问',
    copied: '已复制，请粘贴到 Agent 对话中。',
    apiKeyHint: '留空则保留已保存的密钥',
  },
  'zh-TW': {
    brand: 'AI 黑板課堂',
    liveConnected: '本機已連線',
    liveOffline: '示範模式',
    voiceSettings: '語音',
    voiceProvider: '語音引擎',
    providerEdge: 'Edge-TTS 神經語音（線上）',
    providerKokoro: 'Kokoro-82M（純本機開源離線模型）',
    providerBrowser: '瀏覽器內建朗讀',
    providerOff: '靜音（僅字幕）',
    providerOpenai: 'OpenAI 相容介面（含本機 Kokoro/CosyVoice）',
    providerVolcano: '火山引擎 / 豆包 TTS',
    providerWebhook: '自訂 HTTP Webhook',
    providerCommand: '自訂本機指令',
    save: '儲存設定',
    saved: '已儲存至 ~/.blackboard-skill/tts.json',
    testVoice: '試聽已儲存的語音',
    saveFailed: '儲存失敗，請檢查本機服務連線。',
    close: '關閉',
    raiseHandDesc: '複製問題和目前的板書內容，貼到你的 Agent 對話中。收到補充講解後，黑板會自動續播。',
    copyPrompt: '複製提問',
    copied: '已複製，請貼到 Agent 對話中。',
    apiKeyHint: '留空將保留已儲存的金鑰',
  },
  en: {
    brand: 'Blackboard Skill',
    liveConnected: 'Connected locally',
    liveOffline: 'Demo Mode',
    voiceSettings: 'Voice',
    voiceProvider: 'TTS Provider',
    providerEdge: 'Edge-TTS Neural (online)',
    providerKokoro: 'Kokoro-82M (Local open-source offline)',
    providerBrowser: 'Browser speech',
    providerOff: 'Muted (Subtitles only)',
    providerOpenai: 'OpenAI-compatible (/v1/audio/speech)',
    providerVolcano: 'Volcano / Doubao TTS',
    providerWebhook: 'Custom HTTP Webhook',
    providerCommand: 'Custom Local Command',
    save: 'Save Config',
    saved: 'Saved to ~/.blackboard-skill/tts.json',
    testVoice: 'Test saved voice',
    saveFailed: 'Could not save. Check your connection to the local server.',
    close: 'Close',
    raiseHandDesc: 'Copy the question and its context into your agent chat. Playback resumes when the explanation arrives.',
    copyPrompt: 'Copy question',
    copied: 'Copied. Paste into your agent chat.',
    apiKeyHint: 'Leave blank to keep existing secret',
  },
};

export function detectLocale(sampleText?: string): Locale {
  if (sampleText) {
    const cjk = (sampleText.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (cjk === 0) return 'en';
    if (/[題圖設驗證講課點線這個們]/.test(sampleText)) return 'zh-TW';
    return 'zh-CN';
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'zh-cn';
  if (nav.startsWith('zh-tw') || nav.startsWith('zh-hk')) return 'zh-TW';
  if (nav.startsWith('zh')) return 'zh-CN';
  return 'en';
}

export const PLAYER = {
  'zh-CN': {
    lesson: '切换课程', begin: '开始上课', hint: '空格暂停或继续，点击板书可举手提问', loading: '正在摆好黑板…',
    page: '黑板页', follow: '回到老师', previous: '上一拍', next: '下一拍', replay: '重讲', speed: '语速',
    pause: '暂停', resume: '继续', restart: '从头再看一遍', hand: '举手', zoomIn: '放大', zoomOut: '缩小',
    theme: '黑板亮度', themes: ['黑板', '柔和', '浅色'], step: '进度', part: '第 {n} 问',
    ask: '举手提问', figure: '这张图', placeholder: '把没听懂的地方写在这里…',
    fallback: '浏览器无法写入剪贴板，请手动复制下面的内容。', context: '提问内容', share: '分享思路',
    gotIt: '明白了', again: '再讲一遍', unsure: '我不确定', yes: '对', no: '不对', submit: '提交',
    check: ['到这里，跟上了吗？', '这一步清楚吗？', '能跟上吗？'], input: '写下你的答案', skip: '我不会',
    idea: '写下你的想法（可以不写）', done: '想好了', stuck: '没思路，听老师讲', end: '这道题讲完了。',
    fine: '没关系，我们一起来看。', thinking: '老师在想下一步怎么讲…', muted: '静音',
  },
  'zh-TW': {
    lesson: '切換課程', begin: '開始上課', hint: '空白鍵暫停或繼續，點選板書可舉手提問', loading: '正在準備黑板…',
    page: '黑板頁', follow: '回到老師', previous: '上一拍', next: '下一拍', replay: '重講', speed: '語速',
    pause: '暫停', resume: '繼續', restart: '從頭再看一遍', hand: '舉手', zoomIn: '放大', zoomOut: '縮小',
    theme: '黑板亮度', themes: ['黑板', '柔和', '淺色'], step: '進度', part: '第 {n} 題',
    ask: '舉手提問', figure: '這張圖', placeholder: '把沒聽懂的地方寫在這裡…',
    fallback: '瀏覽器無法寫入剪貼簿，請手動複製下面的內容。', context: '提問內容', share: '分享想法',
    gotIt: '明白了', again: '再講一遍', unsure: '我不確定', yes: '對', no: '不對', submit: '送出',
    check: ['到這裡，跟上了嗎？', '這一步清楚嗎？', '能跟上嗎？'], input: '寫下你的答案', skip: '我不會',
    idea: '寫下你的想法（可以不寫）', done: '想好了', stuck: '沒頭緒，聽老師講', end: '這道題講完了。',
    fine: '沒關係，我們一起來看。', thinking: '老師在想下一步怎麼講…', muted: '靜音',
  },
  en: {
    lesson: 'Switch lesson', begin: 'Start lesson', hint: 'Press Space to pause or resume. Select an item on the board to ask about it.', loading: 'Setting up the board…',
    page: 'Board page', follow: 'Follow teacher', previous: 'Previous step', next: 'Next step', replay: 'Replay', speed: 'Speed',
    pause: 'Pause', resume: 'Resume', restart: 'Start over', hand: 'Ask', zoomIn: 'Zoom in', zoomOut: 'Zoom out',
    theme: 'Board theme', themes: ['Chalk', 'Dim', 'Light'], step: 'Progress', part: 'Part {n}',
    ask: 'Ask a question', figure: 'This diagram', placeholder: 'What would you like to ask?',
    fallback: 'Clipboard unavailable. Copy the text below manually.', context: 'Question with context', share: 'Share idea',
    gotIt: 'Got it', again: 'Explain again', unsure: 'Not sure', yes: 'True', no: 'False', submit: 'Submit',
    check: ['Still with me?', 'Does this step make sense?', 'Ready to move on?'], input: 'Your answer', skip: 'I don’t know',
    idea: 'Write down your idea (optional)', done: 'Ready', stuck: 'Show me how', end: 'Lesson complete.',
    fine: 'Let’s walk through it together.', thinking: 'Preparing the next step…', muted: 'Muted',
  },
};
