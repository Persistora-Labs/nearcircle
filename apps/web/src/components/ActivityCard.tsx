import { ACTIVITY_CATEGORIES, type ActivityView } from '@nearcircle/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Check, MapPin, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { del, post } from '../lib/api';
import { dayBadge, whenLabel } from '../lib/format';
import { useSession } from '../lib/session';
import { useToast } from '../ui/overlays';
import { Avatar, Button, Card, Skeleton, cx } from '../ui/primitives';

const categoryOf = (id: string) => ACTIVITY_CATEGORIES.find((c) => c.id === id) ?? ACTIVITY_CATEGORIES[ACTIVITY_CATEGORIES.length - 1]!;

/** Optimistic join/leave with rollback. */
export function useJoin(a: ActivityView) {
  const [joined, setJoined] = useState(a.joined);
  const [count, setCount] = useState(a.participantCount);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const qc = useQueryClient();
  const { signedIn } = useSession();
  const nav = useNavigate();
  const toggle = async () => {
    if (!signedIn) {
      nav(`/?next=/a/${a.id}`);
      return;
    }
    const next = !joined;
    setJoined(next);
    setCount((c) => c + (next ? 1 : -1));
    setBusy(true);
    try {
      if (next) await post(`/activities/${a.id}/join`);
      else await del(`/activities/${a.id}/join`);
      toast(next ? 'You’re in! The organizer has been notified.' : 'You left this activity');
      void qc.invalidateQueries({ queryKey: ['my-activities'] });
    } catch (e) {
      setJoined(!next);
      setCount((c) => c + (next ? -1 : 1));
      toast(e instanceof Error ? e.message : 'Could not update', 'error');
    } finally {
      setBusy(false);
    }
  };
  return { joined, count, busy, toggle };
}

export function ActivityCard({ activity: a, compact }: { activity: ActivityView; compact?: boolean }) {
  const { joined, count, busy, toggle } = useJoin(a);
  const cat = categoryOf(a.category);
  const badge = dayBadge(a.startsAt);
  const full = count >= a.maxParticipants;
  const pct = Math.min(100, Math.round((count / a.maxParticipants) * 100));
  return (
    <Card className={cx('group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5', compact ? 'w-[17.5rem] shrink-0 snap-start' : '')}>
      <div className="flex gap-3.5 p-4">
        <div className="flex w-14 shrink-0 flex-col items-center rounded-2xl bg-accent-soft py-2 text-center">
          <span className="text-[10px] font-bold tracking-wider text-marigold-700 dark:text-marigold-300">{badge.weekday}</span>
          <span className="text-[22px] font-extrabold leading-tight">{badge.day}</span>
          <span className="text-[11px] font-semibold text-muted">{badge.month}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-brand">
            <span aria-hidden>{cat.emoji}</span>
            {cat.label}
            {a.status === 'cancelled' && <span className="ml-1 rounded-full bg-danger/10 px-2 py-0.5 text-danger">Cancelled</span>}
          </div>
          <h3 className="line-clamp-2 text-[16px] font-bold leading-snug">
            <Link to={`/a/${a.id}`} className="after:absolute after:inset-0 focus:outline-none">
              {a.title}
            </Link>
          </h3>
          <p className="mt-1 text-[13px] font-medium text-fg/80">{whenLabel(a.startsAt)}</p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-[13px] text-muted">
            <MapPin className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{a.venueName}</span>
            {a.distance && <span className="shrink-0 text-subtle">· {a.distance}</span>}
          </p>
        </div>
      </div>
      <div className="mt-auto flex items-center gap-3 border-t border-line px-4 py-3">
        <Avatar user={a.organizer} size={26} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 text-[12px] text-muted">
            <Users className="size-3.5" aria-hidden />
            <span>
              <strong className="text-fg">{count}</strong>/{a.maxParticipants} going
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
            <div className={cx('h-full rounded-full transition-all', full ? 'bg-accent' : 'bg-brand')} style={{ width: `${pct}%` }} />
          </div>
        </div>
        {a.isOrganizer ? (
          <span className="relative z-10 rounded-full bg-brand-soft px-3 py-1.5 text-[12px] font-bold text-brand">Hosting</span>
        ) : a.status === 'scheduled' ? (
          <Button
            size="sm"
            variant={joined ? 'secondary' : 'primary'}
            className="relative z-10"
            loading={busy}
            disabled={!joined && full}
            onClick={toggle}
            icon={joined ? <Check className="size-4" /> : undefined}
            aria-label={joined ? `Leave ${a.title}` : `Join ${a.title}`}
          >
            {joined ? 'Going' : full ? 'Full' : 'Join'}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

export function ActivityCardSkeleton({ compact }: { compact?: boolean }) {
  return (
    <Card className={cx('p-4', compact && 'w-[17.5rem] shrink-0')}>
      <div className="flex gap-3.5">
        <Skeleton className="h-[72px] w-14 rounded-2xl" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      </div>
      <Skeleton className="mt-4 h-6 w-full" />
    </Card>
  );
}
