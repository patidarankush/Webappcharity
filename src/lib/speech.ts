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

/** Voice input only works on https (or localhost); a phone opening the app over plain http gets "not-allowed". */
export const speechSecure = typeof window === 'undefined' || window.isSecureContext;

const isIOS = typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

const SILENCE_MS = 1800;   // stop this long after the last words (mobile engines may keep listening)
const MAX_MS = 15000;      // hard stop, so a field never stays "listening"

/** One recogniser at a time; `listeningId` tells which field is listening. */
export function useSpeech() {
  const recRef = useRef<any>(null);
  const [listeningId, setListeningId] = useState<string | null>(null);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** What the last voice input put into a field, shown as a confirmation. */
  const [heard, setHeard] = useState<{ id: string; text: string } | null>(null);

  const stop = useCallback(() => {
    // stop() (not abort) so the engine still hands over what it heard; onend clears the state
    const rec = recRef.current;
    if (!rec) { setListeningId(null); return; }
    try { rec.stop(); } catch { /* already stopped */ }
  }, []);

  /**
   * onText is called live with everything heard so far (final = false), then once more
   * with the finished text (final = true). Callers should replace, not append, each time.
   */
  const start = useCallback((id: string, lang: VoiceLang, onText: (text: string, final: boolean) => void) => {
    if (!Recognition) return;
    if (!speechSecure) {
      setError('Voice input needs a secure (https) link. Open the app with its https:// address.');
      return;
    }
    // Only one recogniser: drop the previous one without delivering its text
    const prev = recRef.current;
    if (prev) { prev.__dropped = true; try { prev.abort(); } catch { /* noop */ } }

    const rec = new Recognition();
    rec.lang = lang;
    // Interim results give live feedback and let us finish on silence; iOS Safari also
    // sometimes ends without ever marking a result final, so the last interim text is kept.
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    let finalText = '';
    let pending = '';
    let delivered = false;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const hardStop = setTimeout(() => { try { rec.stop(); } catch { /* noop */ } }, MAX_MS);

    const deliver = () => {
      if (delivered || rec.__dropped) return;
      const text = (finalText || pending).trim();
      if (text) { delivered = true; onText(text, true); setHeard({ id, text }); }
    };

    rec.onresult = (e: any) => {
      let fin = '';
      let live = '';
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) fin += ' ' + r[0].transcript;
        else live += ' ' + r[0].transcript;
      }
      finalText = fin.trim();
      pending = (fin + live).trim();
      setInterim(pending);
      // Fill the field as the words come in, so the user sees what is being understood
      if (pending && !rec.__dropped && !delivered) onText(pending, false);
      clearTimeout(silence);
      if (finalText && !live.trim()) {
        // Final result: fill the field now; Android Chrome can take a while to fire onend
        deliver();
        try { rec.stop(); } catch { /* noop */ }
      } else {
        silence = setTimeout(() => { try { rec.stop(); } catch { /* noop */ } }, SILENCE_MS);
      }
    };
    rec.onerror = (e: any) => {
      if (e.error === 'aborted') return;
      if (e.error === 'no-speech' && pending) return; // heard something: keep it
      setError(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? isIOS
            ? 'Microphone or speech recognition is blocked. On iPhone: Settings → Safari → Microphone → Allow, and Settings → Screen Time → Content & Privacy → Speech Recognition → Allow.'
            : 'Microphone access is blocked. Tap the lock icon next to the address, allow the microphone, then try again.'
          : e.error === 'audio-capture'
            ? 'No microphone was found, or another app is using it.'
            : e.error === 'no-speech'
              ? 'Didn’t hear anything. Tap the microphone and speak again.'
              : e.error === 'network'
                ? 'Voice input needs an internet connection.'
                : e.error === 'language-not-supported'
                  ? 'This language isn’t available for voice input on this phone. Try the other language.'
                  : 'Voice input stopped. Try again.'
      );
    };
    rec.onend = () => {
      clearTimeout(silence);
      clearTimeout(hardStop);
      deliver();
      if (recRef.current === rec) { recRef.current = null; setListeningId(null); setInterim(''); }
    };

    recRef.current = rec;
    setError(null);
    setInterim('');
    setHeard(null);
    setListeningId(id);
    try {
      // Must run inside the tap itself (iOS refuses otherwise)
      rec.start();
      if ('vibrate' in navigator) try { navigator.vibrate(15); } catch { /* noop */ }
    } catch {
      clearTimeout(hardStop);
      recRef.current = null;
      setListeningId(null);
      setError('Voice input could not start. Wait a moment and tap the microphone again.');
    }
  }, []);

  /** Stop and throw away whatever was heard (e.g. the form was closed). */
  const cancel = useCallback(() => {
    const rec = recRef.current;
    if (rec) { rec.__dropped = true; try { rec.abort(); } catch { /* noop */ } }
    recRef.current = null;
    setListeningId(null);
    setInterim('');
  }, []);

  useEffect(() => () => {
    const rec = recRef.current;
    if (rec) { rec.__dropped = true; try { rec.abort(); } catch { /* noop */ } }
  }, []);

  return { listeningId, interim, heard, error, start, stop, cancel, clearError: () => setError(null) };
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
