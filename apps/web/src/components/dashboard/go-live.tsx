'use client';

import { useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { ownerApi, readError, type GoLiveStepId, type OwnerRobot } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';
import { formFromRobot, GO_LIVE_STEPS, missingStepsText, updateFromForm } from './robot-form';

// Publishes or hides a robot and keeps the list of steps the server still wants.
export function usePublish(robot: OwnerRobot, onRobot: (robot: OwnerRobot) => void) {
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<GoLiveStepId[] | null>(null);

  const publish = async (makePublic: boolean) => {
    setBusy(true);
    setMissing(null);
    try {
      const updated = await ownerApi.updateRobot(robot.id, {
        ...updateFromForm(formFromRobot(robot), robot, 0),
        visibility: makePublic ? 'PUBLIC' : 'PRIVATE',
        accessMode: 'OPEN',
      });
      onRobot(updated);
      pushToast(makePublic ? `${robot.name} is public.` : `${robot.name} is private.`, 'success');
      return updated;
    } catch (error) {
      const failed = readError(error, 'Could not change who can enter.');
      if (failed.missingSteps) setMissing(failed.missingSteps);
      else pushToast(failed.message, 'error', 3500);
      return null;
    } finally {
      setBusy(false);
    }
  };

  return { busy, missing, setMissing, publish };
}

export function GoLiveChecklist({
  robot,
  missing,
  onRobot,
}: {
  robot: OwnerRobot;
  missing: GoLiveStepId[] | null;
  onRobot: (robot: OwnerRobot) => void;
}) {
  const [busy, setBusy] = useState(false);
  const done = robot.goLive;
  const stillMissing = missing?.filter((step) => !done?.[step]) ?? [];

  const confirmTest = async () => {
    setBusy(true);
    try {
      await ownerApi.confirmEmergencyStopTest(robot.id);
      if (done) onRobot({ ...robot, goLive: { ...done, emergencyStopTested: true } });
    } catch (error) {
      pushToast(readError(error, 'Could not save this.').message, 'error', 3200);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {done ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {GO_LIVE_STEPS.filter((step) => step.id !== 'emergencyStopTested').map((step) => (
            <li key={step.id} className="flex items-center gap-1.5">
              {done[step.id] ? (
                <Check className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
              ) : (
                <Circle className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
              )}
              {step.label}
              <span className="sr-only">{done[step.id] ? '(done)' : '(open)'}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--primary)]"
          checked={done?.emergencyStopTested ?? false}
          disabled={busy || done?.emergencyStopTested}
          onChange={() => void confirmTest()}
        />
        I tested the emergency stop
      </label>
      {stillMissing.length > 0 ? (
        <p role="alert" className="text-sm font-medium text-amber-800 dark:text-amber-300">
          {missingStepsText(stillMissing)}
        </p>
      ) : null}
    </div>
  );
}
