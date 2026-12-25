'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { RobotPublic } from '@botparty/shared';
import { buttonVariants } from '@/components/ui/button';
import { api } from '@/lib/api';
import { loginPath } from '@/lib/next-path';
import { canonicalRobotPath } from '@/lib/robot-route';
import { useAuth } from '@/lib/store';

const TEXT = {
  accepted: 'You are invited. The robot is on your start page from now on.',
  failed: 'This invite link does not work any more. Ask the owner for a new one.',
};

/** An invite link also counts while the robot is offline. */
export function OfflineInvite({ robot }: { robot: RobotPublic }) {
  const invite = useSearchParams().get('invite')?.trim() ?? '';
  const { accessToken, hasHydrated } = useAuth();
  const [result, setResult] = useState<keyof typeof TEXT | null>(null);
  const invited = robot.accessMode === 'ALLOWED_USERS' && invite !== '';

  useEffect(() => {
    if (!invited || !accessToken) return;
    let active = true;
    api.setToken(accessToken);
    api.robots.verifyRobotAccess(robot.id, { inviteCode: invite }).then(
      () => active && setResult('accepted'),
      () => active && setResult('failed'),
    );
    return () => {
      active = false;
    };
  }, [accessToken, invite, invited, robot.id]);

  if (!invited || !hasHydrated) return null;
  if (accessToken) {
    return result ? (
      <p role="status" className="mt-4 rounded-lg bg-[var(--muted)] p-4 text-[15px]">
        {TEXT[result]}
      </p>
    ) : null;
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-[var(--muted)] p-4 text-[15px]">
      <p className="mr-auto">You are invited. Sign in to accept.</p>
      <Link
        href={loginPath(`${canonicalRobotPath(robot)}?invite=${encodeURIComponent(invite)}`)}
        prefetch={false}
        className={buttonVariants({ size: 'sm' })}
      >
        Sign in
      </Link>
    </div>
  );
}
