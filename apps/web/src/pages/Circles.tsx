import { type ActivityView, type CircleView, LIMITS, type UserSummary, interestById } from '@nearcircle/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Flag, Globe2, Lock, MapPin, MoreHorizontal, PenSquare, Plus, Settings2, Share2, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ActivityCard, ActivityCardSkeleton } from '../components/ActivityCard';
import { CircleCard, CircleCardSkeleton, circleGradient, useMembership } from '../components/Circles';
import { PostFeed } from '../components/Feed';
import { ReportSheet } from '../components/ReportSheet';
import { Page, PageTitle } from '../layout/AppShell';
import { ApiError, del, get, patch, post, put } from '../lib/api';
import { compact } from '../lib/format';
import { shareLink } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Menu, MenuItem, Sheet, useToast } from '../ui/overlays';
import { Avatar, Button, ButtonLink, Card, EmptyState, ErrorState, IconButton, Input, Segmented, Skeleton, TextArea, UserLink } from '../ui/primitives';

export function CirclesPage() {
  const mine = useQuery({ queryKey: ['my-circles'], queryFn: ({ signal }) => get<{ items: CircleView[] }>('/me/circles', signal) });
  return (
    <Page>
      <PageTitle
        title="Circles"
        subtitle="Your communities"
        action={
          <ButtonLink to="/create?type=circle" size="sm" icon={<Plus className="size-4" />}>
            New circle
          </ButtonLink>
        }
      />
      {mine.isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <CircleCardSkeleton />
          <CircleCardSkeleton />
        </div>
      ) : mine.isError ? (
        <ErrorState error={mine.error} retry={() => mine.refetch()} />
      ) : (mine.data?.items.length ?? 0) === 0 ? (
        <Card>
          <EmptyState
            icon="🫶"
            title="You haven’t joined any circles yet"
            body="Circles are groups for a neighborhood, a hobby or a community. Find one nearby or start your own."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <ButtonLink to="/explore?tab=circles">Find circles</ButtonLink>
                <ButtonLink to="/create?type=circle" variant="secondary">
                  Start one
                </ButtonLink>
              </div>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {mine.data!.items.map((c) => (
            <CircleCard key={c.id} circle={c} />
          ))}
        </div>
      )}
      <div className="mt-8 text-center">
        <Link to="/explore?tab=circles" className="font-semibold text-brand hover:underline">
          Discover circles near you →
        </Link>
      </div>
    </Page>
  );
}

type Member = UserSummary & { role: 'owner' | 'moderator' | 'member'; status: 'active' | 'pending' };
type Tab = 'posts' | 'activities' | 'members' | 'about';

function Members({ circle, canModerate, isOwner }: { circle: CircleView; canModerate: boolean; isOwner: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useSession();
  const key = ['circle-members', circle.id];
  const q = useQuery({ queryKey: key, queryFn: ({ signal }) => get<{ items: Member[] }>(`/circles/${circle.id}/members`, signal) });
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      toast(done);
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update', 'error');
    }
  };
  if (q.isLoading) return <Skeleton className="h-40 w-full rounded-3xl" />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const items = q.data?.items ?? [];
  const pending = items.filter((m) => m.status === 'pending');
  const active = items.filter((m) => m.status === 'active');
  const row = (m: Member) => (
    <li key={m.id} className="flex items-center gap-3 py-2.5">
      <Avatar user={m} size={40} />
      <div className="min-w-0 flex-1">
        <UserLink user={m} className="font-semibold" />
        <p className="text-[12px] capitalize text-muted">
          @{m.username} · {m.status === 'pending' ? 'wants to join' : m.role}
        </p>
      </div>
      {canModerate && m.status === 'pending' && (
        <Button size="sm" onClick={() => act(() => post(`/circles/${circle.id}/members/${m.id}/approve`), `${m.displayName} approved`)}>
          Approve
        </Button>
      )}
      {canModerate && m.role !== 'owner' && m.id !== me?.id && (
        <Menu label={`Manage ${m.displayName}`} trigger={(p) => <IconButton label={`Manage ${m.displayName}`} {...p}><MoreHorizontal className="size-5" /></IconButton>}>
          {(close) => (
            <>
              {isOwner && m.status === 'active' && (
                <MenuItem
                  onClick={() => {
                    close();
                    void act(() => put(`/circles/${circle.id}/members/${m.id}/role`, { role: m.role === 'moderator' ? 'member' : 'moderator' }), 'Role updated');
                  }}
                >
                  {m.role === 'moderator' ? 'Remove moderator' : 'Make moderator'}
                </MenuItem>
              )}
              <MenuItem
                danger
                onClick={() => {
                  close();
                  if (confirm(`Remove ${m.displayName} from ${circle.name}?`)) void act(() => del(`/circles/${circle.id}/members/${m.id}`), 'Member removed');
                }}
              >
                {m.status === 'pending' ? 'Decline request' : 'Remove from circle'}
              </MenuItem>
            </>
          )}
        </Menu>
      )}
    </li>
  );
  return (
    <div className="space-y-6">
      {canModerate && pending.length > 0 && (
        <Card className="p-4">
          <h3 className="font-bold">Requests ({pending.length})</h3>
          <ul className="divide-y divide-line">{pending.map(row)}</ul>
        </Card>
      )}
      <Card className="p-4">
        <h3 className="font-bold">Members ({active.length})</h3>
        <ul className="divide-y divide-line">{active.map(row)}</ul>
      </Card>
    </div>
  );
}

function EditCircle({ circle, open, onClose, onSaved }: { circle: CircleView; open: boolean; onClose: () => void; onSaved: (c: CircleView) => void }) {
  const [description, setDescription] = useState(circle.description);
  const [rules, setRules] = useState(circle.rules.length ? circle.rules : ['']);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async () => {
    setBusy(true);
    try {
      const r = await patch<{ circle: CircleView }>(`/circles/${circle.id}`, { description, rules: rules.map((x) => x.trim()).filter(Boolean) });
      onSaved(r.circle);
      toast('Circle updated');
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Edit circle">
      <div className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-[13px] font-semibold">Description</span>
          <TextArea maxLength={LIMITS.descriptionMax} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="space-y-2">
          <span className="text-[13px] font-semibold">Rules</span>
          {rules.map((r, i) => (
            <Input key={i} aria-label={`Rule ${i + 1}`} maxLength={200} value={r} onChange={(e) => setRules(rules.map((x, j) => (j === i ? e.target.value : x)))} />
          ))}
          {rules.length < LIMITS.circleRulesMax && (
            <Button size="sm" variant="ghost" onClick={() => setRules([...rules, ''])} icon={<Plus className="size-4" />}>
              Add a rule
            </Button>
          )}
        </div>
        <Button block loading={busy} onClick={save}>
          Save changes
        </Button>
      </div>
    </Sheet>
  );
}

function CircleHeader({ circle, owner }: { circle: CircleView; owner: UserSummary }) {
  const { membership, busy, toggle } = useMembership(circle);
  const { me } = useSession();
  const toast = useToast();
  const [reporting, setReporting] = useState(false);
  const emoji = interestById.get(circle.interests[0] ?? '')?.emoji ?? '✨';
  return (
    <Card className="mb-5 overflow-hidden">
      <div className={`relative h-32 bg-gradient-to-br sm:h-40 ${circleGradient(circle.id)}`}>
        <span className="absolute -bottom-8 left-5 flex size-16 items-center justify-center rounded-3xl bg-surface text-4xl shadow-[var(--shadow-card)]" aria-hidden>
          {emoji}
        </span>
      </div>
      <div className="px-5 pb-5 pt-11">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-extrabold tracking-tight">{circle.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
              <span className="flex items-center gap-1">
                {circle.visibility === 'private' ? <Lock className="size-3.5" aria-hidden /> : <Globe2 className="size-3.5" aria-hidden />}
                {circle.visibility === 'private' ? 'Private circle' : 'Public circle'}
              </span>
              <span className="flex items-center gap-1">
                <Users className="size-3.5" aria-hidden /> {compact(circle.memberCount)} {circle.memberCount === 1 ? 'member' : 'members'}
              </span>
              {(circle.distance || circle.areaLabel) && (
                <span className="flex items-center gap-1">
                  <MapPin className="size-3.5" aria-hidden /> {circle.areaLabel}
                  {circle.distance ? ` · ${circle.distance}` : ''}
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {membership === 'owner' || membership === 'moderator' ? (
              <span className="rounded-full bg-brand-soft px-3 py-1.5 text-[13px] font-bold capitalize text-brand">{membership}</span>
            ) : me ? (
              <Button variant={membership === 'none' ? 'primary' : 'secondary'} loading={busy} onClick={toggle}>
                {membership === 'none' ? (circle.visibility === 'private' ? 'Request to join' : 'Join circle') : membership === 'pending' ? 'Requested' : 'Joined'}
              </Button>
            ) : (
              <ButtonLink to={`/?next=/c/${circle.slug}`}>Join circle</ButtonLink>
            )}
            <IconButton label="Share circle" onClick={async () => toast((await shareLink(circle.shareUrl, circle.name, me?.username)) === 'copied' ? 'Link copied' : 'Shared')}>
              <Share2 className="size-5" />
            </IconButton>
            {me && (
              <Menu label="More" trigger={(p) => <IconButton label="More options" {...p}><MoreHorizontal className="size-5" /></IconButton>}>
                {(close) => (
                  <MenuItem
                    danger
                    onClick={() => {
                      close();
                      setReporting(true);
                    }}
                  >
                    <Flag className="size-4" /> Report circle
                  </MenuItem>
                )}
              </Menu>
            )}
          </div>
        </div>
        <p className="mt-3 whitespace-pre-wrap text-[15px]">{circle.description}</p>
        <p className="mt-3 flex items-center gap-2 text-[13px] text-muted">
          <Avatar user={owner} size={22} /> Started by <UserLink user={owner} className="font-semibold text-fg" />
        </p>
      </div>
      <ReportSheet open={reporting} onClose={() => setReporting(false)} target={{ targetType: 'circle', targetId: circle.id }} />
    </Card>
  );
}

export function CircleDetail() {
  const { slug = '' } = useParams();
  const { me } = useSession();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('posts');
  const [editing, setEditing] = useState(false);
  const key = ['circle', slug];
  const q = useQuery({ queryKey: key, queryFn: ({ signal }) => get<{ circle: CircleView; owner: UserSummary }>(`/circles/${encodeURIComponent(slug)}`, signal) });
  if (q.isLoading)
    return (
      <Page>
        <Skeleton className="mb-5 h-72 w-full rounded-3xl" />
      </Page>
    );
  if (q.isError)
    return (
      <Page>
        {q.error instanceof ApiError && q.error.status === 404 ? <EmptyState icon="🔎" title="Circle not found" body="It may have been removed." /> : <ErrorState error={q.error} retry={() => q.refetch()} />}
      </Page>
    );
  const { circle, owner } = q.data!;
  const isMember = ['member', 'moderator', 'owner'].includes(circle.membership);
  const canModerate = circle.membership === 'moderator' || circle.membership === 'owner';
  const locked = circle.visibility === 'private' && !isMember;

  return (
    <Page>
      <CircleHeader key={circle.id + circle.membership} circle={circle} owner={owner} />
      <div className="mb-4 flex items-center justify-between gap-3">
        <Segmented<Tab>
          label="Circle sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'posts', label: 'Posts' },
            { value: 'activities', label: 'Activities' },
            ...(me && !locked ? [{ value: 'members' as const, label: 'Members' }] : []),
            { value: 'about', label: 'About' },
          ]}
        />
        {canModerate && (
          <IconButton label="Edit circle" onClick={() => setEditing(true)}>
            <Settings2 className="size-5" />
          </IconButton>
        )}
      </div>

      {locked && tab !== 'about' ? (
        <Card>
          <EmptyState icon={<Lock className="size-7" />} title="This circle is private" body="Request to join. A moderator will review your request." />
        </Card>
      ) : tab === 'posts' ? (
        <>
          {isMember && (
            <Link to={`/create?type=post&circle=${circle.id}`} className="mb-4 flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3.5 text-muted shadow-[var(--shadow-card)] hover:border-brand">
              <PenSquare className="size-5 text-brand" aria-hidden /> Post to {circle.name}…
            </Link>
          )}
          <PostFeed queryKey={['circle-posts', circle.id]} path={`/circles/${circle.id}/posts`} empty={<EmptyState icon="💬" title="No posts yet" body={isMember ? 'Start the conversation.' : 'Join to start the conversation.'} />} />
        </>
      ) : tab === 'activities' ? (
        <CircleActivities circle={circle} isMember={isMember} />
      ) : tab === 'members' ? (
        <Members circle={circle} canModerate={canModerate} isOwner={circle.membership === 'owner'} />
      ) : (
        <Card className="space-y-4 p-5">
          <div>
            <h2 className="font-bold">Interests</h2>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {circle.interests.map((i) => (
                <span key={i} className="rounded-full bg-brand-soft px-3 py-1 text-[13px] font-semibold text-brand">
                  {interestById.get(i)?.emoji} {interestById.get(i)?.label}
                </span>
              ))}
            </div>
          </div>
          <div>
            <h2 className="font-bold">Rules</h2>
            {circle.rules.length ? (
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px]">
                {circle.rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ol>
            ) : (
              <p className="mt-1 text-muted">No circle-specific rules. The NearCircle community guidelines apply.</p>
            )}
          </div>
          <p className="text-[13px] text-subtle">Created {new Date(circle.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
        </Card>
      )}
      {canModerate && (
        <EditCircle
          circle={circle}
          open={editing}
          onClose={() => setEditing(false)}
          onSaved={(c) => qc.setQueryData(key, { circle: c, owner })}
        />
      )}
    </Page>
  );
}

function CircleActivities({ circle, isMember }: { circle: CircleView; isMember: boolean }) {
  const q = useQuery({ queryKey: ['circle-activities', circle.id], queryFn: ({ signal }) => get<{ items: ActivityView[] }>(`/circles/${circle.id}/activities`, signal) });
  return (
    <div className="space-y-3">
      {isMember && (
        <ButtonLink to={`/create?type=activity&circle=${circle.id}`} variant="accent" icon={<Plus className="size-4" />}>
          Host a circle activity
        </ButtonLink>
      )}
      {q.isLoading ? (
        <ActivityCardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (q.data?.items.length ?? 0) === 0 ? (
        <EmptyState icon="🗓️" title="No upcoming activities" />
      ) : (
        q.data!.items.map((a) => <ActivityCard key={a.id} activity={a} />)
      )}
    </div>
  );
}
