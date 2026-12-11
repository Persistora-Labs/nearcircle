import { type ActivityView, type NotificationView, type PublicProfile, interestById } from '@nearcircle/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Bell, CalendarDays, Flag, MapPin, MoreHorizontal, Settings, Share2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ActivityCard, ActivityCardSkeleton } from '../components/ActivityCard';
import { PostFeed } from '../components/Feed';
import { ReportSheet } from '../components/ReportSheet';
import { Page, PageTitle } from '../layout/AppShell';
import { ApiError, del, get, post } from '../lib/api';
import { compact, timeAgo } from '../lib/format';
import { shareLink } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Menu, MenuItem, useToast } from '../ui/overlays';
import { Avatar, Button, ButtonLink, Card, EmptyState, ErrorState, IconButton, Segmented, Skeleton, cx } from '../ui/primitives';

function ProfileHeader({ profile, actions }: { profile: Pick<PublicProfile, 'id' | 'displayName' | 'username' | 'avatarUrl' | 'bio' | 'interests' | 'areaLabel' | 'joinedAt' | 'followerCount' | 'followingCount'>; actions: ReactNode }) {
  return (
    <Card className="mb-5 overflow-hidden">
      <div className="h-24 bg-gradient-to-br from-lagoon-300 via-lagoon-500 to-lagoon-700 sm:h-28" />
      <div className="px-5 pb-5">
        <div className="-mt-10 flex items-end justify-between gap-3">
          <Avatar user={profile} size={84} className="ring-4 ring-surface" />
          <div className="flex items-center gap-1">{actions}</div>
        </div>
        <h1 className="mt-3 text-2xl font-extrabold tracking-tight">{profile.displayName}</h1>
        <p className="text-muted">@{profile.username}</p>
        {profile.bio && <p className="mt-3 whitespace-pre-wrap text-[15px]">{profile.bio}</p>}
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
          {profile.areaLabel && (
            <span className="flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden /> {profile.areaLabel}
            </span>
          )}
          <span className="flex items-center gap-1">
            <CalendarDays className="size-3.5" aria-hidden /> Joined {new Date(`${profile.joinedAt.slice(0, 7)}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          </span>
        </p>
        <p className="mt-2 flex gap-4 text-[14px]">
          <span>
            <strong>{compact(profile.followerCount)}</strong> <span className="text-muted">followers</span>
          </span>
          <span>
            <strong>{compact(profile.followingCount)}</strong> <span className="text-muted">following</span>
          </span>
        </p>
        {profile.interests.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {profile.interests.map((i) => (
              <span key={i} className="rounded-full bg-sunken px-2.5 py-1 text-[12px] font-semibold">
                {interestById.get(i)?.emoji} {interestById.get(i)?.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function ActivityList({ path, queryKey, empty }: { path: string; queryKey: unknown[]; empty: ReactNode }) {
  const q = useQuery({ queryKey, queryFn: ({ signal }) => get<{ items: ActivityView[] }>(path, signal) });
  if (q.isLoading) return <ActivityCardSkeleton />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  if (!q.data?.items.length) return <>{empty}</>;
  return (
    <div className="space-y-3">
      {q.data.items.map((a) => (
        <ActivityCard key={a.id} activity={a} />
      ))}
    </div>
  );
}

export function ProfilePage() {
  const { username = '' } = useParams();
  const { me } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'posts' | 'activities'>('posts');
  const [reporting, setReporting] = useState(false);
  const key = ['profile', username.toLowerCase()];
  const q = useQuery({ queryKey: key, queryFn: ({ signal }) => get<{ profile: PublicProfile; canFollow: boolean }>(`/users/${encodeURIComponent(username)}`, signal) });
  const [following, setFollowing] = useState<boolean | null>(null);

  useEffect(() => {
    if (q.data?.profile.isSelf) nav('/me', { replace: true });
  }, [q.data, nav]);

  if (q.isLoading)
    return (
      <Page>
        <Skeleton className="h-72 w-full rounded-3xl" />
      </Page>
    );
  if (q.isError)
    return (
      <Page>
        {q.error instanceof ApiError && q.error.status === 404 ? <EmptyState icon="🔎" title="Profile not found" body="The account may have been deleted or the username changed." /> : <ErrorState error={q.error} retry={() => q.refetch()} />}
      </Page>
    );
  const { profile, canFollow } = q.data!;
  const isFollowing = following ?? profile.isFollowing;

  const toggleFollow = async () => {
    setFollowing(!isFollowing);
    try {
      if (isFollowing) await del(`/users/${profile.id}/follow`);
      else await post(`/users/${profile.id}/follow`);
    } catch (e) {
      setFollowing(isFollowing);
      toast(e instanceof Error ? e.message : 'Could not update', 'error');
    }
  };
  const toggleBlock = async () => {
    if (profile.isBlocked) {
      await del(`/users/${profile.id}/block`);
      toast(`${profile.displayName} is unblocked`);
    } else {
      if (!confirm(`Block ${profile.displayName}? You won’t see each other’s posts, activities or profiles, and any follows are removed.`)) return;
      await post(`/users/${profile.id}/block`);
      toast(`${profile.displayName} is blocked`);
    }
    await qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['feed'] });
  };

  return (
    <Page>
      <ProfileHeader
        profile={profile}
        actions={
          <>
            {canFollow && (
              <Button variant={isFollowing ? 'secondary' : 'primary'} onClick={toggleFollow}>
                {isFollowing ? 'Following' : 'Follow'}
              </Button>
            )}
            {!me && <ButtonLink to={`/?next=/u/${profile.username}`}>Follow</ButtonLink>}
            <IconButton label="Share profile" onClick={async () => toast((await shareLink(`/u/${profile.username}`, profile.displayName, me?.username)) === 'copied' ? 'Link copied' : 'Shared')}>
              <Share2 className="size-5" />
            </IconButton>
            {me && (
              <Menu label="More" trigger={(p) => <IconButton label="More options" {...p}><MoreHorizontal className="size-5" /></IconButton>}>
                {(close) => (
                  <>
                    <MenuItem
                      onClick={() => {
                        close();
                        void toggleBlock();
                      }}
                    >
                      <Ban className="size-4" /> {profile.isBlocked ? 'Unblock' : 'Block'} {profile.displayName}
                    </MenuItem>
                    <MenuItem
                      danger
                      onClick={() => {
                        close();
                        setReporting(true);
                      }}
                    >
                      <Flag className="size-4" /> Report profile
                    </MenuItem>
                  </>
                )}
              </Menu>
            )}
          </>
        }
      />
      {profile.isBlocked ? (
        <EmptyState icon={<Ban className="size-7" />} title="You blocked this account" body="Unblock from the menu to see their posts again." />
      ) : profile.visibility === 'limited' ? (
        <EmptyState icon="🔒" title="This profile is private" body={me ? 'Only the basics are visible.' : 'Sign in to see more.'} />
      ) : (
        <>
          <Segmented
            label="Profile sections"
            className="mb-4"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'posts', label: 'Posts' },
              { value: 'activities', label: 'Hosting' },
            ]}
          />
          {tab === 'posts' ? (
            <PostFeed queryKey={['user-posts', profile.id]} path={`/users/${profile.username}/posts`} empty={<EmptyState icon="💬" title="No posts yet" />} />
          ) : (
            <ActivityList queryKey={['user-activities', profile.id]} path={`/users/${profile.username}/activities`} empty={<EmptyState icon="🗓️" title="Not hosting anything right now" />} />
          )}
        </>
      )}
      <ReportSheet open={reporting} onClose={() => setReporting(false)} target={{ targetType: 'user', targetId: profile.id }} />
    </Page>
  );
}

export function MePage() {
  const { me } = useSession();
  const toast = useToast();
  const [tab, setTab] = useState<'activities' | 'posts' | 'saved' | 'past'>('activities');
  if (!me) return null;
  return (
    <Page>
      <ProfileHeader
        profile={{ ...me, joinedAt: me.createdAt }}
        actions={
          <>
            <ButtonLink to="/settings" variant="secondary" icon={<Settings className="size-4" />}>
              Edit profile
            </ButtonLink>
            <IconButton label="Share profile" onClick={async () => toast((await shareLink(`/u/${me.username}`, me.displayName, me.username)) === 'copied' ? 'Profile link copied' : 'Shared')}>
              <Share2 className="size-5" />
            </IconButton>
          </>
        }
      />
      <Segmented
        label="Your content"
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'activities', label: 'Upcoming' },
          { value: 'posts', label: 'Posts' },
          { value: 'saved', label: 'Saved' },
          { value: 'past', label: 'Past' },
        ]}
      />
      {tab === 'activities' && (
        <ActivityList
          queryKey={['my-activities', 'upcoming']}
          path="/me/activities?when=upcoming"
          empty={<EmptyState icon="🗓️" title="Nothing on your calendar" body="Join an activity nearby or host your own." action={<ButtonLink to="/explore">Find activities</ButtonLink>} />}
        />
      )}
      {tab === 'past' && <ActivityList queryKey={['my-activities', 'past']} path="/me/activities?when=past" empty={<EmptyState icon="📸" title="No past activities yet" />} />}
      {tab === 'posts' && <PostFeed queryKey={['user-posts', me.id]} path={`/users/${me.username}/posts`} empty={<EmptyState icon="💬" title="You haven’t posted yet" action={<ButtonLink to="/create?type=post">Write a post</ButtonLink>} />} />}
      {tab === 'saved' && <PostFeed queryKey={['saved']} path="/me/saved" empty={<EmptyState icon="🔖" title="No saved posts" body="Tap the bookmark on a post to keep it here." />} />}
    </Page>
  );
}

export function NotificationsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications'], queryFn: ({ signal }) => get<{ items: NotificationView[]; unread: number }>('/notifications', signal) });
  const unread = q.data?.unread ?? 0;
  useEffect(() => {
    if (unread > 0) {
      const t = setTimeout(() => {
        void post('/notifications/read').then(() => qc.setQueryData(['notifications'], (d: { items: NotificationView[]; unread: number } | undefined) => (d ? { ...d, unread: 0 } : d)));
      }, 1500);
      return () => clearTimeout(t);
    }
  }, [unread, qc]);
  return (
    <Page narrow>
      <PageTitle title="Notifications" />
      {q.isLoading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-2xl" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState icon={<Bell className="size-7" />} title="You’re all caught up" body="Follows, joins, comments and reactions will show up here." />
      ) : (
        <Card className="divide-y divide-line overflow-hidden">
          {q.data.items.map((n) => (
            <Link key={n.id} to={n.link} className={cx('flex items-start gap-3 px-4 py-3.5 hover:bg-sunken', !n.read && 'bg-brand-soft/60')}>
              {n.actor ? <Avatar user={n.actor} size={40} /> : <span className="flex size-10 items-center justify-center rounded-full bg-sunken text-lg">🛡️</span>}
              <div className="min-w-0 flex-1 text-[14px]">
                <p>
                  {n.actor && <strong>{n.actor.displayName} </strong>}
                  {n.text}
                </p>
                <p className="text-[12px] text-subtle">{timeAgo(n.createdAt)}</p>
              </div>
              {!n.read && <span className="mt-2 size-2.5 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
            </Link>
          ))}
        </Card>
      )}
    </Page>
  );
}
