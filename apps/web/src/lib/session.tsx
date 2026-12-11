import type { Me } from '@nearcircle/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { post } from './api';
import { getToken, onAuthChange } from './auth';

interface SessionValue {
  me: Me | null;
  loading: boolean;
  signedIn: boolean;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionValue>({ me: null, loading: true, signedIn: false, refresh: async () => undefined });

function useToken() {
  return useSyncExternalStore(onAuthChange, getToken, () => null);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const token = useToken();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['session', token],
    enabled: Boolean(token),
    queryFn: async () => {
      const ref = sessionStorage.getItem('nc.ref');
      const res = await post<{ me: Me }>('/session', ref ? { ref } : {});
      return res.me;
    },
    staleTime: 60_000,
    retry: 1,
  });

  useEffect(() => {
    if (!token) qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'public' });
  }, [token, qc]);

  const value: SessionValue = {
    me: token ? (query.data ?? null) : null,
    loading: Boolean(token) && query.isLoading,
    signedIn: Boolean(token) && Boolean(query.data),
    refresh: async () => {
      await qc.invalidateQueries({ queryKey: ['session'] });
    },
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

/** Update the cached account after a mutation that returns `{ me }`. */
export function useSetMe() {
  const qc = useQueryClient();
  return (me: Me) => qc.setQueriesData({ queryKey: ['session'] }, me);
}
