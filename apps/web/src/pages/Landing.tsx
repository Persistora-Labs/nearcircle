import { PLACES } from '@nearcircle/shared';
import { CalendarHeart, Lock, Mail, MapPinned, ShieldCheck, UsersRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { post } from '../lib/api';
import { AUTH_MODE, COGNITO_PROVIDERS, setSession, startCognitoSignIn } from '../lib/auth';
import { Logo, LogoMark } from '../ui/Logo';
import { Button, Card, Field, Input } from '../ui/primitives';

const TRIANGLE = ['us-nc-cary', 'us-nc-morrisville', 'us-nc-raleigh', 'us-nc-durham', 'us-nc-apex', 'us-nc-rtp'];

function safeNext(next: string | null): string | null {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : null;
}

function SignIn() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const nav = useNavigate();
  const next = safeNext(params.get('next'));

  const devLogin = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await post<{ token: string }>('/auth/dev/login', { email });
      setSession({ accessToken: token, expiresAt: Date.now() + 6.5 * 24 * 3600_000 });
      if (next) nav(next, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  const cognito = async (provider?: 'Google' | 'SignInWithApple') => {
    setBusy(true);
    try {
      if (next) sessionStorage.setItem('nc.next', next);
      await startCognitoSignIn(provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in is not available right now');
      setBusy(false);
    }
  };

  if (AUTH_MODE === 'cognito') {
    return (
      <div className="space-y-3">
        {COGNITO_PROVIDERS.has('Google') && (
          <Button block size="lg" variant="secondary" loading={busy} onClick={() => cognito('Google')}>
            <span aria-hidden className="text-lg font-black text-[#4285F4]">G</span> Continue with Google
          </Button>
        )}
        {COGNITO_PROVIDERS.has('SignInWithApple') && (
          <Button block size="lg" variant="secondary" loading={busy} onClick={() => cognito('SignInWithApple')}>
            Continue with Apple
          </Button>
        )}
        <Button block size="lg" loading={busy} onClick={() => cognito()} icon={<Mail className="size-5" />}>
          Continue with email
        </Button>
        {error && <p className="text-[13px] text-danger">{error}</p>}
      </div>
    );
  }

  return (
    <form onSubmit={devLogin} className="space-y-3">
      <div className="rounded-2xl border border-dashed border-accent bg-accent/10 px-3.5 py-2.5 text-[13px]">
        <strong>Local development sign-in.</strong> Any email works; no message is sent. Deployed environments use Google, Apple and email via Amazon Cognito.
      </div>
      <Field label="Email" error={error ?? undefined}>
        {(p) => <Input {...p} type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <Button block size="lg" type="submit" loading={busy} icon={<Mail className="size-5" />}>
        Continue with email
      </Button>
    </form>
  );
}

export default function Landing() {
  return (
    <div className="min-h-dvh bg-bg">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="flex items-center gap-5 text-sm font-semibold text-muted">
          <Link to="/guidelines" className="hidden hover:text-fg sm:inline">
            Community guidelines
          </Link>
          <a href="#join" className="rounded-full bg-fg px-4 py-2 text-bg">
            Join free
          </a>
        </nav>
      </header>

      <main className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-6 lg:grid-cols-[1.1fr_0.9fr] lg:pt-14">
        <section>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-brand-soft px-3 py-1.5 text-[13px] font-bold text-brand">
            <MapPinned className="size-4" aria-hidden /> Now opening in the Research Triangle
          </p>
          <h1 className="text-[44px] font-black leading-[1.02] tracking-tight sm:text-6xl">
            Find your people.
            <br />
            <span className="bg-gradient-to-r from-lagoon-600 to-lagoon-400 bg-clip-text text-transparent">Near you.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            NearCircle is a free community for meeting people close by — pickup games, hikes, chai meetups, coding nights and circles built around what you love. No exact locations, ever.
          </p>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2">
            {[
              { icon: CalendarHeart, title: 'Activities this week', body: 'Join a run, a board-game night or a volunteer shift a few miles away.' },
              { icon: UsersRound, title: 'Circles', body: 'Public or private groups for your neighborhood, hobby or community.' },
              { icon: Lock, title: 'Private by design', body: 'Only your area and a rough distance are shown. People discovery is opt-in.' },
              { icon: ShieldCheck, title: 'Adults only, moderated', body: '18+, report and block everywhere, with a human review queue.' },
            ].map((f) => (
              <li key={f.title} className="flex gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-sunken text-brand">
                  <f.icon className="size-5" aria-hidden />
                </span>
                <span>
                  <span className="block font-bold">{f.title}</span>
                  <span className="text-[14px] text-muted">{f.body}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <Card id="join" className="p-6 sm:p-8">
          <div className="mb-6 flex items-center gap-3">
            <LogoMark size={44} />
            <div>
              <h2 className="text-xl font-extrabold">Join NearCircle</h2>
              <p className="text-[14px] text-muted">Free forever. 18+ only.</p>
            </div>
          </div>
          <SignIn />
          <p className="mt-5 text-[12px] leading-relaxed text-subtle">
            By continuing you agree to the <Link to="/terms" className="underline">Terms</Link> and acknowledge the{' '}
            <Link to="/privacy" className="underline">Privacy Policy</Link>. We never sell your location.
          </p>
        </Card>
      </main>

      <section className="border-t border-line bg-sunken/50">
        <div className="mx-auto max-w-6xl px-5 py-12">
          <h2 className="text-2xl font-extrabold tracking-tight">Explore a city</h2>
          <p className="mt-1 text-muted">See what’s happening before you sign up.</p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            {TRIANGLE.map((id) => PLACES.find((p) => p.id === id)!).map((p) => (
              <Link key={p.id} to={`/city/${p.id}`} className="rounded-full border border-line bg-surface px-4 py-2 font-semibold hover:border-brand hover:text-brand">
                {p.name}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-8 text-[13px] text-subtle">
        <span>© {new Date().getFullYear()} Persistora Labs · NearCircle</span>
        <span className="flex gap-4">
          <Link to="/guidelines" className="hover:text-fg">Guidelines</Link>
          <Link to="/privacy" className="hover:text-fg">Privacy</Link>
          <Link to="/terms" className="hover:text-fg">Terms</Link>
        </span>
      </footer>
    </div>
  );
}
