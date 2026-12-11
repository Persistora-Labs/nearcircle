import { type CircleView, type PersonSuggestion, interestById } from '@nearcircle/shared';
import { Lock, MapPin, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { del, post } from '../lib/api';
import { compact } from '../lib/format';
import { useSession } from '../lib/session';
import { useToast } from '../ui/overlays';
import { Avatar, Button, Card, Skeleton, cx } from '../ui/primitives';

const GRADIENTS = [
  'from-lagoon-400 to-lagoon-700',
  'from-marigold-300 to-coral-500',
  'from-lagoon-300 to-marigold-400',
  'from-coral-400 to-lagoon-600',
  'from-ink-400 to-lagoon-700',
];

export function circleGradient(id: string) {
  return GRADIENTS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % GRADIENTS.length];
}

export function useMembership(c: CircleView) {
  const [membership, setMembership] = useState(c.membership);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { signedIn } = useSession();
  const toggle = async () => {
    if (!signedIn) return toast('Sign in to join circles', 'error');
    setBusy(true);
    try {
      if (membership === 'none') {
        const r = await post<{ membership: CircleView['membership'] }>(`/circles/${c.id}/join`);
        setMembership(r.membership);
        toast(r.membership === 'pending' ? 'Request sent to the moderators' : `Welcome to ${c.name}!`);
      } else {
        await del(`/circles/${c.id}/join`);
        setMembership('none');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update membership', 'error');
    } finally {
      setBusy(false);
    }
  };
  return { membership, busy, toggle };
}

export function CircleCard({ circle: c, compact: isCompact }: { circle: CircleView; compact?: boolean }) {
  const { membership, busy, toggle } = useMembership(c);
  const emoji = interestById.get(c.interests[0] ?? '')?.emoji ?? '✨';
  return (
    <Card className={cx('relative flex flex-col overflow-hidden', isCompact && 'w-60 shrink-0 snap-start')}>
      <div className={cx('relative h-20 bg-gradient-to-br', circleGradient(c.id))}>
        <span className="absolute -bottom-6 left-4 flex size-12 items-center justify-center rounded-2xl bg-surface text-2xl shadow-[var(--shadow-card)]" aria-hidden>
          {emoji}
        </span>
      </div>
      <div className="flex flex-1 flex-col px-4 pb-4 pt-8">
        <h3 className="flex items-center gap-1.5 font-bold leading-snug">
          <Link to={`/c/${c.slug}`} className="line-clamp-1 after:absolute after:inset-0">
            {c.name}
          </Link>
          {c.visibility === 'private' && <Lock className="size-3.5 shrink-0 text-muted" aria-label="Private" />}
        </h3>
        <p className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
          <span className="flex items-center gap-1">
            <Users className="size-3.5" aria-hidden /> {compact(c.memberCount)} {c.memberCount === 1 ? 'member' : 'members'}
          </span>
          {(c.areaLabel || c.distance) && (
            <span className="flex items-center gap-1 truncate">
              <MapPin className="size-3.5" aria-hidden /> {c.distance ?? c.areaLabel}
            </span>
          )}
        </p>
        {!isCompact && <p className="mt-2 line-clamp-2 text-[13px] text-muted">{c.description}</p>}
        <div className="mt-auto pt-3">
          {membership === 'owner' || membership === 'moderator' ? (
            <span className="relative z-10 inline-block rounded-full bg-brand-soft px-3 py-1.5 text-[12px] font-bold capitalize text-brand">{membership}</span>
          ) : (
            <Button size="sm" variant={membership === 'none' ? 'primary' : 'secondary'} loading={busy} onClick={toggle} className="relative z-10">
              {membership === 'none' ? (c.visibility === 'private' ? 'Request to join' : 'Join') : membership === 'pending' ? 'Requested' : 'Joined'}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

export function CircleCardSkeleton({ compact: isCompact }: { compact?: boolean }) {
  return (
    <Card className={cx('overflow-hidden', isCompact && 'w-60 shrink-0')}>
      <Skeleton className="h-20 rounded-none" />
      <div className="space-y-2 p-4 pt-6">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="mt-3 h-8 w-20 rounded-full" />
      </div>
    </Card>
  );
}

export function PersonCard({ person }: { person: PersonSuggestion }) {
  const [following, setFollowing] = useState(false);
  const toast = useToast();
  return (
    <Card className="flex items-center gap-3 p-3.5">
      <Link to={`/u/${person.username}`}>
        <Avatar user={person} size={48} />
      </Link>
      <div className="min-w-0 flex-1">
        <Link to={`/u/${person.username}`} className="font-bold hover:underline">
          {person.displayName}
        </Link>
        <p className="text-[12px] text-muted">
          @{person.username} · {person.distance}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {person.sharedInterests.slice(0, 3).map((i) => (
            <span key={i} className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
              {interestById.get(i)?.emoji} {interestById.get(i)?.label}
            </span>
          ))}
        </div>
      </div>
      <Button
        size="sm"
        variant={following ? 'secondary' : 'primary'}
        onClick={async () => {
          try {
            if (following) await del(`/users/${person.id}/follow`);
            else await post(`/users/${person.id}/follow`);
            setFollowing(!following);
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Could not follow', 'error');
          }
        }}
      >
        {following ? 'Following' : 'Follow'}
      </Button>
    </Card>
  );
}
