import React from 'react';
import { Mic, MicOff, Keyboard } from 'lucide-react';
import { speechSupported, VoiceLang, setVoiceLang } from '../lib/speech';
import { cx } from './ui';

/** Microphone button placed inside an input (absolute, right side). */
export const VoiceButton: React.FC<{
  listening: boolean;
  onStart: () => void;
  onStop: () => void;
  label: string;
}> = ({ listening, onStart, onStop, label }) => {
  if (!speechSupported) return null;
  return (
    <button
      type="button"
      onClick={listening ? onStop : onStart}
      aria-label={listening ? `Stop voice input for ${label}` : `Speak ${label}`}
      title={listening ? 'Listening… tap to stop' : `Speak ${label}`}
      aria-pressed={listening}
      className={cx(
        // Phones: a full 36px target inside the 48px field; desktop keeps the compact 28px button
        'absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-lg transition-colors sm:h-7 sm:w-7 sm:rounded-md',
        listening
          ? 'bg-danger-500 text-white shadow-[0_0_0_4px_rgba(201,58,58,0.18)] motion-safe:animate-pulse'
          : 'bg-secondary-50 text-secondary-500 hover:bg-secondary-100 hover:text-secondary-800 active:bg-secondary-200 sm:bg-transparent sm:text-secondary-400'
      )}
    >
      {listening ? <MicOff className="h-5 w-5 sm:h-4 sm:w-4" /> : <Mic className="h-5 w-5 sm:h-4 sm:w-4" />}
    </button>
  );
};

/** Hindi / English switch for voice input. */
export const VoiceLangToggle: React.FC<{ lang: VoiceLang; onChange: (l: VoiceLang) => void }> = ({ lang, onChange }) => {
  if (!speechSupported) {
    // e.g. Firefox, or a link opened inside WhatsApp: the keyboard's own mic still works
    const touch = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    return touch ? (
      <p className="flex items-center gap-2 text-xs text-secondary-500">
        <Keyboard className="h-3.5 w-3.5 shrink-0" />
        Tip: to speak instead of typing, tap the microphone on your keyboard. For the in-app mic, open this page in Chrome or Safari.
      </p>
    ) : null;
  }
  const pick = (l: VoiceLang) => { setVoiceLang(l); onChange(l); };
  return (
    <div className="flex items-center gap-2 text-xs text-secondary-500">
      <Mic className="h-3.5 w-3.5" />
      <span>Voice input</span>
      <div className="tabs ml-auto !p-0.5 sm:ml-0">
        <button type="button" className={cx('tab !h-8 !px-3 text-sm font-hindi sm:!h-6 sm:!px-2 sm:text-xs', lang === 'hi-IN' && 'tab-active')} onClick={() => pick('hi-IN')} aria-pressed={lang === 'hi-IN'}>हिंदी</button>
        <button type="button" className={cx('tab !h-8 !px-3 text-sm sm:!h-6 sm:!px-2 sm:text-xs', lang === 'en-IN' && 'tab-active')} onClick={() => pick('en-IN')} aria-pressed={lang === 'en-IN'}>English</button>
      </div>
    </div>
  );
};
