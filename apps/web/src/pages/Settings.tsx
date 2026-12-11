import { LIMITS, type Me, type Settings as SettingsT, type UserSummary } from '@nearcircle/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Download, LogOut, MapPin, Monitor, Moon, Sun, Trash2 } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { LocationSheet } from '../components/LocationSheet';
import { InterestPicker } from '../components/Pickers';
import { Page, PageTitle } from '../layout/AppShell';
import { api, del, get, patch, put } from '../lib/api';
import { AUTH_MODE, cognitoSignOutUrl, signOutLocal } from '../lib/auth';
import { useTheme } from '../lib/hooks';
import { uploadImage } from '../lib/media';
import { useSession, useSetMe } from '../lib/session';
import { Sheet, useToast } from '../ui/overlays';
import { Avatar, Button, Card, Field, Input, Segmented, Switch, TextArea } from '../ui/primitives';

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="px-1 text-[17px] font-extrabold tracking-tight">{title}</h2>
      {description && <p className="mb-2 px-1 text-[13px] text-muted">{description}</p>}
      <Card className="mt-2 p-5">{children}</Card>
    </section>
  );
}

function ProfileSection({ me }: { me: Me }) {
  const setMe = useSetMe();
  const toast = useToast();
  const [displayName, setDisplayName] = useState(me.displayName);
  const [bio, setBio] = useState(me.bio);
  const [interests, setInterests] = useState(me.interests);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = displayName !== me.displayName || bio !== me.bio || interests.join() !== me.interests.join();

  const save = async () => {
    setBusy(true);
    try {
      const r = await patch<{ me: Me }>('/me', { displayName, bio, interests });
      setMe(r.me);
      toast('Profile saved');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save', 'error');
    } finally {
      setBusy(false);
    }
  };
  const avatar = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const { key } = await uploadImage(file, 'avatar');
      const r = await patch<{ me: Me }>('/me', { avatarKey: key });
      setMe(r.me);
      toast('Photo updated');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Upload failed', 'error');
    } finally {
      setUploading(false);
    }
  };
  const removeAvatar = async () => {
    const r = await patch<{ me: Me }>('/me', { avatarKey: null });
    setMe(r.me);
  };

  return (
    <Section title="Profile">
      <div className="mb-5 flex items-center gap-4">
        <Avatar user={me} size={72} />
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void avatar(e.target.files?.[0])} />
          <Button size="sm" variant="secondary" loading={uploading} onClick={() => fileRef.current?.click()} icon={<Camera className="size-4" />}>
            Change photo
          </Button>
          {me.avatarUrl && (
            <Button size="sm" variant="ghost" onClick={removeAvatar}>
              Remove
            </Button>
          )}
        </div>
      </div>
      <div className="space-y-4">
        <Field label="Name">{(p) => <Input {...p} maxLength={LIMITS.displayNameMax} value={displayName} onChange={(e) => setDisplayName(e.target.value)} />}</Field>
        <Field label="Username" hint="Usernames can’t be changed yet.">
          {(p) => <Input {...p} value={`@${me.username}`} disabled />}
        </Field>
        <Field label="Bio">{(p) => <TextArea {...p} className="min-h-20" maxLength={LIMITS.bioMax} value={bio} onChange={(e) => setBio(e.target.value)} />}</Field>
        <div>
          <p className="mb-2 text-[13px] font-semibold">Interests</p>
          <InterestPicker value={interests} onChange={setInterests} max={LIMITS.interestsMax} />
        </div>
        <Button loading={busy} disabled={!dirty || interests.length === 0 || !displayName.trim()} onClick={save}>
          Save profile
        </Button>
      </div>
    </Section>
  );
}

function PrivacySection({ me }: { me: Me }) {
  const setMe = useSetMe();
  const toast = useToast();
  const qc = useQueryClient();
  const [locOpen, setLocOpen] = useState(false);
  const update = async (next: Partial<SettingsT>) => {
    try {
      const r = await put<{ me: Me }>('/me/settings', { ...me.settings, ...next });
      setMe(r.me);
      void qc.invalidateQueries({ queryKey: ['people'] });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not update', 'error');
    }
  };
  const clearArea = async () => {
    if (!confirm('Remove your area? Nearby feeds will need a city until you set it again.')) return;
    const r = await del<{ me: Me }>('/me/location');
    setMe(r.me);
    toast('Area removed');
  };
  return (
    <Section title="Location & privacy" description="NearCircle never stores GPS coordinates and never shows exact distances.">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-2">
          <MapPin className="size-5 text-brand" aria-hidden />
          <div>
            <p className="font-semibold">{me.areaLabel ?? 'No area set'}</p>
            <p className="text-[13px] text-muted">Rounded to about 1 km on your device</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setLocOpen(true)}>
            Change
          </Button>
          {me.hasLocation && (
            <Button size="sm" variant="ghost" onClick={clearArea}>
              Remove
            </Button>
          )}
        </div>
      </div>
      <div className="divide-y divide-line border-t border-line">
        <Switch checked={me.settings.discoverable} onChange={(v) => update({ discoverable: v })} label="Let nearby people find me" description="Appear in People near you for others who also opted in (up to 25 mi)." />
        <Switch checked={me.settings.showArea} onChange={(v) => update({ showArea: v })} label="Show my area on my profile" description="Shows the area name only, like “Cary, NC”." />
        <Switch checked={me.settings.allowFollows} onChange={(v) => update({ allowFollows: v })} label="Allow people to follow me" />
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div>
            <p className="font-semibold">Who can see my profile</p>
            <p className="text-[13px] text-muted">Name and photo are always visible next to your posts.</p>
          </div>
          <Segmented
            label="Profile visibility"
            value={me.settings.profileVisibility}
            onChange={(v) => update({ profileVisibility: v })}
            options={[
              { value: 'public', label: 'Anyone' },
              { value: 'members', label: 'Members' },
              { value: 'private', label: 'Only me' },
            ]}
          />
        </div>
        <div className="flex items-center justify-between gap-3 py-3">
          <p className="font-semibold">Distance unit</p>
          <Segmented
            label="Distance unit"
            value={me.settings.distanceUnit}
            onChange={(v) => update({ distanceUnit: v })}
            options={[
              { value: 'mi', label: 'Miles' },
              { value: 'km', label: 'Kilometers' },
            ]}
          />
        </div>
      </div>
      <LocationSheet open={locOpen} onClose={() => setLocOpen(false)} />
    </Section>
  );
}

function BlockedSection() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['blocks'], queryFn: ({ signal }) => get<{ items: UserSummary[] }>('/me/blocks', signal) });
  const items = q.data?.items ?? [];
  return (
    <Section title="Blocked accounts" description="Blocked people can’t see your content and you won’t see theirs.">
      {items.length === 0 ? (
        <p className="text-muted">{q.isLoading ? 'Loading…' : 'You haven’t blocked anyone.'}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-2.5">
              <Avatar user={u} size={36} />
              <span className="flex-1 font-semibold">{u.displayName}</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await del(`/users/${u.id}/block`);
                  await qc.invalidateQueries({ queryKey: ['blocks'] });
                }}
              >
                Unblock
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function signOut() {
  const url = AUTH_MODE === 'cognito' ? cognitoSignOutUrl() : null;
  signOutLocal();
  if (url) location.assign(url);
  else location.assign('/');
}

function DataSection({ me }: { me: Me }) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exportData = async () => {
    setExporting(true);
    try {
      const data = await api<unknown>('GET', '/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `nearcircle-${me.username}-export.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  };
  const deleteAccount = async () => {
    setBusy(true);
    setError(null);
    try {
      await del('/me', { confirm: confirmText });
      signOut();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the account');
      setBusy(false);
    }
  };
  return (
    <Section title="Your data">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">Download your data</p>
            <p className="text-[13px] text-muted">A JSON file with your profile, posts, comments, activities and settings.</p>
          </div>
          <Button size="sm" variant="secondary" loading={exporting} onClick={exportData} icon={<Download className="size-4" />}>
            Export
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div>
            <p className="font-semibold text-danger">Delete account</p>
            <p className="text-[13px] text-muted">Removes your profile, posts, comments and memberships. This can’t be undone.</p>
          </div>
          <Button size="sm" variant="danger" onClick={() => setDeleting(true)} icon={<Trash2 className="size-4" />}>
            Delete
          </Button>
        </div>
      </div>
      <Sheet open={deleting} onClose={() => setDeleting(false)} title="Delete your account?">
        <div className="space-y-4">
          <p className="text-[15px]">
            Your profile, posts, comments, reactions, follows and circle memberships will be deleted. Activities you host will be cancelled. Your username is held for 30 days, then released.
          </p>
          <Field label={`Type ${me.username} to confirm`} error={error ?? undefined}>
            {(p) => <Input {...p} autoCapitalize="none" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />}
          </Field>
          <Button block variant="danger" loading={busy} disabled={confirmText.trim().toLowerCase() !== me.username} onClick={deleteAccount}>
            Permanently delete my account
          </Button>
        </div>
      </Sheet>
    </Section>
  );
}

export default function Settings() {
  const { me } = useSession();
  const [theme, setTheme] = useTheme();
  if (!me) return null;
  return (
    <Page narrow>
      <PageTitle title="Settings" />
      <ProfileSection me={me} />
      <PrivacySection me={me} />
      <Section title="Appearance">
        <Segmented
          label="Theme"
          value={theme}
          onChange={setTheme}
          options={[
            { value: 'light', label: <span className="flex items-center gap-1.5"><Sun className="size-4" /> Light</span> },
            { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon className="size-4" /> Dark</span> },
            { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor className="size-4" /> System</span> },
          ]}
        />
      </Section>
      <BlockedSection />
      <DataSection me={me} />
      <Button block variant="secondary" size="lg" onClick={signOut} icon={<LogOut className="size-5" />}>
        Sign out
      </Button>
    </Page>
  );
}
