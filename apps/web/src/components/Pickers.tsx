import { INTERESTS, INTEREST_GROUPS, PLACES, type InterestGroup } from '@nearcircle/shared';
import { LocateFixed, MapPin } from 'lucide-react';
import { useState } from 'react';
import { type AreaChoice, areaFromPlace, locateApproximately, placeLabel } from '../lib/location';
import { Button, Chip, Select } from '../ui/primitives';

export function InterestPicker({ value, onChange, max = 10 }: { value: string[]; onChange: (v: string[]) => void; max?: number }) {
  const groups = Object.entries(INTEREST_GROUPS) as Array<[InterestGroup, string]>;
  const toggle = (id: string) => {
    if (value.includes(id)) onChange(value.filter((x) => x !== id));
    else if (value.length < max) onChange([...value, id]);
  };
  return (
    <div className="space-y-4">
      {groups.map(([g, label]) => (
        <fieldset key={g}>
          <legend className="mb-2 text-[12px] font-bold uppercase tracking-wider text-subtle">{label}</legend>
          <div className="flex flex-wrap gap-2">
            {INTERESTS.filter((i) => i.group === g).map((i) => (
              <Chip key={i.id} selected={value.includes(i.id)} onClick={() => toggle(i.id)}>
                <span aria-hidden>{i.emoji}</span> {i.label}
              </Chip>
            ))}
          </div>
        </fieldset>
      ))}
      <p className="text-[13px] text-subtle" aria-live="polite">
        {value.length} of {max} selected
      </p>
    </div>
  );
}

/**
 * Choose an area without ever sending precise coordinates: either the device snaps its position
 * to a ~1 km cell locally, or the person picks a city.
 */
export function AreaPicker({ value, onChange }: { value: AreaChoice | null; onChange: (a: AreaChoice) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locate = async () => {
    setBusy(true);
    setError(null);
    try {
      onChange(await locateApproximately());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not get your location');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      {value && (
        <div className="flex items-center gap-2 rounded-2xl bg-brand-soft px-4 py-3 font-semibold text-brand">
          <MapPin className="size-5" aria-hidden /> {value.areaLabel}
        </div>
      )}
      <Button type="button" variant="secondary" block loading={busy} onClick={locate} icon={<LocateFixed className="size-4" />}>
        Use my approximate location
      </Button>
      <div className="flex items-center gap-3 text-[12px] font-semibold uppercase tracking-wider text-subtle">
        <span className="h-px flex-1 bg-line" /> or pick a city <span className="h-px flex-1 bg-line" />
      </div>
      <Select
        aria-label="City"
        value=""
        onChange={(e) => {
          const p = PLACES.find((x) => x.id === e.target.value);
          if (p) onChange(areaFromPlace(p));
        }}
      >
        <option value="" disabled>
          Choose a city…
        </option>
        {PLACES.map((p) => (
          <option key={p.id} value={p.id}>
            {placeLabel(p)}
          </option>
        ))}
      </Select>
      {error && <p className="text-[13px] text-danger">{error}</p>}
      <p className="text-[13px] text-subtle">
        Your position is rounded on this device to an area about 1 km wide before it is sent. Others only ever see your area name and a rough distance like “within 5 mi”.
      </p>
    </div>
  );
}
