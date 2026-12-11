import type { ActivityView, CircleView, Page as PageOf } from '@nearcircle/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, ChevronRight, MapPin, PenSquare, Sparkles, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ActivityCard, ActivityCardSkeleton } from '../components/ActivityCard';
import { CircleCard, CircleCardSkeleton } from '../components/Circles';
import { PostFeed, RadiusPicker, type Radius } from '../components/Feed';
import { LocationSheet } from '../components/LocationSheet';
import { Page } from '../layout/AppShell';
import { get, qs } from '../lib/api';
import { greeting } from '../lib/format';
import { useLocalState } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Button, ButtonLink, Card, EmptyState, ErrorState, Segmented, SectionHeader } from '../ui/primitives';

type FeedTab = 'nearby' | 'following' | 'interest' | 'trending' | 'global';

function radiusParams(radius: Radius, unit: 'mi' | 'km') {
  return radius === 'global' ? { radius: 'global' } : { radius, unit };
}

function NearbyActivities({ radius, unit }: { radius: Radius; unit: 'mi' | 'km' }) {
  const q = useQuery({
    queryKey: ['activities', 'nearby', radius, unit, 'rail'],
    queryFn: ({ signal }) => get<PageOf<ActivityView>>(`/activities/nearby${qs({ ...radiusParams(radius, unit), limit: 10 })}`, signal),
  });
  if (q.isLoading)
    return (
      <div className="scrollbar-none -mx-3 flex gap-3 overflow-x-auto px-3 pb-2 sm:-mx-5 sm:px-5">
        <ActivityCardSkeleton compact />
        <ActivityCardSkeleton compact />
        <ActivityCardSkeleton compact />
      </div>
    );
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const items = q.data?.items ?? [];
  if (items.length === 0)
    return (
      <Card className="flex items-center gap-4 p-5">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-2xl" aria-hidden>
          🗓️
        </span>
        <div className="flex-1">
          <p className="font-bold">Nothing scheduled nearby yet</p>
          <p className="text-[14px] text-muted">Be the first — a coffee walk or a pickup game is all it takes.</p>
        </div>
        <ButtonLink to="/create?type=activity" size="sm" variant="accent">
          Host one
        </ButtonLink>
      </Card>
    );
  return (
    <div className="scrollbar-none -mx-3 flex snap-x gap-3 overflow-x-auto px-3 pb-2 sm:-mx-5 sm:px-5" role="list" aria-label="Activities near you">
      {items.map((a) => (
        <div role="listitem" key={a.id} className="flex">
          <ActivityCard activity={a} compact />
        </div>
      ))}
      <Link to="/explore" className="flex w-40 shrink-0 snap-start flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-dashed border-line text-[14px] font-semibold text-muted hover:border-brand hover:text-brand">
        <ChevronRight className="size-6" aria-hidden /> See all
      </Link>
    </div>
  );
}

function CirclesAside({ unit }: { unit: 'mi' | 'km' }) {
  const q = useQuery({
    queryKey: ['circles', 'nearby', 'aside', unit],
    queryFn: ({ signal }) => get<PageOf<CircleView>>(`/circles/nearby${qs({ radius: unit === 'mi' ? 25 : 40, unit, limit: 4 })}`, signal),
  });
  return (
    <div className="space-y-6">
      <Card className="p-5">
        <h2 className="font-extrabold">Start something</h2>
        <p className="mt-1 text-[14px] text-muted">The best communities start with one invite.</p>
        <div className="mt-4 grid gap-2">
          <ButtonLink to="/create?type=activity" block variant="accent" icon={<CalendarPlus className="size-4" />}>
            Host an activity
          </ButtonLink>
          <ButtonLink to="/create?type=circle" block variant="secondary" icon={<UsersRound className="size-4" />}>
            Start a circle
          </ButtonLink>
        </div>
      </Card>
      <section>
        <SectionHeader title="Circles near you" action={<Link to="/circles" className="text-[13px] font-semibold text-brand hover:underline">See all</Link>} />
        <div className="space-y-3">
          {q.isLoading ? (
            <CircleCardSkeleton />
          ) : (q.data?.items.length ?? 0) === 0 ? (
            <p className="px-1 text-[14px] text-muted">No circles nearby yet.</p>
          ) : (
            q.data!.items.map((c) => <CircleCard key={c.id} circle={c} />)
          )}
        </div>
      </section>
      <p className="px-1 text-[12px] text-subtle">
        <Link to="/guidelines" className="hover:underline">Guidelines</Link> · <Link to="/privacy" className="hover:underline">Privacy</Link> ·{' '}
        <Link to="/terms" className="hover:underline">Terms</Link>
      </p>
    </div>
  );
}

export default function Home() {
  const { me } = useSession();
  const unit = me?.settings.distanceUnit ?? 'mi';
  const [radius, setRadius] = useLocalState<Radius>('nc.radius', unit === 'mi' ? 10 : 15);
  const [tab, setTab] = useLocalState<FeedTab>('nc.feedTab', 'nearby');
  const [locOpen, setLocOpen] = useState(false);
  if (!me) return null;
  const firstName = me.displayName.split(' ')[0];
  const needsArea = !me.hasLocation && radius !== 'global';
  const feedParams =
    tab === 'nearby' ? radiusParams(radius, unit) : tab === 'trending' ? (me.hasLocation ? radiusParams(radius, unit) : { radius: 'global' }) : {};

  return (
    <Page aside={<CirclesAside unit={unit} />}>
      <header className="mb-5 px-1">
        <p className="text-[14px] font-semibold text-muted">{greeting()},</p>
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">{firstName} 👋</h1>
        <button type="button" onClick={() => setLocOpen(true)} className="mt-1 inline-flex items-center gap-1 text-[14px] font-semibold text-brand hover:underline">
          <MapPin className="size-4" aria-hidden /> {me.areaLabel ?? 'Set your area'}
        </button>
      </header>

      <div className="mb-5">
        <RadiusPicker value={radius} onChange={setRadius} unit={unit} />
      </div>

      {needsArea ? (
        <Card className="mb-6">
          <EmptyState
            icon={<MapPin className="size-7" />}
            title="Set your area to see what’s nearby"
            body="Pick a city or use an approximate location. Your exact position never leaves your device."
            action={<Button onClick={() => setLocOpen(true)}>Set my area</Button>}
          />
        </Card>
      ) : (
        <section className="mb-8">
          <SectionHeader title="Happening near you" subtitle="Activities you can join this week" />
          <NearbyActivities radius={radius} unit={unit} />
        </section>
      )}

      <section aria-label="Posts">
        <div className="sticky top-14 z-20 -mx-3 mb-4 border-b border-line bg-bg/90 px-3 py-2 backdrop-blur-xl sm:-mx-5 sm:px-5 lg:top-0">
          <Segmented<FeedTab>
            label="Feed"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'nearby', label: 'Nearby' },
              { value: 'following', label: 'Following' },
              { value: 'interest', label: 'For you' },
              { value: 'trending', label: 'Trending' },
              { value: 'global', label: 'Global' },
            ]}
          />
        </div>
        <Link to="/create?type=post" className="mb-4 flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3.5 text-muted shadow-[var(--shadow-card)] hover:border-brand">
          <PenSquare className="size-5 text-brand" aria-hidden />
          <span className="flex-1">Share something with people nearby…</span>
        </Link>
        {tab === 'nearby' && needsArea ? null : (
          <PostFeed
            queryKey={['feed', tab, feedParams]}
            path="/feed"
            params={{ type: tab, ...feedParams }}
            empty={
              <EmptyState
                icon={tab === 'following' ? '👋' : <Sparkles className="size-7" />}
                title={
                  tab === 'following'
                    ? 'Follow people to fill this feed'
                    : tab === 'interest'
                      ? 'No posts in your interests yet'
                      : 'It’s quiet around here'
                }
                body={
                  tab === 'following'
                    ? 'Find neighbors in Explore, or follow organizers of activities you join.'
                    : 'Try a wider distance, or be the first to post.'
                }
                action={
                  tab === 'following' ? (
                    <ButtonLink to="/explore" variant="secondary">
                      Explore
                    </ButtonLink>
                  ) : radius !== 'global' && tab !== 'interest' ? (
                    <Button variant="secondary" onClick={() => setRadius('global')}>
                      Show global
                    </Button>
                  ) : undefined
                }
              />
            }
          />
        )}
      </section>
      <LocationSheet open={locOpen} onClose={() => setLocOpen(false)} />
    </Page>
  );
}
