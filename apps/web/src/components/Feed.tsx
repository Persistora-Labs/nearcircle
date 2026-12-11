import type { CommentView, Page, PostView } from '@nearcircle/shared';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Send } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { RADIUS_CHOICES_KM, RADIUS_CHOICES_MI } from '@nearcircle/shared';
import { get, post, qs } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useInView } from '../lib/hooks';
import { useSession } from '../lib/session';
import { useToast } from '../ui/overlays';
import { Avatar, Button, Chip, ErrorState, TextArea, UserLink } from '../ui/primitives';
import { PostCard, PostCardSkeleton } from './PostCard';

export type Radius = number | 'global';

export function RadiusPicker({ value, onChange, unit }: { value: Radius; onChange: (r: Radius) => void; unit: 'mi' | 'km' }) {
  const choices = unit === 'mi' ? RADIUS_CHOICES_MI : RADIUS_CHOICES_KM;
  return (
    <div role="radiogroup" aria-label="Distance" className="scrollbar-none -mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5">
      {choices.map((r) => (
        <Chip key={r} selected={value === r} onClick={() => onChange(r)}>
          {r} {unit}
        </Chip>
      ))}
      <Chip selected={value === 'global'} onClick={() => onChange('global')}>
        🌍 Global
      </Chip>
    </div>
  );
}

/** Generic cursor-paginated list with skeletons, errors, empty state and infinite scroll. */
export function InfiniteList<T>({
  queryKey,
  path,
  params,
  render,
  skeleton,
  empty,
  enabled = true,
}: {
  queryKey: unknown[];
  path: string;
  params?: Record<string, string | number | null | undefined>;
  render: (item: T) => ReactNode;
  skeleton: ReactNode;
  empty: ReactNode;
  enabled?: boolean;
}) {
  const q = useInfiniteQuery({
    queryKey,
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => get<Page<T>>(`${path}${qs({ ...params, cursor: pageParam })}`, signal),
    getNextPageParam: (last) => last.cursor,
  });
  const sentinel = useInView<HTMLDivElement>(() => {
    if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
  }, Boolean(q.hasNextPage));
  if (q.isLoading) return <div className="space-y-3">{skeleton}</div>;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (items.length === 0) return <>{empty}</>;
  return (
    <div className="space-y-3">
      {items.map((it) => render(it))}
      <div ref={sentinel} aria-hidden className="h-1" />
      {q.isFetchingNextPage && skeleton}
      {!q.hasNextPage && items.length > 4 && <p className="py-6 text-center text-[13px] text-subtle">You’re all caught up ✨</p>}
    </div>
  );
}

export function PostFeed({ queryKey, path, params, empty, enabled }: { queryKey: unknown[]; path: string; params?: Record<string, string | number | null | undefined>; empty: ReactNode; enabled?: boolean }) {
  return (
    <InfiniteList<PostView>
      queryKey={queryKey}
      path={path}
      {...(params ? { params } : {})}
      {...(enabled !== undefined ? { enabled } : {})}
      render={(p) => <PostCard key={p.id} post={p} />}
      skeleton={
        <>
          <PostCardSkeleton />
          <PostCardSkeleton />
        </>
      }
      empty={empty}
    />
  );
}

export function Comments({ kind, id, open = true }: { kind: 'posts' | 'activities'; id: string; open?: boolean }) {
  const { me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const key = ['comments', kind, id];
  const submit = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await post(`/${kind}/${id}/comments`, { body: text }, true);
      setText('');
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not comment', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Discussion" className="space-y-4">
      {me && open && (
        <div className="flex items-start gap-3">
          <Avatar user={me} size={36} />
          <div className="flex-1">
            <TextArea
              aria-label="Write a comment"
              placeholder="Add to the discussion…"
              value={text}
              maxLength={1000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
              }}
              className="min-h-16"
            />
            <div className="mt-2 flex justify-end">
              <Button size="sm" loading={busy} disabled={!text.trim()} onClick={submit} icon={<Send className="size-4" />}>
                Post
              </Button>
            </div>
          </div>
        </div>
      )}
      <InfiniteList<CommentView>
        queryKey={key}
        path={`/${kind}/${id}/comments`}
        render={(c) => (
          <div key={c.id} className="flex gap-3">
            <Avatar user={c.author} size={34} />
            <div className="min-w-0 flex-1 rounded-2xl bg-sunken px-3.5 py-2.5">
              <p className="text-[13px]">
                <UserLink user={c.author} className="font-bold" /> <span className="text-subtle">· {timeAgo(c.createdAt)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-[14px]">{c.removed ? <em className="text-subtle">Comment removed</em> : c.body}</p>
            </div>
          </div>
        )}
        skeleton={<div className="skeleton h-14 w-full" />}
        empty={<p className="py-4 text-center text-[13px] text-subtle">No comments yet. Start the conversation.</p>}
      />
    </section>
  );
}
