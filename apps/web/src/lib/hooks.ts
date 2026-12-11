import { useEffect, useRef, useState } from 'react';

/** Calls `onVisible` when the sentinel scrolls into view (infinite scrolling). */
export function useInView<T extends Element>(onVisible: () => void, enabled: boolean) {
  const ref = useRef<T | null>(null);
  const cb = useRef(onVisible);
  cb.current = onVisible;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && cb.current(), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [enabled]);
  return ref;
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useLocalState<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  }, [key, v]);
  return [v, setV] as const;
}

export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>(() => (localStorage.getItem('nc.theme') as 'light' | 'dark' | null) ?? 'system');
  useEffect(() => {
    const dark = theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : theme === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    if (theme === 'system') localStorage.removeItem('nc.theme');
    else localStorage.setItem('nc.theme', theme);
  }, [theme]);
  return [theme, setTheme] as const;
}

export async function shareLink(url: string, title: string, ref?: string | null): Promise<'shared' | 'copied'> {
  const u = new URL(url, location.origin);
  if (ref) u.searchParams.set('ref', ref);
  const link = u.toString();
  if (navigator.share) {
    try {
      await navigator.share({ title, url: link });
      return 'shared';
    } catch {
      /* fall through to copy */
    }
  }
  await navigator.clipboard.writeText(link);
  return 'copied';
}
