import { REACTIONS, type PostView, type ReactionType } from '@nearcircle/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Bookmark, Flag, MessageCircle, MoreHorizontal, Share2, ShieldBan, SmilePlus, Trash2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { del, post, put } from '../lib/api';
import { timeAgo } from '../lib/format';
import { shareLink } from '../lib/hooks';
import { useSession } from '../lib/session';
import { Menu, MenuItem, useToast } from '../ui/overlays';
import { Avatar, Card, IconButton, Skeleton, UserLink, cx } from '../ui/primitives';
import { ReportSheet } from './ReportSheet';

/** Renders text with #hashtags as links. Text is never interpreted as HTML. */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/(#[\p{L}\p{N}_]{2,40})/u);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('#') && i % 2 === 1 ? (
          <Link key={i} to={`/tags/${p.slice(1).toLowerCase()}`} className="font-semibold text-brand hover:underline">
            {p}
          </Link>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

export function PostCard({ post: p, onRemoved }: { post: PostView; onRemoved?: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [mine, setMine] = useState<ReactionType | null>(p.myReaction);
  const [counts, setCounts] = useState(p.reactionCounts);
  const [saved, setSaved] = useState(p.saved);
  const [picker, setPicker] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [gone, setGone] = useState(false);
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const isMine = me?.id === p.author.id;

  const react = async (type: ReactionType | null) => {
    if (!me) return toast('Sign in to react', 'error');
    const prev = { mine, counts };
    const next = { ...counts };
    if (mine) next[mine] = Math.max(0, (next[mine] ?? 1) - 1);
    if (type) next[type] = (next[type] ?? 0) + 1;
    setMine(type);
    setCounts(next);
    setPicker(false);
    try {
      if (type) await put(`/posts/${p.id}/reaction`, { type });
      else await del(`/posts/${p.id}/reaction`);
    } catch (e) {
      setMine(prev.mine);
      setCounts(prev.counts);
      toast(e instanceof Error ? e.message : 'Could not react', 'error');
    }
  };

  const toggleSave = async () => {
    if (!me) return toast('Sign in to save posts', 'error');
    setSaved(!saved);
    try {
      if (saved) await del(`/posts/${p.id}/save`);
      else await put(`/posts/${p.id}/save`);
      toast(saved ? 'Removed from saved' : 'Saved');
      void qc.invalidateQueries({ queryKey: ['saved'] });
    } catch {
      setSaved(saved);
    }
  };

  const remove = async () => {
    if (!confirm('Delete this post? This cannot be undone.')) return;
    await del(`/posts/${p.id}`);
    setGone(true);
    toast('Post deleted');
    onRemoved?.();
  };

  const block = async () => {
    if (!confirm(`Block ${p.author.displayName}? You won’t see each other’s posts or activities.`)) return;
    await post(`/users/${p.author.id}/block`);
    setGone(true);
    toast(`${p.author.displayName} is blocked`);
    void qc.invalidateQueries({ queryKey: ['feed'] });
  };

  if (gone || p.status === 'removed') return null;
  const top = REACTIONS.filter((r) => (counts[r.id] ?? 0) > 0).slice(0, 3);
  const mineEmoji = REACTIONS.find((r) => r.id === mine)?.emoji;

  return (
    <Card className="animate-rise">
      <article aria-label={`Post by ${p.author.displayName}`}>
        <header className="flex items-center gap-3 px-4 pt-4">
          <Link to={p.author.id === 'deleted' ? '#' : `/u/${p.author.username}`} tabIndex={-1}>
            <Avatar user={p.author} size={42} />
          </Link>
          <div className="min-w-0 flex-1 leading-tight">
            <UserLink user={p.author} className="font-bold" />
            <p className="truncate text-[13px] text-muted">
              <Link to={`/p/${p.id}`} className="hover:underline">
                <time dateTime={p.createdAt}>{timeAgo(p.createdAt)}</time>
              </Link>
              {p.circle && (
                <>
                  {' · in '}
                  <Link to={`/c/${p.circle.slug}`} className="font-semibold text-fg hover:underline">
                    {p.circle.name}
                  </Link>
                </>
              )}
              {!p.circle && p.areaLabel && ` · ${p.areaLabel}`}
              {p.distance && ` · ${p.distance}`}
            </p>
          </div>
          <Menu
            label="Post options"
            trigger={(t) => (
              <IconButton label="Post options" {...t}>
                <MoreHorizontal className="size-5" />
              </IconButton>
            )}
          >
            {(close) => (
              <>
                {isMine ? (
                  <MenuItem danger onClick={() => (close(), void remove())}>
                    <Trash2 className="size-4" /> Delete post
                  </MenuItem>
                ) : (
                  <>
                    <MenuItem onClick={() => (close(), setReporting(true))}>
                      <Flag className="size-4" /> Report post
                    </MenuItem>
                    {me && p.author.id !== 'deleted' && (
                      <MenuItem danger onClick={() => (close(), void block())}>
                        <ShieldBan className="size-4" /> Block {p.author.displayName}
                      </MenuItem>
                    )}
                  </>
                )}
              </>
            )}
          </Menu>
        </header>
        {p.body && (
          <p className="whitespace-pre-wrap break-words px-4 pt-3 text-[15px] leading-relaxed">
            <RichText text={p.body} />
          </p>
        )}
        {p.imageUrls.length > 0 && (
          <div className={cx('mt-3 grid gap-0.5 overflow-hidden', p.imageUrls.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
            {p.imageUrls.map((u) => (
              <img key={u} src={u} alt="" loading="lazy" className="aspect-[4/3] w-full bg-sunken object-cover" />
            ))}
          </div>
        )}
        {total > 0 && (
          <div className="flex items-center gap-1.5 px-4 pt-3 text-[13px] text-muted">
            <span className="flex -space-x-1" aria-hidden>
              {top.map((r) => (
                <span key={r.id} className="flex size-5 items-center justify-center rounded-full bg-raised text-[12px] ring-2 ring-surface">
                  {r.emoji}
                </span>
              ))}
            </span>
            <span>{total}</span>
          </div>
        )}
        <footer className="relative mt-1 flex items-center gap-1 px-2 pb-2">
          <button
            onClick={() => react(mine ? null : 'like')}
            onContextMenu={(e) => (e.preventDefault(), setPicker(true))}
            aria-pressed={Boolean(mine)}
            className={cx('flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition hover:bg-sunken', mine ? 'text-coral-500' : 'text-muted')}
          >
            <span className={cx('text-[17px]', mine && 'animate-pop')} aria-hidden>
              {mineEmoji ?? '👍'}
            </span>
            {mine ? REACTIONS.find((r) => r.id === mine)?.label : 'Like'}
          </button>
          <IconButton label="More reactions" onClick={() => setPicker((v) => !v)} aria-expanded={picker}>
            <SmilePlus className="size-[18px]" />
          </IconButton>
          {picker && (
            <div role="menu" aria-label="Reactions" className="absolute bottom-12 left-2 z-20 flex animate-rise gap-1 rounded-full border border-line bg-raised p-1.5 shadow-[var(--shadow-pop)]">
              {REACTIONS.map((r) => (
                <button key={r.id} role="menuitem" aria-label={r.label} onClick={() => react(r.id)} className="flex size-10 items-center justify-center rounded-full text-[22px] transition hover:-translate-y-1 hover:scale-125">
                  {r.emoji}
                </button>
              ))}
            </div>
          )}
          <Link to={`/p/${p.id}`} className="flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted hover:bg-sunken">
            <MessageCircle className="size-[18px]" aria-hidden />
            {p.commentCount > 0 ? p.commentCount : 'Comment'}
          </Link>
          <div className="ml-auto flex">
            <IconButton label={saved ? 'Unsave' : 'Save'} onClick={toggleSave} aria-pressed={saved}>
              <Bookmark className={cx('size-[18px]', saved && 'fill-current text-brand')} />
            </IconButton>
            <IconButton
              label="Share"
              onClick={async () => {
                const how = await shareLink(p.shareUrl, 'A post on NearCircle', me?.username);
                if (how === 'copied') toast('Link copied');
              }}
            >
              <Share2 className="size-[18px]" />
            </IconButton>
          </div>
        </footer>
      </article>
      <ReportSheet open={reporting} onClose={() => setReporting(false)} target={{ targetType: 'post', targetId: p.id }} />
    </Card>
  );
}

export function PostCardSkeleton() {
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <Skeleton className="size-[42px] rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-48" />
        </div>
      </div>
      <Skeleton className="mt-4 h-3.5 w-full" />
      <Skeleton className="mt-2 h-3.5 w-5/6" />
      <Skeleton className="mt-2 h-3.5 w-2/3" />
    </Card>
  );
}
