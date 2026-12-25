'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { RobotPublic } from '@botparty/shared';
import { api, ApiError } from '@/lib/api';
import type { RoomAccess } from './room-status';
import {
  clearStoredRoomAccessToken,
  getErrorMessage,
  loadStoredRoomAccessToken,
  saveStoredRoomAccessToken,
} from './robot-view-state.helpers';

export function useRoomAccess({
  robot,
  inviteCode,
  signedIn,
  ready,
  isStaff,
}: {
  robot: Pick<RobotPublic, 'id' | 'accessMode'>;
  inviteCode: string;
  signedIn: boolean;
  /** False until we know whether the visitor is signed in. */
  ready: boolean;
  isStaff: boolean;
}) {
  const [token, setToken] = useState(() =>
    robot.accessMode === 'OPEN' ? null : loadStoredRoomAccessToken(robot.id),
  );
  const [denied, setDenied] = useState(false);
  // The robot this page knows is open to everyone, but the room refused this visitor.
  const [closed, setClosed] = useState(false);
  const router = useRouter();
  useEffect(() => setClosed(false), [robot]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = useCallback(
    (next: string) => {
      saveStoredRoomAccessToken(robot.id, next);
      setToken(next);
      setDenied(false);
      setError(null);
    },
    [robot.id],
  );

  /** Everyone who does not have to type a password is let in without asking. */
  const verifyAlone =
    ready
    && robot.accessMode !== 'OPEN'
    && token === null
    && !denied
    && (isStaff
      || (robot.accessMode === 'ALLOWED_USERS' && signedIn)
      || (robot.accessMode === 'LINK_ONLY' && inviteCode !== ''));

  useEffect(() => {
    if (!verifyAlone) return;
    let active = true;
    api.robots
      .verifyRobotAccess(robot.id, inviteCode ? { inviteCode } : {})
      .then((grant) => {
        if (active) accept(grant.token);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setDenied(true);
        if (!(caught instanceof ApiError && caught.status === 403)) {
          setError(getErrorMessage(caught, 'Access could not be checked. Reload the page.'));
        }
      });
    return () => {
      active = false;
    };
  }, [accept, inviteCode, robot.id, verifyAlone]);

  const submitPassword = useCallback(
    async (password: string) => {
      setLoading(true);
      setError(null);
      try {
        accept((await api.robots.verifyRobotAccess(robot.id, { password })).token);
      } catch (caught) {
        setError(
          caught instanceof ApiError && caught.status === 403
            ? 'Wrong password.'
            : getErrorMessage(caught, "That didn't work. Try again."),
        );
      } finally {
        setLoading(false);
      }
    },
    [accept, robot.id],
  );

  const forget = useCallback(() => {
    clearStoredRoomAccessToken(robot.id);
    setToken(null);
    setDenied(false);
    if (robot.accessMode === 'OPEN') {
      setClosed(true);
      // Brings the new rules of the room.
      router.refresh();
    }
  }, [robot.accessMode, robot.id, router]);

  let access: RoomAccess;
  if (robot.accessMode === 'OPEN') access = closed ? 'closed' : 'open';
  else if (token !== null) access = 'open';
  else if (!ready || verifyAlone) access = 'checking';
  else if (robot.accessMode === 'PASSWORD') access = 'password';
  else if (robot.accessMode === 'ALLOWED_USERS') access = signedIn ? 'denied' : inviteCode ? 'invited' : 'sign-in';
  else access = inviteCode ? 'denied' : 'no-link';

  return { access, token, loading, error, submitPassword, forget };
}
