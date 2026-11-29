import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { SEASONS, SeasonConfig, getSeason } from '../config/seasons';

export type SeasonDb = ReturnType<typeof supabase.schema>;

interface SeasonContextValue {
  season: SeasonConfig;
  seasons: SeasonConfig[];
  /** Query builder bound to the current season's schema: db.from('ticket_sales') */
  db: SeasonDb;
  /** False for archived seasons: last season is view-only (also enforced in the database). */
  canEdit: boolean;
  /** The current (active) season and its query builder – the dashboard always uses these. */
  activeSeason: SeasonConfig;
  activeDb: SeasonDb;
  setSeasonId: (id: string) => void;
  /** Increments whenever data should be reloaded (season switch). Use in effect deps. */
  version: number;
}

const SeasonContext = createContext<SeasonContextValue | undefined>(undefined);
const STORAGE_KEY = 'ltm.season';

export const SeasonProvider: React.FC<{ children: React.ReactNode; initialSeasonId?: string }> = ({ children, initialSeasonId }) => {
  const [seasonId, setSeasonIdState] = useState<string>(
    () => getSeason(initialSeasonId ?? localStorage.getItem(STORAGE_KEY)).id
  );
  const [version, setVersion] = useState(0);
  const season = getSeason(seasonId);

  const setSeasonId = useCallback((id: string) => {
    const next = getSeason(id).id;
    localStorage.setItem(STORAGE_KEY, next);
    setSeasonIdState(next);
    setVersion(v => v + 1);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.season = season.id;
  }, [season.id]);

  const value = useMemo<SeasonContextValue>(() => {
    const activeSeason = SEASONS.find(s => s.status === 'active') ?? season;
    return {
      season,
      seasons: SEASONS,
      db: supabase.schema(season.schema),
      canEdit: season.status === 'active',
      activeSeason,
      activeDb: supabase.schema(activeSeason.schema),
      setSeasonId,
      version,
    };
  }, [season, setSeasonId, version]);

  return <SeasonContext.Provider value={value}>{children}</SeasonContext.Provider>;
};

export const useSeason = () => {
  const ctx = useContext(SeasonContext);
  if (!ctx) throw new Error('useSeason must be used within SeasonProvider');
  return ctx;
};
