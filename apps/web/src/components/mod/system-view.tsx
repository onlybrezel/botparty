'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Section } from '@/components/dashboard/field';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { api, type AdminRecordingFile, type AdminRobotRecordingStatus } from '@/lib/api';
import { recordingEnabled } from '@/lib/release-features';
import { ownerApi, readError } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { Settings } from './settings';

const CHECKS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'migrations', label: 'Database' },
  { id: 'auth', label: 'Sign-in' },
  { id: 'control', label: 'Driving' },
  { id: 'video', label: 'Video' },
  { id: 'storage', label: 'Pictures and files' },
];

function Status() {
  const [checks, setChecks] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    ownerApi
      .getSystemChecks()
      .then((result) => active && setChecks(result.checks))
      .catch(
        (failure: unknown) =>
          active && setError(readError(failure, 'Could not check the system.').message),
      );
    return () => {
      active = false;
    };
  }, []);

  return (
    <Section title="Status">
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      {!checks && !error ? (
        <p className="text-sm text-[var(--muted-foreground)]">Checking...</p>
      ) : null}
      {checks ? (
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {CHECKS.map((check) => {
            const ok = checks[check.id] === 'ok';
            const Icon = ok ? Check : X;
            return (
              <li key={check.id} className="flex items-center gap-1.5">
                <Icon
                  aria-hidden="true"
                  className={`h-4 w-4 ${ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}
                />
                {check.label}
                {ok ? <span className="sr-only">works</span> : <strong>not working</strong>}
              </li>
            );
          })}
        </ul>
      ) : null}
    </Section>
  );
}

function Recordings() {
  const [robots, setRobots] = useState<Array<{ id: string; name: string }>>([]);
  const [robotId, setRobotId] = useState('');
  const [status, setStatus] = useState<AdminRobotRecordingStatus | null>(null);
  const [files, setFiles] = useState<AdminRecordingFile[] | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadFiles = useCallback(async () => {
    try {
      const rows = await api.moderation.listAdminRecordings();
      setFiles([...rows].sort((a, b) => Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt)));
      setError(null);
    } catch (failure) {
      setError(readError(failure, 'Could not load the recordings.').message);
    }
  }, []);

  useEffect(() => {
    void loadFiles();
    api.moderation
      .getModerationOverview()
      .then((overview) => setRobots(overview.robots))
      .catch(() => undefined);
  }, [loadFiles]);

  useEffect(() => {
    setStatus(null);
    if (!robotId) return;
    let active = true;
    api.moderation
      .getAdminRobotRecordingStatus(robotId)
      .then((next) => active && setStatus(next))
      .catch(
        (failure: unknown) =>
          active &&
          pushToast(readError(failure, 'Could not load the recording state.').message, 'error', 3200),
      );
    return () => {
      active = false;
    };
  }, [robotId]);

  const toggle = async () => {
    if (!status) return;
    setBusy(true);
    try {
      setStatus(
        await (status.active
          ? api.moderation.stopAdminRobotRecording(robotId)
          : api.moderation.startAdminRobotRecording(robotId)),
      );
      await loadFiles();
    } catch (failure) {
      pushToast(readError(failure, 'Could not change the recording.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  const robotName = (id: string | null) => robots.find((robot) => robot.id === id)?.name;

  return (
    <Section title="Recordings">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <Select
            aria-label="Robot to record"
            value={robotId}
            onChange={(event) => setRobotId(event.target.value)}
          >
            <option value="">Choose a robot</option>
            {robots.map((robot) => (
              <option key={robot.id} value={robot.id}>
                {robot.name}
              </option>
            ))}
          </Select>
        </div>
        <Button
          type="button"
          variant={status?.active ? 'destructive' : 'secondary'}
          className="h-11"
          disabled={busy || !status}
          onClick={() => void toggle()}
        >
          {status?.active ? 'Stop recording' : 'Start recording'}
        </Button>
      </div>
      {error ? <p role="alert" className="text-sm">{error}</p> : null}
      {files?.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">No recordings yet.</p>
      ) : null}
      <ul className="divide-y divide-[var(--border)]">
        {(files ?? []).map((file) => (
          <li key={file.fileName} className="space-y-3 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-semibold">{robotName(file.robotId) ?? file.fileName}</p>
                <p className="text-[var(--muted-foreground)]">
                  {new Date(file.recordedAt ?? file.modifiedAt).toLocaleString()}
                  {file.cameraId ? `, ${file.cameraId}` : ''},{' '}
                  {(file.sizeBytes / 1024 / 1024).toFixed(1)} MB
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setPlaying(playing === file.fileName ? null : file.fileName)}
              >
                {playing === file.fileName ? 'Close' : 'Play'}
              </Button>
            </div>
            {playing === file.fileName ? (
              <video
                controls
                autoPlay
                className="w-full rounded-lg bg-black"
                src={api.moderation.getAdminRecordingStreamUrl(file)}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function SystemView() {
  return (
    <div className="space-y-6">
      <Status />
      <Settings />
      {recordingEnabled ? <Recordings /> : null}
    </div>
  );
}
