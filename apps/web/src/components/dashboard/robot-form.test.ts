import { QueueMode, RobotAccessMode, RobotVisibility } from '@botparty/shared';
import type { OwnerRobot } from '@/lib/api/owner';
import { createRobotManaged } from '@/test/robot-fixtures';
import {
  entryChoice,
  entryFields,
  formFieldFromApi,
  formFromRobot,
  missingStepsText,
  publishedText,
  roomHref,
  statusLabel,
  updateFromForm,
  validateForm,
} from './robot-form';

const robot = createRobotManaged({
  description: 'Old text',
  tags: ['rover', 'claw'],
  metadata: {
    access: { video: 'ALL', control: 'ALL', chat: 'DISABLED', chatPauseSec: 30 },
    stream: { targetBitrateKbps: 1800 },
  },
});

describe('publishedText', () => {
  it('says who can enter when it is not everyone', () => {
    const text = (visibility: 'PUBLIC' | 'UNLISTED' | 'PRIVATE', accessMode: 'OPEN' | 'PASSWORD' | 'LINK_ONLY' | 'ALLOWED_USERS') =>
      publishedText({ name: 'Rover', visibility, accessMode } as OwnerRobot);
    expect(text('PUBLIC', 'OPEN')).toBe('Rover is public.');
    expect(text('PUBLIC', 'PASSWORD')).toBe('Rover is public. Visitors need the password.');
    expect(text('UNLISTED', 'LINK_ONLY')).toBe('People with the invite link can enter Rover.');
    expect(text('UNLISTED', 'ALLOWED_USERS')).toBe('Only you and the people you added can enter Rover.');
    expect(text('PRIVATE', 'PASSWORD')).toBe('Rover is private. Only you can enter.');
  });
});

describe('robot form', () => {
  it('sends an emptied description so it is really removed', () => {
    const form = { ...formFromRobot(robot), description: '  ' };
    expect(updateFromForm(form, robot, 0)).toHaveProperty('description', '');
  });

  it('keeps every saved setting when nothing was changed', () => {
    const form = formFromRobot(robot);
    expect(form).toMatchObject({ turnSeconds: '60', driving: true, onlyCamera: '', pictures: {}, tags: 'rover, claw' });
    expect(updateFromForm(form, robot, 0)).toEqual({
      name: 'Test Robot',
      slug: 'test-robot',
      description: 'Old text',
      visibility: 'PUBLIC',
      accessMode: 'OPEN',
      queueMode: QueueMode.FIRST_COME,
      maxTurnTime: 60_000,
      tags: ['rover', 'claw'],
      acl: { video: 'ALL', control: 'ALL', chat: 'DISABLED', chatPauseSec: 30 },
      // Older robots have a limit that no longer has a field.
      stream: { targetBitrateKbps: null },
    });
  });

  it('sends the picture of each camera and which camera is on', () => {
    const form = { ...formFromRobot(robot), onlyCamera: 'rear', pictures: { rear: 'SHARP' as const } };
    const stream = {
      targetBitrateKbps: null,
      sendCameras: 'ONE' as const,
      activeCameraId: 'rear',
      pictures: { rear: 'SHARP' as const },
      efficiencyMode: true,
    };
    expect(updateFromForm(form, robot, 0).stream).toEqual(stream);

    const saved = createRobotManaged({ metadata: { stream } });
    expect(formFromRobot(saved)).toMatchObject({ onlyCamera: 'rear', pictures: { rear: 'SHARP' } });
    expect(updateFromForm(formFromRobot(saved), saved, 0).stream).toEqual({});
    const all = updateFromForm({ ...formFromRobot(saved), onlyCamera: '' }, saved, 0);
    expect(all.stream).toMatchObject({ sendCameras: 'ALL', pictures: { rear: 'SHARP' } });
  });

  it('has the efficiency mode on until the owner turns it off', () => {
    expect(formFromRobot(robot).efficiencyMode).toBe(true);
    const { stream } = updateFromForm({ ...formFromRobot(robot), efficiencyMode: false }, robot, 0);
    expect(stream).toMatchObject({ efficiencyMode: false });
    const saved = createRobotManaged({ metadata: { stream: { efficiencyMode: false } } });
    expect(formFromRobot(saved).efficiencyMode).toBe(false);
    expect(updateFromForm(formFromRobot(saved), saved, 0).stream).toEqual({});
  });

  it('turns driving off and on', () => {
    const off = updateFromForm({ ...formFromRobot(robot), driving: false }, robot, 0);
    expect(off.acl?.control).toBe('DISABLED');

    const parked = createRobotManaged({ metadata: { access: { control: 'DISABLED' } } });
    const on = updateFromForm({ ...formFromRobot(parked), driving: true }, parked, 0);
    expect(on.acl?.control).toBe('AUTHENTICATED');
  });

  it.each([
    ['PUBLIC', 'OPEN', 'EVERYONE'],
    ['UNLISTED', 'OPEN', 'LINK'],
    ['UNLISTED', 'LINK_ONLY', 'LINK'],
    ['PUBLIC', 'PASSWORD', 'PASSWORD'],
    ['UNLISTED', 'ALLOWED_USERS', 'PEOPLE'],
    ['PRIVATE', 'OPEN', 'PEOPLE'],
  ] as const)('shows %s/%s as %s and saves it unchanged', (visibility, accessMode, choice) => {
    const saved = createRobotManaged({
      visibility: RobotVisibility[visibility],
      accessMode: RobotAccessMode[accessMode],
    });
    expect(entryChoice(saved)).toBe(choice);
    expect(updateFromForm(formFromRobot(saved), saved, 3)).toMatchObject({ visibility, accessMode });
  });

  it('keeps a robot fully private until people were added', () => {
    expect(entryFields('PEOPLE', 0)).toEqual({ visibility: 'PRIVATE', accessMode: 'OPEN' });
    expect(entryFields('PEOPLE', 1)).toEqual({ visibility: 'UNLISTED', accessMode: 'ALLOWED_USERS' });
    expect(entryFields('LINK', 0)).toEqual({ visibility: 'UNLISTED', accessMode: 'LINK_ONLY' });
    expect(entryFields('EVERYONE', 0)).toEqual({ visibility: 'PUBLIC', accessMode: 'OPEN' });
  });

  it('needs a password only when there is none yet', () => {
    const form = { ...formFromRobot(robot), entry: 'PASSWORD' as const };
    expect(validateForm(form, robot)).toEqual({ password: 'Enter a password.' });
    expect(validateForm({ ...form, password: 'abc' }, robot)).toEqual({
      password: 'Use at least 4 characters.',
    });
    expect(updateFromForm({ ...form, password: 'secret' }, robot, 0)).toMatchObject({
      visibility: 'PUBLIC',
      accessMode: 'PASSWORD',
      accessPassword: 'secret',
    });
    const locked = createRobotManaged({ accessMode: RobotAccessMode.PASSWORD });
    expect(validateForm(formFromRobot(locked), locked)).toEqual({});
  });

  it('checks the name, address and turn length', () => {
    const form = { ...formFromRobot(robot), name: ' ', slug: '', turnSeconds: '5' };
    expect(validateForm(form, robot)).toEqual({
      name: 'Enter a name.',
      slug: 'Enter a web address.',
      turnSeconds: 'Enter 10 to 300 seconds.',
    });
  });

  it('finds the form field for an API field', () => {
    expect(formFieldFromApi('maxTurnTime')).toBe('turnSeconds');
    expect(formFieldFromApi('acl.chatPauseSec')).toBe('chatPause');
    expect(formFieldFromApi('accessPassword')).toBe('password');
    expect(formFieldFromApi('stream.pictures.front')).toBe('pictures');
    expect(formFieldFromApi('stream.sendCameras')).toBe('onlyCamera');
    expect(formFieldFromApi('tags.0')).toBe('tags');
    expect(formFieldFromApi('unknown')).toBeNull();
    expect(formFieldFromApi(null)).toBeNull();
  });

  it('names missing steps, states and room links in plain words', () => {
    expect(missingStepsText(['emergencyStopTested', 'camera'])).toBe(
      'Not public yet. Still missing: camera, emergency stop.',
    );
    expect(statusLabel({ status: robot.status })).toBe('Online');
    expect(statusLabel({ status: robot.status, takenOffline: true })).toBe('Taken offline by staff');
    expect(roomHref(robot)).toBe('/robot/owner/test-robot');
    expect(roomHref({ ...robot, accessMode: RobotAccessMode.LINK_ONLY, inviteCode: 'a b' })).toBe(
      '/robot/owner/test-robot?invite=a%20b',
    );
  });
});
