// 瀏覽器 TTS（Web Speech API），優先使用 zh-TW 語音
const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined

export const speechSupported = !!synth

function pickVoice() {
  const voices = synth?.getVoices() ?? []
  return voices.find(v => v.lang === 'zh-TW') ?? voices.find(v => v.lang.startsWith('zh')) ?? null
}

export function speak(text: string, onEnd?: () => void) {
  if (!synth) return
  synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'zh-TW'
  u.rate = 0.95
  const v = pickVoice()
  if (v) u.voice = v
  u.onend = () => onEnd?.()
  u.onerror = () => onEnd?.()
  synth.speak(u)
}

export function stopSpeaking() { synth?.cancel() }
