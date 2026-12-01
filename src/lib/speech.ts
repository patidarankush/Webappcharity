// Voice input using the browser's built-in speech recognition (Chrome, Edge,
// Android Chrome, Safari). No extra library. Audio is processed by the browser
// vendor's speech service, so it needs an internet connection.
import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceLang = 'hi-IN' | 'en-IN';

const Recognition: any =
  typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : undefined;

export const speechSupported = !!Recognition;

const LANG_KEY = 'ltm.voiceLang';
export const getVoiceLang = (): VoiceLang => (localStorage.getItem(LANG_KEY) === 'hi-IN' ? 'hi-IN' : 'en-IN');
export const setVoiceLang = (l: VoiceLang) => localStorage.setItem(LANG_KEY, l);

/** One recogniser at a time; `listeningId` tells which field is listening. */
export function useSpeech() {
  const recRef = useRef<any>(null);
  const [listeningId, setListeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    recRef.current?.stop();
    recRef.current = null;
    setListeningId(null);
  }, []);

  const start = useCallback((id: string, lang: VoiceLang, onText: (text: string) => void) => {
    if (!Recognition) return;
    recRef.current?.abort();
    const rec = new Recognition();
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    rec.onresult = (e: any) => {
      const text = Array.from(e.results as ArrayLike<any>).map((r: any) => r[0].transcript).join(' ').trim();
      if (text) onText(text);
    };
    rec.onerror = (e: any) => {
      setError(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Microphone access is blocked. Allow the microphone for this site in the browser settings.'
          : e.error === 'no-speech'
            ? 'Didn’t hear anything. Tap the microphone and speak again.'
            : e.error === 'network'
              ? 'Voice input needs an internet connection.'
              : 'Voice input stopped. Try again.'
      );
    };
    rec.onend = () => { if (recRef.current === rec) { recRef.current = null; setListeningId(null); } };
    recRef.current = rec;
    setError(null);
    setListeningId(id);
    try { rec.start(); } catch { setListeningId(null); }
  }, []);

  useEffect(() => () => recRef.current?.abort(), []);

  return { listeningId, error, start, stop, clearError: () => setError(null) };
}

// ---------- spoken numbers -> digits ----------
const WORD_DIGITS: Record<string, string> = {
  zero: '0', oh: '0', o: '0', one: '1', two: '2', to: '2', too: '2', three: '3', four: '4', for: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9',
  'शून्य': '0', 'जीरो': '0', 'ज़ीरो': '0', 'एक': '1', 'दो': '2', 'तीन': '3', 'चार': '4', 'पांच': '5', 'पाँच': '5',
  'छह': '6', 'छः': '6', 'छे': '6', 'सात': '7', 'आठ': '8', 'नौ': '9',
};
const REPEAT: Record<string, number> = { double: 2, triple: 3, 'डबल': 2, 'ट्रिपल': 3 };

/** "nine eight double seven 6 5" / "नौ आठ सात" / "९८७" -> "987765" */
export function spokenToDigits(text: string): string {
  const normalised = text
    .replace(/[०-९]/g, ch => String('०१२३४५६७८९'.indexOf(ch)))
    .toLowerCase()
    .replace(/[,.\-]/g, ' ');
  let out = '';
  let repeat = 1;
  for (const token of normalised.split(/\s+/).filter(Boolean)) {
    if (REPEAT[token]) { repeat = REPEAT[token]; continue; }
    const digits = /^\d+$/.test(token) ? token : WORD_DIGITS[token];
    if (!digits) continue;
    out += digits[0].repeat(repeat) + digits.slice(1);
    repeat = 1;
  }
  return out;
}
