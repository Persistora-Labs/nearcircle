import { REPORT_REASONS, type ReportTargetType } from '@nearcircle/shared';
import { useState } from 'react';
import { post } from '../lib/api';
import { Sheet, useToast } from '../ui/overlays';
import { Button, Field, TextArea, cx } from '../ui/primitives';

export function ReportSheet({ open, onClose, target }: { open: boolean; onClose: () => void; target: { targetType: ReportTargetType; targetId: string } }) {
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async () => {
    if (!reason) return;
    setBusy(true);
    try {
      await post('/reports', { ...target, reason, details: details || undefined });
      toast('Thanks. Our team will review this.');
      onClose();
      setReason(null);
      setDetails('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not send report', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Report">
      <p className="mb-3 text-muted">Reports are confidential. If someone is in immediate danger, contact local emergency services.</p>
      <fieldset className="space-y-2">
        <legend className="sr-only">Reason</legend>
        {REPORT_REASONS.map((r) => (
          <label key={r.id} className={cx('flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 transition', reason === r.id ? 'border-brand bg-brand-soft' : 'border-line hover:bg-sunken')}>
            <input type="radio" name="reason" value={r.id} checked={reason === r.id} onChange={() => setReason(r.id)} className="accent-[var(--color-brand)]" />
            <span className="font-medium">{r.label}</span>
          </label>
        ))}
      </fieldset>
      <div className="mt-4">
        <Field label="Anything else we should know? (optional)">
          {(p) => <TextArea {...p} value={details} maxLength={1000} onChange={(e) => setDetails(e.target.value)} className="min-h-20" />}
        </Field>
      </div>
      <Button block size="lg" className="mt-5" disabled={!reason} loading={busy} onClick={submit}>
        Send report
      </Button>
    </Sheet>
  );
}
