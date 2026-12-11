import { REPORT_REASONS, type UserSummary } from '@nearcircle/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { Page, PageTitle } from '../layout/AppShell';
import { get, post } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useSession } from '../lib/session';
import { useToast } from '../ui/overlays';
import { Button, Card, EmptyState, ErrorState, Field, Input, Select, Skeleton, UserLink } from '../ui/primitives';

interface ReportRow {
  id: string;
  reason: string;
  details?: string;
  targetType: 'user' | 'post' | 'comment' | 'activity' | 'circle';
  targetId: string;
  targetStatus: string | null;
  preview: string | null;
  reporter: UserSummary;
  targetOwner: UserSummary | null;
  createdAt: string;
}

const targetLink = (r: ReportRow) =>
  r.targetType === 'post' ? `/p/${r.targetId}` : r.targetType === 'activity' ? `/a/${r.targetId}` : r.targetType === 'user' && r.targetOwner ? `/u/${r.targetOwner.username}` : null;

function Takedown() {
  const toast = useToast();
  const [targetType, setTargetType] = useState('post');
  const [targetId, setTargetId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!confirm(`Remove ${targetType} ${targetId} now? This is logged.`)) return;
    setBusy(true);
    try {
      await post('/admin/takedown', { targetType, targetId: targetId.trim(), reason });
      toast('Removed');
      setTargetId('');
      setReason('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Takedown failed', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="font-extrabold">Emergency takedown</h2>
      <p className="mb-4 text-[13px] text-muted">Removes content (or suspends an account) immediately, without a report. Every action is written to the audit log.</p>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[140px_1fr]">
        <Select aria-label="Target type" value={targetType} onChange={(e) => setTargetType(e.target.value)}>
          {['post', 'comment', 'activity', 'circle', 'user'].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        <Input aria-label="Target id" required placeholder={targetType === 'comment' ? 'post:postId:commentId' : 'Id'} value={targetId} onChange={(e) => setTargetId(e.target.value)} />
        <div className="sm:col-span-2">
          <Field label="Reason (logged)">{(p) => <Input {...p} required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </div>
        <Button type="submit" variant="danger" loading={busy} className="sm:col-span-2">
          Take down
        </Button>
      </form>
    </Card>
  );
}

export default function Admin() {
  const { me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin-reports'], enabled: me?.role === 'admin', queryFn: ({ signal }) => get<{ items: ReportRow[] }>('/admin/reports', signal) });
  if (me?.role !== 'admin') return <EmptyState icon={<ShieldAlert className="size-7" />} title="Moderators only" />;

  const resolve = async (r: ReportRow, action: 'dismiss' | 'remove_content' | 'suspend_user' | 'restore_content') => {
    if (action === 'suspend_user' && !confirm(`Suspend ${r.targetOwner?.displayName ?? 'this account'}?`)) return;
    try {
      await post(`/admin/reports/${r.id}/resolve`, { action });
      toast('Resolved');
      await qc.invalidateQueries({ queryKey: ['admin-reports'] });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not resolve', 'error');
    }
  };

  return (
    <Page>
      <PageTitle title="Moderation" subtitle="Open reports, oldest first" />
      <div className="space-y-3">
        {q.isLoading ? (
          <Skeleton className="h-40 w-full rounded-3xl" />
        ) : q.isError ? (
          <ErrorState error={q.error} retry={() => q.refetch()} />
        ) : !q.data?.items.length ? (
          <Card>
            <EmptyState icon="✅" title="No open reports" />
          </Card>
        ) : (
          q.data.items.map((r) => {
            const link = targetLink(r);
            return (
              <Card key={r.id} className="p-4">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="rounded-full bg-danger/10 px-2.5 py-0.5 font-bold text-danger">{REPORT_REASONS.find((x) => x.id === r.reason)?.label ?? r.reason}</span>
                  <span className="rounded-full bg-sunken px-2.5 py-0.5 font-semibold capitalize">{r.targetType}</span>
                  {r.targetStatus && <span className="text-muted">status: {r.targetStatus}</span>}
                  <span className="ml-auto text-subtle">{timeAgo(r.createdAt)}</span>
                </div>
                <blockquote className="mt-3 whitespace-pre-wrap rounded-2xl bg-sunken p-3 text-[14px]">{r.preview || <em className="text-subtle">No preview available</em>}</blockquote>
                {r.details && <p className="mt-2 text-[13px]"><strong>Reporter note:</strong> {r.details}</p>}
                <p className="mt-2 text-[13px] text-muted">
                  Reported by <UserLink user={r.reporter} className="font-semibold" />
                  {r.targetOwner && (
                    <>
                      {' '}· Owner <UserLink user={r.targetOwner} className="font-semibold" />
                    </>
                  )}
                  {link && (
                    <>
                      {' '}·{' '}
                      <Link to={link} className="font-semibold text-brand hover:underline">
                        Open
                      </Link>
                    </>
                  )}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => resolve(r, 'dismiss')}>
                    Dismiss
                  </Button>
                  {r.targetStatus === 'hidden' && (
                    <Button size="sm" variant="secondary" onClick={() => resolve(r, 'restore_content')}>
                      Restore
                    </Button>
                  )}
                  {r.targetType !== 'user' && (
                    <Button size="sm" variant="danger" onClick={() => resolve(r, 'remove_content')}>
                      Remove content
                    </Button>
                  )}
                  {r.targetOwner && (
                    <Button size="sm" variant="danger" onClick={() => resolve(r, 'suspend_user')}>
                      Suspend owner
                    </Button>
                  )}
                </div>
              </Card>
            );
          })
        )}
        <Takedown />
      </div>
    </Page>
  );
}
