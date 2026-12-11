import React, { useState } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { ORG_NAME, ORG_TAGLINE, ORG_ADDRESS, APP_NAME, SEASONS, formatDrawDate } from '../config/seasons';

const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = SEASONS.find(s => s.status === 'active')!;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email || !password) {
      setError('Enter your email and password.');
      return;
    }
    try {
      setLoading(true);
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        setError(error.message.includes('Invalid login credentials')
          ? 'That email and password don\'t match. Check them and try again.'
          : 'Sign-in failed. Check your internet connection and try again.');
        return;
      }
      toast.success('Signed in');
    } catch {
      setError('Sign-in failed. Check your internet connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-[100dvh] lg:grid-cols-[1.1fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-primary-900 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-3">
          <span className="font-hindi text-lg font-semibold leading-snug text-white">{ORG_NAME}</span>
        </div>

        {/* Diary motif: a field of ticket-diary cells, a few marked paid */}
        <div aria-hidden className="grid grid-cols-[repeat(22,minmax(0,1fr))] gap-1 opacity-90">
          {Array.from({ length: 22 * 9 }).map((_, i) => {
            const v = (Math.imul(i + 7, 2654435761) >>> 0) % 11;
            const color = v < 4 ? 'bg-accent' : v < 6 ? 'bg-success-400' : 'bg-white/10';
            return <span key={i} className={`aspect-square rounded-[3px] ${color}`} />;
          })}
        </div>

        <div>
          <p className="text-3xl font-semibold leading-tight text-white">
            Every ticket, diary and rupee<br />for the trust, in one place.
          </p>
          <p className="mt-3 text-primary-200">
            {active.name} ({active.year}): {active.totalTickets.toLocaleString('en-IN')} tickets across {active.totalDiaries.toLocaleString('en-IN')} diaries.
            {active.drawDate && <> Lucky draw on {formatDrawDate(active.drawDate)}.</>}
          </p>
          <p className="mt-6 font-hindi text-sm text-primary-300">{ORG_TAGLINE}<br />{ORG_ADDRESS}</p>
        </div>
      </div>

      {/* Form */}
      <div className="flex flex-col bg-white lg:items-center lg:justify-center lg:px-6 lg:py-12">
        {/* Phone brand header */}
        <div className="relative overflow-hidden bg-primary-900 px-6 pb-10 pt-safe text-white lg:hidden">
          <div aria-hidden className="absolute -right-6 -top-6 grid grid-cols-[repeat(8,14px)] gap-1 opacity-30">
            {Array.from({ length: 64 }).map((_, i) => {
              const v = (Math.imul(i + 7, 2654435761) >>> 0) % 11;
              return <span key={i} className={`h-[14px] w-[14px] rounded-[3px] ${v < 4 ? 'bg-accent' : v < 6 ? 'bg-success-400' : 'bg-white/20'}`} />;
            })}
          </div>
          <img src="/logo192.png" alt="" className="relative mt-10 h-14 w-14 rounded-2xl shadow-strong ring-1 ring-white/20" />
          <p className="relative mt-4 font-hindi text-xl font-semibold leading-snug">{ORG_NAME}</p>
          <p className="relative mt-1 text-sm text-primary-200">
            {active.name} ({active.year}) · {active.totalTickets.toLocaleString('en-IN')} tickets
          </p>
        </div>
        <div className="relative -mt-5 w-full flex-1 rounded-t-3xl bg-white px-6 pb-10 pt-8 lg:mt-0 lg:max-w-sm lg:flex-none lg:rounded-none lg:p-0">
          <h1 className="text-2xl font-semibold text-secondary-900">Sign in</h1>
          <p className="mt-1 hidden font-hindi text-sm text-secondary-500 lg:block">{ORG_NAME}</p>
          <p className="text-sm text-secondary-500">{APP_NAME}</p>

          <form className="mt-8 space-y-5" onSubmit={handleLogin} noValidate>
            <div>
              <label htmlFor="email" className="label">Email</label>
              <input id="email" type="email" autoComplete="email" value={email}
                onChange={e => setEmail(e.target.value)} className="input h-12 sm:h-11" disabled={loading} autoFocus={!window.matchMedia('(pointer: coarse)').matches} />
            </div>
            <div>
              <label htmlFor="password" className="label">Password</label>
              <div className="relative">
                <input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                  value={password} onChange={e => setPassword(e.target.value)} className="input h-12 pr-12 sm:h-11 sm:pr-11" disabled={loading} />
                <button type="button" onClick={() => setShowPassword(s => !s)}
                  className="absolute inset-y-0 right-0 flex w-12 items-center sm:w-11 justify-center text-secondary-400 hover:text-secondary-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{error}</p>}

            <button type="submit" disabled={loading} className="btn-primary btn-lg w-full">
              {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> Signing in…</> : 'Sign in'}
            </button>
          </form>

          <p className="mt-8 text-xs text-secondary-500">
            For trust staff only. Ask your administrator if you need an account.
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
