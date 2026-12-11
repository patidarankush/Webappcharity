import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, Ticket, BookOpen, Search, Menu, X, LogOut, Trophy, ChevronsUpDown, Check, MonitorPlay, Lock, ChevronDown,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { useSeason } from '../contexts/SeasonContext';
import { ORG_NAME, APP_NAME } from '../config/seasons';
import { ArchivedSeasonNotice, cx } from './ui';

const navigation = [
  { name: 'Dashboard', href: '/', icon: LayoutDashboard },
  { name: 'Ticket sales', href: '/tickets', icon: Ticket },
  { name: 'Diaries & issuers', href: '/diaries', icon: BookOpen },
  { name: 'Search', href: '/search', icon: Search },
];

// Draw-related links sit at the bottom of the sidebar, above the account
const drawNavigation = [
  { name: 'Winners', href: '/winners', icon: Trophy },
];

// Phone bottom tab bar: short labels so five fit side by side
const tabNavigation = [
  { name: 'Home', href: '/', icon: LayoutDashboard },
  { name: 'Sales', href: '/tickets', icon: Ticket },
  { name: 'Diaries', href: '/diaries', icon: BookOpen },
  { name: 'Search', href: '/search', icon: Search },
  { name: 'Winners', href: '/winners', icon: Trophy },
];

const SeasonSwitcher: React.FC = () => {
  const { season, seasons, setSeasonId } = useSeason();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(o => !o)}
        className="flex w-full items-center gap-3 rounded-xl bg-white/[0.06] px-3 py-2.5 text-left ring-1 ring-white/10 transition hover:bg-white/10"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-sm font-bold text-primary-900">
          S{season.name.replace(/\D/g, '')}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-white">{season.name}</span>
          <span className="block text-xs text-primary-200">
            {season.year} · {season.status === 'active' ? 'Current season' : 'Archive'}
          </span>
        </span>
        <ChevronsUpDown className="h-4 w-4 text-primary-300" />
      </button>
      {open && (
        <ul role="listbox" className="absolute left-0 right-0 z-50 mt-2 overflow-hidden rounded-xl bg-white p-1 shadow-strong">
          {seasons.map(s => (
            <li key={s.id}>
              <button
                role="option"
                aria-selected={s.id === season.id}
                aria-disabled={s.locked || undefined}
                disabled={s.locked}
                title={s.locked ? `${s.name} is locked` : undefined}
                onClick={() => {
                  setOpen(false);
                  if (!s.locked && s.id !== season.id) {
                    setSeasonId(s.id);
                    toast.success(`Switched to ${s.name} (${s.year})`);
                  }
                }}
                className={cx(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left',
                  s.locked ? 'cursor-not-allowed opacity-60' : 'hover:bg-secondary-50'
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-secondary-900">{s.name} · {s.year}</span>
                  <span className="block text-xs text-secondary-500">
                    {s.locked ? 'Locked' : s.status === 'active' ? 'Current season' : 'Last year, archived'}
                  </span>
                </span>
                {s.locked ? <Lock className="h-4 w-4 text-secondary-400" /> : s.id === season.id && <Check className="h-4 w-4 text-success-500" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const { user, signOut } = useAuth();
  const { season } = useSeason();

  const mainRef = useRef<HTMLElement>(null);

  // New screen: close the drawer and start at the top (phones scroll the window, desktop scrolls <main>)
  useEffect(() => {
    setSidebarOpen(false);
    window.scrollTo(0, 0);
    mainRef.current?.scrollTo(0, 0);
  }, [location.pathname]);

  const handleLogout = async () => {
    try {
      await signOut();
      toast.success('Signed out');
    } catch {
      toast.error('Could not sign out. Try again.');
    }
  };

  const isActive = (href: string) => (href === '/' ? location.pathname === '/' : location.pathname.startsWith(href));

  const navLink = (item: { name: string; href: string; icon: React.ElementType }) => {
    const active = isActive(item.href);
    return (
      <Link
        key={item.name}
        to={item.href}
        aria-current={active ? 'page' : undefined}
        className={cx(
          'group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
          active ? 'bg-white/10 text-white' : 'text-primary-200 hover:bg-white/5 hover:text-white'
        )}
      >
        {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-accent" />}
        <item.icon className={cx('h-[18px] w-[18px]', active ? 'text-accent' : 'text-primary-300 group-hover:text-primary-100')} />
        {item.name}
      </Link>
    );
  };

  const sidebar = (
    <div className="flex h-full flex-col bg-primary-900 text-primary-100">
      <div className="flex items-start gap-3 px-5 pb-5 pt-6" style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}>
        <div className="min-w-0">
          <p className="font-hindi text-[13px] font-semibold leading-snug text-white">{ORG_NAME}</p>
          <p className="truncate text-xs text-primary-300">{APP_NAME}</p>
        </div>
        <button className="ml-auto rounded-md p-1 text-primary-300 hover:text-white lg:hidden" onClick={() => setSidebarOpen(false)} aria-label="Close menu">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="px-4"><SeasonSwitcher /></div>

      <nav className="mt-6 flex-1 space-y-0.5 overflow-y-auto px-3" aria-label="Main">
        {navigation.map(navLink)}
      </nav>

      <nav className="space-y-0.5 border-t border-white/10 px-3 py-3" aria-label="Lucky draw">
        {drawNavigation.map(navLink)}
        <a
          href={`/public-winners?season=${season.id}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-primary-200 transition-colors hover:bg-white/5 hover:text-white"
        >
          <MonitorPlay className="h-[18px] w-[18px] text-primary-300" />
          Public winners screen
        </a>
      </nav>

      <div className="border-t border-white/10 p-4 pb-safe">
        <div className="flex items-center gap-3 pb-1 lg:pb-0">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-sm font-semibold text-white">
            {(user?.email?.[0] ?? '?').toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm text-white">{user?.email}</p>
            <p className="text-xs text-primary-300">Signed in</p>
          </div>
          <button onClick={handleLogout} className="rounded-lg p-2 text-primary-300 hover:bg-white/10 hover:text-white" aria-label="Sign out" title="Sign out">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-secondary-50 lg:flex lg:h-screen lg:min-h-0">
      {/* Phone/tablet drawer ("More") */}
      <div className={cx('fixed inset-0 z-40 lg:hidden', sidebarOpen ? '' : 'pointer-events-none')} aria-hidden={!sidebarOpen}>
        <div className={cx('absolute inset-0 bg-primary-900/50 backdrop-blur-[1px] transition-opacity', sidebarOpen ? 'opacity-100' : 'opacity-0')} onClick={() => setSidebarOpen(false)} />
        <aside className={cx('absolute inset-y-0 left-0 w-[85vw] max-w-xs shadow-strong transition-transform duration-300 ease-out', sidebarOpen ? 'translate-x-0' : '-translate-x-full')}>
          {sidebar}
        </aside>
      </div>

      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebar}</aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phone/tablet app bar */}
        <header className="sticky top-0 z-30 bg-primary-900 text-white pt-safe lg:hidden">
          <div className="flex h-14 items-center gap-2 px-2">
            <button onClick={() => setSidebarOpen(true)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-primary-100 active:bg-white/10" aria-label="Open menu">
              <Menu className="h-6 w-6" />
            </button>
            <img src="/logo192.png" alt="" className="h-8 w-8 shrink-0 rounded-lg" />
            <span className="min-w-0 flex-1 truncate font-hindi text-[15px] font-semibold leading-tight">{ORG_NAME}</span>
            <button
              onClick={() => setSidebarOpen(true)}
              className="flex shrink-0 items-center gap-1 rounded-full bg-accent px-3 py-1.5 text-xs font-bold text-primary-900 active:bg-accent-strong"
              aria-label={`${season.name} ${season.year}. Change season`}
            >
              S{season.name.replace(/\D/g, '')} · {season.year}
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </header>

        <main ref={mainRef} className="flex-1 lg:overflow-y-auto">
          <div className="mx-auto w-full max-w-[1400px] space-y-5 px-3 pt-4 pb-tabbar sm:space-y-6 sm:px-6 sm:pt-6 lg:px-10 lg:py-8">
            {/* The dashboard always shows the current season, so no archive notice there */}
            {location.pathname !== '/' && <ArchivedSeasonNotice />}
            {children}
          </div>
        </main>

        {/* Phone/tablet bottom tab bar */}
        <nav
          className="fixed inset-x-0 bottom-0 z-30 border-t border-secondary-200 bg-white/95 pb-safe shadow-[0_-4px_16px_-8px_rgba(22,28,63,0.18)] backdrop-blur-md lg:hidden"
          aria-label="Sections"
        >
          <div className="mx-auto grid h-16 max-w-xl grid-cols-5">
            {tabNavigation.map(item => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  to={item.href}
                  aria-current={active ? 'page' : undefined}
                  className="flex flex-col items-center justify-center gap-1 text-[11px] font-semibold"
                >
                  <span className={cx('flex h-8 w-14 items-center justify-center rounded-full transition-colors', active ? 'bg-accent-soft text-accent-ink' : 'text-secondary-400')}>
                    <item.icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.4 : 2} />
                  </span>
                  <span className={active ? 'text-primary-900' : 'text-secondary-500'}>{item.name}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
};

export default Layout;
