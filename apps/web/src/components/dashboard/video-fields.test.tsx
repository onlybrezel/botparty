import { fireEvent, render, screen } from '@testing-library/react';
import type { RobotCameraReport } from '@botparty/shared';
import { createRobotManaged } from '@/test/robot-fixtures';
import { formFromRobot, type RobotForm } from './robot-form';
import { cameraProblem, VideoFields } from './video-fields';

const front: RobotCameraReport = {
  id: 'front', label: 'Front', state: 'live', width: 1280, height: 720, targetFps: 30, fps: 29.8, damagedPercent: 0,
};
const rear: RobotCameraReport = { ...front, id: 'rear', label: 'Rear' };

function show(cameras: RobotCameraReport[] | undefined, changes: Partial<RobotForm> = {}) {
  const onChange = vi.fn();
  const form = { ...formFromRobot(createRobotManaged()), ...changes };
  const telemetry = cameras ? { cameras } : {};
  render(<VideoFields form={form} errors={{}} onChange={onChange} telemetry={telemetry} />);
  return onChange;
}

describe('video settings', () => {
  it('names what is wrong and what helps', () => {
    expect(cameraProblem(front, 2, 40)).toBeNull();
    expect(cameraProblem({ ...front, fps: 8, damagedPercent: 50 }, 2, 40)).toMatch(/50 of 100.*only one camera/);
    expect(cameraProblem({ ...front, damagedPercent: 50 }, 1, 40)).toMatch(/another cable/);
    expect(cameraProblem({ ...front, fps: 16.6 }, 2, 40)).toMatch(/dim light/);
    expect(cameraProblem({ ...front, fps: 16.6 }, 2, 93)).toMatch(/93% busy/);
    expect(cameraProblem({ ...front, state: 'error' }, 2, 40)).toMatch(/No picture/);
    expect(cameraProblem({ ...front, state: 'error', error: 'It is not plugged in.' }, 2, 40)).toBe(
      'No picture. It is not plugged in.',
    );
    const unknownLoss = { ...front, fps: 16.6, damagedPercent: undefined };
    expect(cameraProblem(unknownLoss, 2, 40)).toMatch(/dim light.*share one USB/);
    expect(cameraProblem(unknownLoss, 1, 40)).not.toMatch(/USB/);
    expect(cameraProblem({ id: 'front', label: 'Front', state: 'live' }, 2, 40)).toBeNull();
  });

  it('chooses the picture of one camera and explains the cost', () => {
    const onChange = show([front, rear], { pictures: { rear: 'SHARP' } });
    expect(screen.getByLabelText('Picture from Rear')).toHaveAccessibleDescription(/0\.3 seconds later/);
    fireEvent.change(screen.getByLabelText('Picture from Front'), { target: { value: 'SMOOTH' } });
    expect(onChange).toHaveBeenCalledWith({ pictures: { rear: 'SHARP', front: 'SMOOTH' } });
    fireEvent.change(screen.getByLabelText('Picture from Rear'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith({ pictures: {} });
    fireEvent.change(screen.getByLabelText('Cameras'), { target: { value: 'rear' } });
    expect(onChange).toHaveBeenLastCalledWith({ onlyCamera: 'rear' });
  });

  it('explains a camera that rests', () => {
    show([{ ...front, state: 'off', fps: undefined, paused: true }]);
    expect(screen.getByText(/nobody is watching/)).toBeInTheDocument();
  });

  it('turns the efficiency mode off', () => {
    const onChange = show([front]);
    const box = screen.getByRole('checkbox', { name: 'Efficiency mode' });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription(/one minute after the last viewer/);
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith({ efficiencyMode: false });
  });

  it('warns before two large pictures are saved', () => {
    show([front, rear], { pictures: { front: 'SHARP', rear: 'BALANCED' } });
    expect(screen.getByRole('status')).toHaveTextContent(/do not fit through one USB connection/);
  });

  it('shows only the camera that is sent', () => {
    // Alone, a large picture is fine.
    show([front, rear], { onlyCamera: 'rear', pictures: { front: 'SHARP', rear: 'SHARP' } });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByLabelText('Cameras')).toHaveAccessibleDescription(/cannot switch/);
    expect(screen.queryByLabelText('Picture from Front')).toBeNull();
  });

  it('asks only for the picture when there is one camera', () => {
    show([front], { pictures: { front: 'SHARP' } });
    expect(screen.getAllByRole('combobox')).toEqual([screen.getByLabelText('Picture')]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('has one choice for each of four cameras', () => {
    const arm = { ...front, id: 'arm', label: 'Arm' };
    const top = { ...front, id: 'top', label: 'Top' };
    const onChange = show([front, rear, arm, top], { pictures: { front: 'SHARP', rear: 'SMOOTH' } });
    expect(screen.getAllByLabelText(/^Picture from/)).toHaveLength(4);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(screen.getByLabelText('Picture from Top'), { target: { value: 'DATA_SAVER' } });
    expect(onChange).toHaveBeenCalledWith({ pictures: { front: 'SHARP', rear: 'SMOOTH', top: 'DATA_SAVER' } });
  });

  it('lets the owner leave a camera that no longer exists', () => {
    const onChange = show([front], { onlyCamera: 'old' });
    expect(screen.getByLabelText('Cameras')).toHaveValue('old');
    expect(screen.getByLabelText('Picture')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Cameras'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith({ onlyCamera: '' });
  });

  it('asks for an update when the robot does not report its cameras', () => {
    show(undefined);
    expect(screen.getByText(/Update the robot/)).toBeInTheDocument();
  });
});
