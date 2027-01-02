'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { INSTALL_COMMAND, readError, type OwnerRobot } from '@/lib/api/owner';
import { timeAgo } from '@/lib/relative-time';
import { pushToast } from '@/lib/toast';
import { CopyLine } from './copy-line';

const PhoneCode = dynamic(() => import('./phone-code'), { ssr: false });

export function NewCodeButton({
  robot,
  onCode,
}: {
  robot: OwnerRobot;
  onCode: (code: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!window.confirm(`Create a new connection code for ${robot.name}? The old code stops working.`)) {
      return;
    }
    setBusy(true);
    try {
      const { claimToken } = await api.robots.regenerateRobotToken(robot.id);
      onCode(claimToken);
    } catch (error) {
      pushToast(readError(error, 'Could not create a new code.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button type="button" variant="secondary" disabled={busy} onClick={() => void create()}>
      {busy ? 'Creating...' : 'New connection code'}
    </Button>
  );
}

export function OfflineRobot({ lastOnlineAt }: { lastOnlineAt: string }) {
  return (
    <div className="space-y-2 text-sm">
      <p>Last online {timeAgo(lastOnlineAt)}. Check its power and internet connection.</p>
      <p>If both are fine, run this on the robot. It says what is wrong:</p>
      <CopyLine label="check command" value="sudo botparty-robot check" />
    </div>
  );
}

export function ConnectRobot({
  robot,
  code,
  onCode,
}: {
  robot: OwnerRobot;
  code: string | null;
  onCode: (code: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-sm">1. Run this on the robot:</p>
        <CopyLine label="command" value={INSTALL_COMMAND} />
      </div>
      <div className="space-y-2">
        <p className="text-sm">2. Enter this code when it asks for the connection code (claim token):</p>
        {code ? (
          <>
            <CopyLine label="code" value={code} />
            <p className="text-xs text-[var(--muted-foreground)]">This code is shown only once.</p>
          </>
        ) : (
          <NewCodeButton robot={robot} onCode={onCode} />
        )}
      </div>
      {code ? (
        <div className="space-y-2">
          <p className="text-sm">Or use a phone as the robot: scan this with the BotParty Robot app.</p>
          <PhoneCode code={code} />
        </div>
      ) : null}
      <p role="status" className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Waiting for {robot.name}...
      </p>
      <p className="text-sm text-[var(--muted-foreground)]">
        Need help?{' '}
        <Link href="/docs" className="underline">
          Set up a robot step by step
        </Link>
      </p>
    </div>
  );
}
