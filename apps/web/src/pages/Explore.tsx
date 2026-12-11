import { ACTIVITY_CATEGORIES, type ActivityView, type CircleView, type Me, type PersonSuggestion, type UserSummary, interestById } from '@nearcircle/shared';
import { useQuery } from '@tanstack/react-query';
import { Search, UserRoundSearch, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ActivityCard, ActivityCardSkeleton } from '../components/ActivityCard';
import { CircleCard, CircleCardSkeleton, PersonCard } from '../components/Circles';
import { InfiniteList, RadiusPicker, type Radius } from '../components/Feed';
import { Page, PageTitle } from '../layout/AppShell';
import { ApiError, get, put, qs } from '../lib/api';
import { useDebounced, useLocalState } from '../lib/hooks';
import { useSession, useSetMe } from '../lib/session';
import { useToast } from '../ui/overlays';
import { Avatar, Button, Card, Chip, EmptyState, ErrorState, Segmented, Skeleton } from '../ui/primitives';

type Tab = 'activities' | 'circles' | 'people';

function SearchResults({ tab, q }: { tab: Tab; q: string }) {
  const nav = useNavigate();
  const res = useQuery({
    queryKey: ['search', tab, q],
    queryFn: ({ signal }) => get<{ items: unknown[]; redirect?: string }>(`/search${qs({ type: tab, q })}`, signal),
  });
  useEffect(() => {
    if (res.data?.redirect) nav(res.data.redirect);
  }, [res.data, nav]);
  if (res.isLoading) return <div className="space-y-3">{tab === 'activities' ? <ActivityCardSkeleton /> : <Skeleton className="h-20 w-full rounded-3xl" />}</div>;
  if (res.isError) return <ErrorState error={res.error} retry={() => res.refetch()} />;
  const items = res.data?.items ?? [];
  if (items.length === 0) return <EmptyState icon={<Search className="size-7" />} title={`No ${tab} match “${q}”`} body="Try a different word, or search a #hashtag." />;
  if (tab === 'activities') return <div className="space-y-3">{(items as ActivityView[]).map((a) => <ActivityCard key={a.id} activity={a} />)}</div>;
  if (tab === 'circles') return <div className="grid gap-3 sm:grid-cols-2">{(items as CircleView[]).map((c) => <CircleCard key={c.id} circle={c} />)}</div>;
  return (
    <div className="space-y-2">
      {(items as Array<UserSummary & { bio: string }>).map((u) => (
        <Link key={u.id} to={`/u/${u.username}`} className="flex items-center gap-3 rounded-2xl p-3 hover:bg-sunken">
          <Avatar user={u} size={44} />
          <span className="min-w-0">
            <span className="block font-bold">{u.displayName}</span>
            <span className="block truncate text-[13px] text-muted">
              @{u.username}
              {u.bio ? ` · ${u.bio}` : ''}
            </span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function People({ me, radius }: { me: Me; radius: Radius }) {
  const setMe = useSetMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ['people', radius, me.settings.discoverable],
    enabled: me.settings.discoverable,
    queryFn: ({ signal }) => get<{ items: PersonSuggestion[] }>(`/discover/people${qs(radius === 'global' ? {} : { radius, unit: me.settings.distanceUnit })}`, signal),
    retry: false,
  });
  if (!me.settings.discoverable) {
    return (
      <Card>
        <EmptyState
          icon={<UserRoundSearch className="size-7" />}
          title="Meet people near you"
          body="People discovery is opt-in on both sides. Turn it on to see others nearby who share your interests — they’ll only see your area and a rough distance."
          action={
            <Button
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await put<{ me: Me }>('/me/settings', { ...me.settings, discoverable: true });
                  setMe(r.me);
                } catch (e) {
                  toast(e instanceof Error ? e.message : 'Could not update', 'error');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Let nearby people find me
            </Button>
          }
        />
      </Card>
    );
  }
  if (q.isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-3xl" />)}</div>;
  if (q.isError) return q.error instanceof ApiError && q.error.status === 429 ? <EmptyState icon="⏳" title="Taking a breather" body={q.error.message} /> : <ErrorState error={q.error} retry={() => q.refetch()} />;
  const items = q.data?.items ?? [];
  if (items.length === 0) return <EmptyState icon="🌱" title="No one nearby has opted in yet" body="Invite a friend, or join an activity to meet people in person." />;
  return (
    <div className="space-y-3">
      <p className="px-1 text-[13px] text-subtle">Showing people who opted in, ranked by shared interests. Up to 25 mi away.</p>
      {items.map((p) => (
        <PersonCard key={p.id} person={p} />
      ))}
    </div>
  );
}

export default function Explore() {
  const { me } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = (['activities', 'circles', 'people'].includes(params.get('tab') ?? '') ? params.get('tab') : 'activities') as Tab;
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text.trim(), 300);
  const unit = me?.settings.distanceUnit ?? 'mi';
  const [radius, setRadius] = useLocalState<Radius>('nc.radius', unit === 'mi' ? 10 : 15);
  const [category, setCategory] = useState<string | null>(null);
  const [interest, setInterest] = useState<string | null>(null);
  if (!me) return null;
  const setTab = (t: Tab) => setParams((p) => { p.set('tab', t); return p; }, { replace: true });
  const rp = radius === 'global' ? { radius: 'global' } : { radius, unit };
  const searching = q.length >= 2;

  return (
    <Page>
      <PageTitle title="Explore" subtitle="Activities, circles and people around you" />
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-subtle" aria-hidden />
        <input
          type="search"
          aria-label="Search NearCircle"
          placeholder="Search activities, circles, people or #tags"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-12 w-full rounded-full border border-line bg-surface pl-12 pr-11 text-[15px] outline-none focus:border-brand focus:ring-4 focus:ring-brand/15"
        />
        {text && (
          <button type="button" aria-label="Clear search" onClick={() => setText('')} className="absolute right-3 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-subtle hover:bg-sunken">
            <X className="size-4" />
          </button>
        )}
      </div>
      <Segmented<Tab>
        label="Explore"
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'activities', label: 'Activities' },
          { value: 'circles', label: 'Circles' },
          { value: 'people', label: 'People' },
        ]}
      />

      {searching ? (
        <SearchResults tab={tab} q={q} />
      ) : (
        <>
          {tab !== 'people' && (
            <div className="mb-3">
              <RadiusPicker value={radius} onChange={setRadius} unit={unit} />
            </div>
          )}
          {tab === 'activities' && (
            <>
              <div className="scrollbar-none -mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 py-0.5" role="group" aria-label="Category">
                <Chip selected={category === null} onClick={() => setCategory(null)}>
                  All
                </Chip>
                {ACTIVITY_CATEGORIES.map((c) => (
                  <Chip key={c.id} selected={category === c.id} onClick={() => setCategory(category === c.id ? null : c.id)}>
                    <span aria-hidden>{c.emoji}</span> {c.label}
                  </Chip>
                ))}
              </div>
              <InfiniteList<ActivityView>
                queryKey={['activities', 'nearby', rp, category]}
                path="/activities/nearby"
                params={{ ...rp, category }}
                render={(a) => <ActivityCard key={a.id} activity={a} />}
                skeleton={
                  <>
                    <ActivityCardSkeleton />
                    <ActivityCardSkeleton />
                  </>
                }
                empty={<EmptyState icon="🗓️" title="No upcoming activities here" body="Try a wider distance or another category — or host the first one." />}
              />
            </>
          )}
          {tab === 'circles' && (
            <>
              <div className="scrollbar-none -mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 py-0.5" role="group" aria-label="Interest">
                <Chip selected={interest === null} onClick={() => setInterest(null)}>
                  All
                </Chip>
                {me.interests.map((i) => (
                  <Chip key={i} selected={interest === i} onClick={() => setInterest(interest === i ? null : i)}>
                    <span aria-hidden>{interestById.get(i)?.emoji}</span> {interestById.get(i)?.label}
                  </Chip>
                ))}
              </div>
              <InfiniteList<CircleView>
                queryKey={['circles', 'nearby', rp, interest]}
                path="/circles/nearby"
                params={{ ...rp, interest }}
                render={(c) => <CircleCard key={c.id} circle={c} />}
                skeleton={
                  <>
                    <CircleCardSkeleton />
                    <CircleCardSkeleton />
                  </>
                }
                empty={<EmptyState icon="🫶" title="No circles here yet" body="Start one for your neighborhood or hobby." />}
              />
            </>
          )}
          {tab === 'people' && <People me={me} radius={radius} />}
        </>
      )}
    </Page>
  );
}
