import { type ActivityView, type CircleView, INTERESTS, type Page as PageOf, interestById, placeById } from '@nearcircle/shared';
import { useQuery } from '@tanstack/react-query';
import { MapPin } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import guidelines from '../../../../docs/legal/community-guidelines.md?raw';
import privacy from '../../../../docs/legal/privacy-policy.md?raw';
import terms from '../../../../docs/legal/terms-of-service.md?raw';
import { ActivityCard, ActivityCardSkeleton } from '../components/ActivityCard';
import { CircleCard, CircleCardSkeleton } from '../components/Circles';
import { PostFeed } from '../components/Feed';
import { Page } from '../layout/AppShell';
import { get, qs } from '../lib/api';
import { completeCognitoSignIn } from '../lib/auth';
import { placeLabel } from '../lib/location';
import { useSession } from '../lib/session';
import { LogoMark } from '../ui/Logo';
import { Markdown } from '../ui/Markdown';
import { ButtonLink, Card, Chip, EmptyState, ErrorState, SectionHeader } from '../ui/primitives';

const DOCS = { guidelines, privacy, terms } as const;

export function DocPage({ doc }: { doc: keyof typeof DOCS }) {
  useEffect(() => {
    document.title = `${doc === 'guidelines' ? 'Community Guidelines' : doc === 'privacy' ? 'Privacy Policy' : 'Terms of Service'} · NearCircle`;
    return () => {
      document.title = 'NearCircle — Find your people. Near you.';
    };
  }, [doc]);
  return (
    <Page narrow>
      <article className="px-1 pb-10">
        <Markdown source={DOCS[doc]} />
      </article>
    </Page>
  );
}

export function CityPage() {
  const { placeId = '' } = useParams();
  const place = placeById.get(placeId);
  const { signedIn } = useSession();
  useEffect(() => {
    if (place) document.title = `Things to do and people to meet in ${place.name} · NearCircle`;
  }, [place]);
  const acts = useQuery({
    queryKey: ['city-activities', placeId],
    enabled: Boolean(place),
    queryFn: ({ signal }) => get<PageOf<ActivityView>>(`/activities/nearby${qs({ place: placeId, radius: 15, unit: 'mi', limit: 12 })}`, signal),
  });
  if (!place) return <EmptyState icon="🗺️" title="We don’t have a page for this city yet" />;
  return (
    <Page>
      <header className="mb-6 overflow-hidden rounded-[var(--radius-card)] bg-gradient-to-br from-lagoon-600 to-lagoon-800 px-6 py-8 text-white">
        <p className="flex items-center gap-1.5 text-[13px] font-bold uppercase tracking-wider text-white/75">
          <MapPin className="size-4" aria-hidden /> {placeLabel(place)}
        </p>
        <h1 className="mt-2 text-3xl font-black leading-tight tracking-tight sm:text-4xl">Find your people in {place.name}</h1>
        <p className="mt-2 max-w-lg text-white/85">Activities, circles and neighbors near {place.name} — free, private by design, 18+.</p>
        {!signedIn && (
          <ButtonLink to={`/?next=${encodeURIComponent(`/city/${place.id}`)}`} variant="accent" size="lg" className="mt-5">
            Join NearCircle
          </ButtonLink>
        )}
      </header>
      <section className="mb-8">
        <SectionHeader title={`Upcoming in and around ${place.name}`} />
        {acts.isLoading ? (
          <div className="space-y-3">
            <ActivityCardSkeleton />
            <ActivityCardSkeleton />
          </div>
        ) : acts.isError ? (
          <ErrorState error={acts.error} retry={() => acts.refetch()} />
        ) : !acts.data?.items.length ? (
          <Card>
            <EmptyState icon="🌱" title={`NearCircle is just getting started in ${place.name}`} body="Host the first activity and invite a few neighbors." />
          </Card>
        ) : (
          <div className="space-y-3">
            {acts.data.items.map((a) => (
              <ActivityCard key={a.id} activity={a} />
            ))}
          </div>
        )}
      </section>
      <section>
        <SectionHeader title={`Posts near ${place.name}`} />
        <PostFeed
          queryKey={['city-feed', placeId]}
          path="/feed"
          params={{ type: 'nearby', place: placeId, radius: 15, unit: 'mi' }}
          empty={<p className="px-1 text-muted">No posts yet.</p>}
        />
      </section>
      <p className="mt-10 text-center text-[13px] text-subtle">
        Explore by interest:{' '}
        {POPULAR_INTERESTS.map((id, i) => (
          <span key={id}>
            {i > 0 && ' · '}
            <Link to={`/i/${id}?city=${place.id}`} className="hover:underline">
              {interestById.get(id)!.label}
            </Link>
          </span>
        ))}
      </p>
      <p className="mt-2 text-center text-[13px] text-subtle">
        Other cities:{' '}
        {['us-nc-cary', 'us-nc-morrisville', 'us-nc-raleigh', 'us-nc-durham', 'us-nc-apex', 'us-nc-rtp']
          .filter((id) => id !== place.id)
          .map((id, i) => (
            <span key={id}>
              {i > 0 && ' · '}
              <Link to={`/city/${id}`} className="hover:underline">
                {placeById.get(id)!.name}
              </Link>
            </span>
          ))}
      </p>
    </Page>
  );
}

const LAUNCH_CITIES = ['us-nc-cary', 'us-nc-morrisville', 'us-nc-raleigh', 'us-nc-durham', 'us-nc-apex', 'us-nc-rtp'];
const POPULAR_INTERESTS = ['badminton', 'pickleball', 'hiking', 'board-games', 'tech', 'parents'];

/**
 * Public landing page for one interest (`/i/:interestId?city=<place>`): upcoming activities and circles
 * on that topic near the viewer's area, a launch city, or worldwide. Shareable and readable signed-out.
 */
export function InterestPage() {
  const { interestId = '' } = useParams();
  const interest = interestById.get(interestId);
  const [params, setParams] = useSearchParams();
  const { me, signedIn } = useSession();
  const hasArea = Boolean(me?.areaLabel);
  const city = params.get('city');
  // Where to look: an explicit city, else the member's own area, else worldwide.
  const scope = city === 'global' ? 'global' : city && placeById.has(city) ? city : hasArea ? 'near' : 'global';
  const where = scope === 'global' ? { radius: 'global' } : scope === 'near' ? { radius: 25, unit: 'mi' } : { place: scope, radius: 15, unit: 'mi' };
  const whereLabel = scope === 'global' ? 'around the world' : scope === 'near' ? 'near you' : `in and around ${placeById.get(scope)!.name}`;

  useEffect(() => {
    if (interest) document.title = `${interest.label} ${whereLabel} · NearCircle`;
  }, [interest, whereLabel]);

  const acts = useQuery({
    queryKey: ['interest-activities', interestId, scope],
    enabled: Boolean(interest),
    queryFn: ({ signal }) => get<PageOf<ActivityView>>(`/activities/nearby${qs({ interest: interestId, limit: 12, ...where })}`, signal),
  });
  const circles = useQuery({
    queryKey: ['interest-circles', interestId, scope],
    enabled: Boolean(interest),
    queryFn: ({ signal }) => get<PageOf<CircleView>>(`/circles/nearby${qs({ interest: interestId, limit: 6, ...where })}`, signal),
  });

  if (!interest) return <EmptyState icon="🧭" title="We don’t have a page for this interest" body={<Link to="/explore" className="text-brand hover:underline">Explore everything</Link>} />;
  const pick = (next: string) => {
    const p = new URLSearchParams(params);
    if (next === 'near') p.delete('city');
    else p.set('city', next);
    setParams(p, { replace: true });
  };

  return (
    <Page>
      <header className="mb-5 overflow-hidden rounded-[var(--radius-card)] bg-gradient-to-br from-lagoon-600 to-lagoon-800 px-6 py-8 text-white">
        <p className="text-4xl" aria-hidden>
          {interest.emoji}
        </p>
        <h1 className="mt-2 text-3xl font-black leading-tight tracking-tight sm:text-4xl">
          {interest.label} {whereLabel}
        </h1>
        <p className="mt-2 max-w-lg text-white/85">Find people who are into {interest.label.toLowerCase()} close by — join an activity this week or a circle that meets regularly. Free, private by design, 18+.</p>
        {!signedIn && (
          <ButtonLink to={`/?next=${encodeURIComponent(`/i/${interest.id}`)}`} variant="accent" size="lg" className="mt-5">
            Join NearCircle
          </ButtonLink>
        )}
      </header>

      <div className="-mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Where to look">
        {hasArea && (
          <Chip selected={scope === 'near'} onClick={() => pick('near')}>
            Near me
          </Chip>
        )}
        {LAUNCH_CITIES.map((id) => (
          <Chip key={id} selected={scope === id} onClick={() => pick(id)}>
            {placeById.get(id)!.name}
          </Chip>
        ))}
        <Chip selected={scope === 'global'} onClick={() => pick('global')}>
          🌍 Everywhere
        </Chip>
      </div>

      <section className="mb-8">
        <SectionHeader title="Upcoming activities" />
        {acts.isLoading ? (
          <div className="space-y-3">
            <ActivityCardSkeleton />
            <ActivityCardSkeleton />
          </div>
        ) : acts.isError ? (
          <ErrorState error={acts.error} retry={() => acts.refetch()} />
        ) : !acts.data?.items.length ? (
          <Card>
            <EmptyState
              icon={interest.emoji}
              title={`No ${interest.label.toLowerCase()} activities ${whereLabel} yet`}
              body="Be the first: hosting takes a minute, and people nearby who share this interest will see it."
              action={signedIn ? <ButtonLink to="/create?type=activity">Host an activity</ButtonLink> : undefined}
            />
          </Card>
        ) : (
          <div className="space-y-3">
            {acts.data.items.map((a) => (
              <ActivityCard key={a.id} activity={a} />
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionHeader title="Circles" />
        {circles.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <CircleCardSkeleton />
            <CircleCardSkeleton />
          </div>
        ) : circles.isError ? (
          <ErrorState error={circles.error} retry={() => circles.refetch()} />
        ) : !circles.data?.items.length ? (
          <p className="px-1 text-muted">No circles for {interest.label.toLowerCase()} here yet.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {circles.data.items.map((c) => (
              <CircleCard key={c.id} circle={c} />
            ))}
          </div>
        )}
      </section>

      <p className="mt-10 text-center text-[13px] text-subtle">
        More interests:{' '}
        {INTERESTS.filter((i) => i.group === interest.group && i.id !== interest.id).map((i, n) => (
          <span key={i.id}>
            {n > 0 && ' · '}
            <Link to={`/i/${i.id}${city ? `?city=${city}` : ''}`} className="hover:underline">
              {i.label}
            </Link>
          </span>
        ))}
      </p>
    </Page>
  );
}

export function AuthCallback() {
  const nav = useNavigate();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    completeCognitoSignIn(location.search)
      .then(() => {
        if (cancelled) return;
        const next = sessionStorage.getItem('nc.next');
        sessionStorage.removeItem('nc.next');
        nav(next && next.startsWith('/') && !next.startsWith('//') ? next : '/', { replace: true });
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : 'Sign-in failed'));
    return () => {
      cancelled = true;
    };
  }, [nav]);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <LogoMark size={56} className={error ? '' : 'animate-pulse'} />
      {error ? (
        <>
          <p className="font-semibold">{error}</p>
          <ButtonLink to="/">Back to NearCircle</ButtonLink>
        </>
      ) : (
        <p className="text-muted">Signing you in…</p>
      )}
    </div>
  );
}
