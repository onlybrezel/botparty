'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ownerApi, readError, type OwnerRobot, type PeopleInRoom } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';

const NAMES_SHOWN = 5;

/** "anna, ben and 2 guests" */
export function namesInRoom({ people, guests }: PeopleInRoom) {
  const hidden = people.length - NAMES_SHOWN;
  const parts = [
    ...people.slice(0, NAMES_SHOWN),
    ...(hidden > 0 ? [`${hidden} more`] : []),
    ...(guests > 0 ? [guests === 1 ? '1 guest' : `${guests} guests`] : []),
  ];
  const last = parts.pop() ?? '';
  return parts.length > 0 ? `${parts.join(', ')} and ${last}` : last;
}

/** Asks what happens to the people in the room before a robot is closed for them. */
export function useCloseRoom(robot: OwnerRobot, onKept: (robot: OwnerRobot) => void) {
  const [asked, setAsked] = useState<{ room: PeopleInRoom; forList: boolean; close: () => void } | null>(null);
  const [busy, setBusy] = useState(false);

  /** forList: people who are on the list already may stay. */
  const closeRoom = async (close: () => void, forList = false) => {
    setBusy(true);
    // Closing the room must work even when nobody can say who is in it.
    const room = await ownerApi.getPeopleInRoom(robot.id).catch(() => null);
    setBusy(false);
    if (room && room.people.length + room.guests > 0) setAsked({ room, forList, close });
    else close();
  };

  const keep = async () => {
    setBusy(true);
    try {
      onKept(await ownerApi.keepPeopleInRoom(robot.id));
      setAsked(null);
    } catch (error) {
      pushToast(readError(error, 'Could not change who can enter.').message, 'error', 3500);
    } finally {
      setBusy(false);
    }
  };

  const room = asked?.room;
  const canKeep = robot.accessMode !== 'ALLOWED_USERS' && (room?.people.length ?? 0) > 0;
  const count = room ? room.people.length + room.guests : 0;
  const dialog = room ? (
    <Dialog
      open
      title={`Make ${robot.name} private?`}
      description={`${count === 1 ? '1 person is' : `${count} people are`} in the room: ${namesInRoom(room)}.`}
      onClose={() => setAsked(null)}
    >
      {canKeep ? (
        <p className="mb-4 text-sm">
          Signed-in people who stay are added to the list under “Who can enter”.
          {room.guests > 0 ? ' Guests have to leave.' : ''}
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          variant="destructive"
          disabled={busy}
          onClick={() => {
            setAsked(null);
            asked?.close();
          }}
        >
          {asked?.forList ? 'Remove who is not on the list' : 'Remove everyone'}
        </Button>
        {canKeep ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void keep()}>
            Keep signed-in people
          </Button>
        ) : null}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setAsked(null)}>
          Cancel
        </Button>
      </div>
    </Dialog>
  ) : null;

  return { closeRoom, dialog, busy };
}
