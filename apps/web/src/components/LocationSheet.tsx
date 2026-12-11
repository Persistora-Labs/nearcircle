import type { Me } from '@nearcircle/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { put } from '../lib/api';
import type { AreaChoice } from '../lib/location';
import { useSetMe } from '../lib/session';
import { Sheet, useToast } from '../ui/overlays';
import { Button } from '../ui/primitives';
import { AreaPicker } from './Pickers';

export function LocationSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [area, setArea] = useState<AreaChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const setMe = useSetMe();
  const qc = useQueryClient();
  const toast = useToast();
  const save = async () => {
    if (!area) return;
    setBusy(true);
    try {
      const r = await put<{ me: Me }>('/me/location', area);
      setMe(r.me);
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
      toast(`Showing what’s near ${area.areaLabel.replace(/^Near /, '')}`);
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update your area', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Your area">
      <AreaPicker value={area} onChange={setArea} />
      <Button block size="lg" className="mt-5" disabled={!area} loading={busy} onClick={save}>
        Save area
      </Button>
    </Sheet>
  );
}
