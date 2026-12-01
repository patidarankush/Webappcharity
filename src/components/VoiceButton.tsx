import React from 'react';
import { Mic, MicOff } from 'lucide-react';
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
        'absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-md transition-colors',
        listening ? 'bg-danger-500 text-white motion-safe:animate-pulse' : 'text-secondary-400 hover:bg-secondary-100 hover:text-secondary-800'
      )}
    >
      {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
    </button>
  );
};

/** Hindi / English switch for voice input. */
export const VoiceLangToggle: React.FC<{ lang: VoiceLang; onChange: (l: VoiceLang) => void }> = ({ lang, onChange }) => {
  if (!speechSupported) return null;
  const pick = (l: VoiceLang) => { setVoiceLang(l); onChange(l); };
  return (
    <div className="flex items-center gap-2 text-xs text-secondary-500">
      <Mic className="h-3.5 w-3.5" />
      <span>Voice input</span>
      <div className="tabs !p-0.5">
        <button type="button" className={cx('tab !h-6 !px-2 text-xs font-hindi', lang === 'hi-IN' && 'tab-active')} onClick={() => pick('hi-IN')} aria-pressed={lang === 'hi-IN'}>हिंदी</button>
        <button type="button" className={cx('tab !h-6 !px-2 text-xs', lang === 'en-IN' && 'tab-active')} onClick={() => pick('en-IN')} aria-pressed={lang === 'en-IN'}>English</button>
      </div>
    </div>
  );
};
