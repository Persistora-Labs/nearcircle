import { useQuery } from '@tanstack/react-query';
import { Bell, Compass, Home, Plus, Shield, User, UsersRound } from 'lucide-react';
import { type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { get } from '../lib/api';
import { useSession } from '../lib/session';
import { Logo, LogoMark } from '../ui/Logo';
import { Avatar, cx } from '../ui/primitives';

const NAV = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/explore', label: 'Explore', icon: Compass },
  { to: '/create', label: 'Create', icon: Plus, primary: true },
  { to: '/circles', label: 'Circles', icon: UsersRound },
  { to: '/me', label: 'Profile', icon: User },
] as const;

function useUnread() {
  const { signedIn } = useSession();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => get<{ unread: number }>('/notifications'),
    enabled: signedIn,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  return q.data?.unread ?? 0;
}

function BellLink({ className }: { className?: string }) {
  const unread = useUnread();
  return (
    <Link to="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className={cx('relative inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-sunken hover:text-fg', className)}>
      <Bell className="size-[22px]" />
      {unread > 0 && <span className="absolute right-1.5 top-1.5 flex min-w-4 items-center justify-center rounded-full bg-coral-500 px-1 text-[10px] font-bold text-white">{unread > 9 ? '9+' : unread}</span>}
    </Link>
  );
}

export function AppShell() {
  const { me, signedIn } = useSession();
  const loc = useLocation();
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1240px]">
      <a href="#main" className="sr-only z-50 rounded bg-fg px-3 py-2 text-bg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      {/* Desktop rail */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-line px-4 py-5 lg:flex">
        <Link to="/" className="mb-6 px-2">
          <Logo />
        </Link>
        <nav aria-label="Primary" className="flex flex-col gap-1">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={'end' in n}
              className={({ isActive }) =>
                cx(
                  'flex items-center gap-3.5 rounded-2xl px-3.5 py-3 text-[15px] font-semibold transition',
                  'primary' in n
                    ? 'mt-1 bg-brand text-on-brand hover:bg-brand-strong'
                    : isActive
                      ? 'bg-sunken text-fg'
                      : 'text-muted hover:bg-sunken hover:text-fg',
                )
              }
            >
              <n.icon className="size-[22px]" aria-hidden />
              {n.label}
            </NavLink>
          ))}
          <NavLink to="/notifications" className={({ isActive }) => cx('flex items-center gap-3.5 rounded-2xl px-3.5 py-3 text-[15px] font-semibold', isActive ? 'bg-sunken' : 'text-muted hover:bg-sunken hover:text-fg')}>
            <Bell className="size-[22px]" aria-hidden /> Notifications
          </NavLink>
          {me?.role === 'admin' && (
            <NavLink to="/admin" className={({ isActive }) => cx('flex items-center gap-3.5 rounded-2xl px-3.5 py-3 text-[15px] font-semibold', isActive ? 'bg-sunken' : 'text-muted hover:bg-sunken hover:text-fg')}>
              <Shield className="size-[22px]" aria-hidden /> Moderation
            </NavLink>
          )}
        </nav>
        {!signedIn && (
          <Link to="/" className="mt-4 rounded-2xl bg-brand px-4 py-3 text-center font-semibold text-on-brand hover:bg-brand-strong">
            Join NearCircle — it’s free
          </Link>
        )}
        {me && (
          <Link to="/me" className="mt-auto flex items-center gap-3 rounded-2xl p-2.5 hover:bg-sunken">
            <Avatar user={me} size={38} />
            <span className="min-w-0 leading-tight">
              <span className="block truncate font-bold">{me.displayName}</span>
              <span className="block truncate text-[13px] text-muted">@{me.username}</span>
            </span>
          </Link>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-bg/85 px-3 backdrop-blur-xl lg:hidden">
          <Link to="/" aria-label="NearCircle home" className="flex items-center gap-2 px-1">
            <LogoMark size={30} />
            <span className="text-[18px] font-extrabold tracking-tight">
              Near<span className="text-brand">Circle</span>
            </span>
          </Link>
          {signedIn ? (
            <BellLink />
          ) : (
            <Link to="/" className="rounded-full bg-brand px-4 py-2 text-sm font-semibold text-on-brand">
              Join free
            </Link>
          )}
        </header>

        <main id="main" key={loc.pathname} className="w-full flex-1 px-3 pb-28 pt-4 sm:px-5 lg:pb-10 lg:pt-6">
          <Outlet />
        </main>

        {/* Mobile bottom nav */}
        <nav aria-label="Primary" className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/90 backdrop-blur-xl lg:hidden">
          <ul className="mx-auto flex max-w-lg items-stretch justify-around">
            {NAV.map((n) => (
              <li key={n.to} className="flex-1">
                <NavLink
                  to={n.to}
                  end={'end' in n}
                  className={({ isActive }) => cx('flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold', isActive ? 'text-fg' : 'text-subtle')}
                >
                  {'primary' in n ? (
                    <span className="flex size-11 items-center justify-center rounded-2xl bg-brand text-on-brand shadow-md shadow-brand/30">
                      <n.icon className="size-6" aria-hidden />
                    </span>
                  ) : (
                    <>
                      <n.icon className="size-6" aria-hidden />
                      {n.label}
                    </>
                  )}
                  {'primary' in n && <span className="sr-only">{n.label}</span>}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}

/** Centered content column with optional right sidebar on wide screens. */
export function Page({ children, aside, narrow }: { children: ReactNode; aside?: ReactNode; narrow?: boolean }) {
  return (
    <div className="flex gap-8">
      <div className={cx('mx-auto w-full min-w-0', narrow ? 'max-w-xl' : 'max-w-2xl')}>{children}</div>
      {aside && <aside className="sticky top-6 hidden w-80 shrink-0 self-start xl:block">{aside}</aside>}
    </div>
  );
}

export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4 px-1">
      <div>
        <h1 className="text-[26px] font-extrabold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
