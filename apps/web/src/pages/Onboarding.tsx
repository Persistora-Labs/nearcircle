import { LIMITS, usernameProblem } from '@nearcircle/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AreaPicker, InterestPicker } from '../components/Pickers';
import { ApiError, get, post } from '../lib/api';
import { signOutLocal } from '../lib/auth';
import type { AreaChoice } from '../lib/location';
import { useDebounced } from '../lib/hooks';
import { useSetMe } from '../lib/session';
import type { Me } from '@nearcircle/shared';
import { LogoMark } from '../ui/Logo';
import { Button, Card, Field, Input, Segmented, Switch, TextArea, cx } from '../ui/primitives';

const STEPS = ['You', 'Interests', 'Area', 'Privacy'] as const;

function UsernameStatus({ name }: { name: string }) {
  const debounced = useDebounced(name.trim().toLowerCase(), 350);
  const local = debounced ? usernameProblem(debounced) : null;
  const q = useQuery({
    queryKey: ['username', debounced],
    enabled: Boolean(debounced) && !local,
    queryFn: ({ signal }) => get<{ available: boolean; reason: string | null }>(`/usernames/${encodeURIComponent(debounced)}/available`, signal),
    staleTime: 10_000,
  });
  if (!debounced) return null;
  if (local) return <span className="text-danger">{local}</span>;
  if (q.isFetching) return <span>Checking…</span>;
  if (q.data?.available) return <span className="font-semibold text-brand">✓ @{debounced} is available</span>;
  if (q.data) return <span className="text-danger">{q.data.reason}</span>;
  return null;
}

export default function Onboarding() {
  const nav = useNavigate();
  const setMe = useSetMe();
  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [bio, setBio] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [area, setArea] = useState<AreaChoice | null>(null);
  const [discoverable, setDiscoverable] = useState(false);
  const [unit, setUnit] = useState<'mi' | 'km'>(() => (navigator.language === 'en-US' ? 'mi' : 'km'));
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [fatal, setFatal] = useState<string | null>(null);

  const canNext = [
    displayName.trim().length > 0 && !usernameProblem(username.trim().toLowerCase()) && /^\d{4}-\d{2}-\d{2}$/.test(birthDate),
    interests.length >= 1,
    Boolean(area),
    accept,
  ][step];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (step < STEPS.length - 1) {
      setStep(step + 1);
      return;
    }
    if (!area) return;
    setBusy(true);
    setErrors({});
    try {
      const res = await post<{ me: Me }>('/me/onboarding', {
        username: username.trim().toLowerCase(),
        displayName,
        birthDate,
        bio,
        interests,
        location: area,
        settings: { discoverable, distanceUnit: unit },
        acceptTerms: true,
      });
      sessionStorage.removeItem('nc.ref');
      setMe(res.me);
      nav('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'age_restricted') {
        setFatal(err.message);
      } else if (err instanceof ApiError && err.fields) {
        setErrors(err.fields);
        if (err.fields.username || err.fields.displayName || err.fields.birthDate) setStep(0);
      } else {
        setErrors({ form: err instanceof Error ? err.message : 'Something went wrong' });
      }
    } finally {
      setBusy(false);
    }
  };

  if (fatal) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-6 text-center">
        <LogoMark size={56} />
        <h1 className="mt-6 text-2xl font-extrabold">Sorry, you can’t join yet</h1>
        <p className="mt-2 text-muted">{fatal}</p>
        <Button className="mt-8" variant="secondary" onClick={signOutLocal}>
          Sign out
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto min-h-dvh max-w-xl px-4 py-6 sm:py-12">
      <div className="mb-6 flex items-center gap-3">
        {step > 0 ? (
          <button type="button" onClick={() => setStep(step - 1)} aria-label="Back" className="flex size-10 items-center justify-center rounded-full hover:bg-sunken">
            <ArrowLeft className="size-5" />
          </button>
        ) : (
          <LogoMark size={36} />
        )}
        <ol className="flex flex-1 gap-1.5" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
          {STEPS.map((s, i) => (
            <li key={s} className={cx('h-1.5 flex-1 rounded-full transition', i <= step ? 'bg-brand' : 'bg-line')}>
              <span className="sr-only">
                {s} {i < step ? '(done)' : i === step ? '(current)' : ''}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <form onSubmit={submit}>
        <Card className="p-5 sm:p-7">
          {step === 0 && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight">Welcome! Let’s set up your profile</h1>
                <p className="mt-1 text-muted">This is how neighbors will recognize you.</p>
              </div>
              <Field label="Your name" hint="First name or nickname is perfect" error={errors.displayName}>
                {(p) => <Input {...p} required maxLength={LIMITS.displayNameMax} autoComplete="given-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />}
              </Field>
              <Field label="Username" hint={<UsernameStatus name={username} />} error={errors.username}>
                {(p) => (
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle">@</span>
                    <Input {...p} required className="pl-8" maxLength={LIMITS.usernameMax} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))} />
                  </div>
                )}
              </Field>
              <Field label="Date of birth" hint="NearCircle is for adults 18+. We only store that you passed the check — never your birth date." error={errors.birthDate}>
                {(p) => <Input {...p} required type="date" max={new Date().toISOString().slice(0, 10)} value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />}
              </Field>
              <Field label="Short bio (optional)" error={errors.bio}>
                {(p) => <TextArea {...p} className="min-h-20" maxLength={LIMITS.bioMax} placeholder="New to Cary, love trail runs and board games." value={bio} onChange={(e) => setBio(e.target.value)} />}
              </Field>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight">What are you into?</h1>
                <p className="mt-1 text-muted">We use these to suggest activities, circles and people. Pick at least one.</p>
              </div>
              <InterestPicker value={interests} onChange={setInterests} max={LIMITS.interestsMax} />
              {errors.interests && <p className="text-[13px] text-danger">{errors.interests}</p>}
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight">Where are you based?</h1>
                <p className="mt-1 text-muted">We show what’s happening around this area. You can change it any time.</p>
              </div>
              <AreaPicker value={area} onChange={setArea} />
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h1 className="text-2xl font-extrabold tracking-tight">Your privacy, your call</h1>
                <p className="mt-1 text-muted">Sensible defaults — change them later in Settings.</p>
              </div>
              <div className="divide-y divide-line">
                <Switch
                  checked={discoverable}
                  onChange={setDiscoverable}
                  label="Let nearby people find me"
                  description="Appear in “People near you” for others who also opted in. Shows your area and a rough distance only."
                />
                <div className="flex items-center justify-between gap-4 py-3">
                  <span className="font-semibold">Distance unit</span>
                  <Segmented label="Distance unit" value={unit} onChange={setUnit} options={[{ value: 'mi', label: 'Miles' }, { value: 'km', label: 'Kilometers' }]} />
                </div>
              </div>
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-sunken p-4">
                <input type="checkbox" className="mt-1 size-5 accent-[var(--color-brand)]" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
                <span className="text-[14px]">
                  I’m 18 or older and I agree to the{' '}
                  <Link to="/terms" target="_blank" className="font-semibold underline">
                    Terms
                  </Link>{' '}
                  and{' '}
                  <Link to="/guidelines" target="_blank" className="font-semibold underline">
                    Community Guidelines
                  </Link>
                  , and I’ve read the{' '}
                  <Link to="/privacy" target="_blank" className="font-semibold underline">
                    Privacy Policy
                  </Link>
                  .
                </span>
              </label>
              {errors.form && <p className="text-[13px] text-danger">{errors.form}</p>}
            </div>
          )}

          <div className="mt-7 flex items-center justify-between gap-3">
            <button type="button" onClick={signOutLocal} className="text-[13px] font-semibold text-subtle hover:text-fg">
              Sign out
            </button>
            <Button type="submit" size="lg" disabled={!canNext} loading={busy} icon={step === STEPS.length - 1 ? <Check className="size-5" /> : undefined}>
              {step === STEPS.length - 1 ? 'Join NearCircle' : 'Continue'}
            </Button>
          </div>
        </Card>
      </form>
    </div>
  );
}
