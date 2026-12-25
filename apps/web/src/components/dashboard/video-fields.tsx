'use client';

import { useId } from 'react';
import type { CameraPicture, RobotCameraReport } from '@botparty/shared';
import { Select } from '@/components/ui/select';
import type { OwnerTelemetry } from '@/lib/api/owner';
import { Field } from './field';
import type { FormProps } from './general-tab';

const PICTURES: ReadonlyArray<{ id: CameraPicture; label: string; hint: string }> = [
  {
    id: 'SMOOTH',
    label: 'Smooth',
    hint: 'Up to 480p, up to 30 pictures per second, about 2.5 Mbit/s. Good for driving, but shows fewer details.',
  },
  {
    id: 'BALANCED',
    label: 'Balanced',
    hint: 'Up to 720p, up to 25 pictures per second, about 2 Mbit/s.',
  },
  {
    id: 'SHARP',
    label: 'Sharp',
    hint: 'Up to Full HD, about 5 Mbit/s. Needs a good upload. On a Raspberry Pi 4 the video arrives up to 0.3 seconds later, which makes driving harder.',
  },
  {
    id: 'DATA_SAVER',
    label: 'Data saver',
    hint: 'Up to 360p, up to 20 pictures per second, about 0.5 Mbit/s. For mobile data.',
  },
];

const BUSY_PERCENT = 85;
const WARNING = 'text-sm text-amber-800 dark:text-amber-300';

/** What is wrong with the picture right now, and what helps. */
export function cameraProblem(
  camera: RobotCameraReport,
  cameraCount: number,
  cpuPercent: number | null | undefined,
): string | null {
  if (camera.state === 'error') {
    return camera.error ? `No picture. ${camera.error}` : 'No picture. The logs below say why.';
  }
  if (camera.state !== 'live' || camera.fps === undefined) return null;
  if ((camera.damagedPercent ?? 0) >= 5) {
    const lost = `${camera.damagedPercent} of 100 pictures are lost on the USB connection.`;
    return cameraCount > 1
      ? `${lost} The cameras share it. Choose a smaller picture for one of them, or send only one camera.`
      : `${lost} Choose a smaller picture or try another cable.`;
  }
  if (!camera.targetFps || camera.fps >= camera.targetFps * 0.75) return null;
  if ((cpuPercent ?? 0) >= BUSY_PERCENT) {
    return `The robot's processor is ${Math.round(cpuPercent ?? 0)}% busy. Choose a smaller picture.`;
  }
  const light = `It should be ${camera.targetFps}. Many webcams slow down in dim light, so more light can help.`;
  // Some robots cannot tell how many pictures get lost on USB.
  return cameraCount > 1 && camera.damagedPercent === undefined
    ? `${light} If not, the cameras share one USB connection: choose a smaller picture for one of them.`
    : light;
}

const LARGE: ReadonlyArray<CameraPicture | undefined> = ['BALANCED', 'SHARP'];

export function VideoFields({
  form,
  errors,
  onChange,
  telemetry,
}: FormProps & { telemetry: OwnerTelemetry | null }) {
  const efficiencyHint = useId();
  const cameras = telemetry?.cameras ?? [];

  if (cameras.length === 0) {
    return (
      <p className="text-sm text-[var(--muted-foreground)]">
        {!telemetry
          ? 'You can change the video when the robot is online.'
          : telemetry.cameras
            ? 'The robot has no camera.'
            : 'Update the robot to change the video here. The command is below.'}
      </p>
    );
  }

  const only = cameras.find((camera) => camera.id === form.onlyCamera);
  const onlyMissing = Boolean(form.onlyCamera) && !only;
  const tooLarge =
    !only && cameras.filter((camera) => LARGE.includes(form.pictures[camera.id])).length > 1;
  const choosePicture = (id: string, value: string) => {
    const pictures = { ...form.pictures };
    const picture = PICTURES.find((entry) => entry.id === value);
    if (picture) pictures[id] = picture.id;
    else delete pictures[id];
    onChange({ pictures });
  };

  return (
    <>
      {cameras.length > 1 || onlyMissing ? (
        <Field
          label="Cameras"
          error={errors.onlyCamera}
          hint={
            onlyMissing
              ? 'The robot has no camera with this name. Choose another one or send all.'
              : only
                ? `Viewers see only ${only.label} and cannot switch. The robot has more power and upload left for it.`
              : 'Viewers can switch and see two at once. The cameras share the processor, the upload and usually the USB connection.'
          }
          below={
            tooLarge ? (
              <p role="status" className={WARNING}>
                Several large pictures often do not fit through one USB connection, and many of them can get
                lost. Choose Smooth for all cameras but one, or send only one camera.
              </p>
            ) : null
          }
        >
          {(props) => (
            <Select
              {...props}
              value={form.onlyCamera}
              onChange={(event) => onChange({ onlyCamera: event.target.value })}
            >
              <option value="">Send all</option>
              {onlyMissing ? <option value={form.onlyCamera}>Only {form.onlyCamera} (not found)</option> : null}
              {cameras.map((camera) => (
                <option key={camera.id} value={camera.id}>
                  Only {camera.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {cameras
        .filter((camera) => !only || camera === only)
        .map((camera) => {
          const picture = PICTURES.find((entry) => entry.id === form.pictures[camera.id]);
          const problem = cameraProblem(camera, only ? 1 : cameras.length, telemetry?.cpuPercent);
          return (
            <Field
              key={camera.id}
              label={cameras.length > 1 ? `Picture from ${camera.label}` : 'Picture'}
              error={errors.pictures}
              hint={picture?.hint ?? 'Uses the settings file on the robot.'}
              below={
                <>
                  {camera.state === 'live' && camera.fps !== undefined ? (
                    <p className="text-sm">
                      Now: {camera.width}×{camera.height}, {Math.round(camera.fps)} pictures per second
                    </p>
                  ) : null}
                  {camera.paused ? (
                    <p className="text-sm">
                      Paused because nobody is watching. Open the room to see how many pictures arrive.
                    </p>
                  ) : null}
                  {problem ? <p className={WARNING}>{problem}</p> : null}
                </>
              }
            >
              {(props) => (
                <Select
                  {...props}
                  value={picture?.id ?? ''}
                  onChange={(event) => choosePicture(camera.id, event.target.value)}
                >
                  <option value="">As set on the robot</option>
                  {PICTURES.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          );
        })}
      <div data-field className="space-y-1">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--primary)]"
            aria-describedby={efficiencyHint}
            checked={form.efficiencyMode}
            onChange={(event) => onChange({ efficiencyMode: event.target.checked })}
          />
          Efficiency mode
        </label>
        <p id={efficiencyHint} className="text-sm text-[var(--muted-foreground)]">
          Pauses cameras and microphone one minute after the last viewer has left. Saves power and data. The
          next viewer waits a few seconds for the picture.
        </p>
      </div>
    </>
  );
}
