import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { newCameraId } from './advanced-tab';
import { ControlsTab } from './controls-tab';

const controls = vi.hoisted(() => ({
  getAllControls: vi.fn(),
  createControl: vi.fn(),
  updateControl: vi.fn(),
  deleteControl: vi.fn(),
  reorderControls: vi.fn(),
}));
const request = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: { controls, request } }));

const forward = {
  id: 'a', label: 'Forward', command: 'forward', hotKey: 'w', icon: null, cooldownMs: 200,
  costCredits: 0, access: 'QUEUE_TURN', position: 0, color: null, isEnabled: true,
};
const back = { ...forward, id: 'b', label: 'Back', command: 'back', hotKey: 's', position: 1 };

const labels = () => screen.getAllByRole('listitem').map((item) => within(item).getAllByText(/Forward|Back/)[0]?.textContent);

describe('ControlsTab', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    controls.getAllControls.mockResolvedValue([back, forward]);
  });

  it('adds a button with text, command and key only', async () => {
    controls.createControl.mockResolvedValue({ ...forward, id: 'c', label: 'Horn', command: 'horn', position: 2 });
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add button' }));
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save button' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the text on the button.');

    fireEvent.change(screen.getByLabelText('Text'), { target: { value: 'Horn' } });
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'horn' } });
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'h' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save button' }));

    expect(await screen.findByText('Horn')).toBeInTheDocument();
    expect(controls.createControl).toHaveBeenCalledWith('robot-1', {
      label: 'Horn', command: 'horn', hotKey: 'h', icon: '', cooldownMs: 200, costCredits: 0, access: 'QUEUE_TURN',
    });
  });

  it('does not give one key to two buttons', async () => {
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Back/ }));
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'W' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save button' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The key W is already used by Forward.');
    expect(controls.updateControl).not.toHaveBeenCalled();
  });

  it('shows From and To only for a slider', async () => {
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Forward/ }));
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'slider' } });
    expect(screen.getByLabelText('From')).toHaveValue(-100);
    expect(screen.getByLabelText('To')).toHaveValue(100);
  });

  it('shows the message from the server and keeps the editor open', async () => {
    controls.updateControl.mockRejectedValue(new Error('This command is already used.'));
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Forward/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save button' }));
    expect(await screen.findByText('This command is already used.')).toBeInTheDocument();
    expect(screen.getByLabelText('Text')).toHaveValue('Forward');
  });

  it('puts the order back when moving fails', async () => {
    controls.reorderControls.mockRejectedValue(new Error('Offline'));
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move Back up' }));
    expect(labels()).toEqual(['Back', 'Forward']);
    expect(controls.reorderControls).toHaveBeenCalledWith('robot-1', [
      { id: 'b', position: 0 },
      { id: 'a', position: 1 },
    ]);
    await waitFor(() => expect(labels()).toEqual(['Forward', 'Back']));
  });

  it('keeps the keyboard on the moved button', async () => {
    controls.reorderControls.mockResolvedValue(undefined);
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Move Forward down' }));
    // Forward is last now, so only its way up is left.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Forward up' })).toHaveFocus());
    expect(labels()).toEqual(['Back', 'Forward']);
  });

  it('shows a hidden button again from its editor', async () => {
    controls.getAllControls.mockResolvedValue([forward, { ...back, isEnabled: false }]);
    controls.updateControl.mockResolvedValue(back);
    render(<ControlsTab robotId="robot-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Back, Hidden/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show in the room' }));
    expect(controls.updateControl).toHaveBeenCalledWith('b', { isEnabled: true });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Show in the room' })).not.toBeInTheDocument());
  });

  it('deletes a button after asking', async () => {
    controls.deleteControl.mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ControlsTab robotId="robot-1" />);
    expect(await screen.findByRole('button', { name: /^Edit Back/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Edit Back/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(controls.deleteControl).toHaveBeenCalledWith('b'));
    expect(labels()).toEqual(['Forward']);
  });

  it('copies the buttons of another robot that are not here yet', async () => {
    const horn = { ...forward, id: 'z', label: 'Horn', command: 'horn', position: 2 };
    controls.getAllControls.mockImplementation((id: string) =>
      Promise.resolve(id === 'robot-1' ? [forward, back] : [{ ...forward, id: 'y' }, horn]),
    );
    request.mockResolvedValue([forward, back, horn]);
    render(<ControlsTab robotId="robot-1" others={[{ id: 'robot-2', name: 'Two' }, { id: 'robot-3', name: 'Three' }]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy from another robot' }));
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Copy buttons from'), { target: { value: 'robot-2' } });
    expect(await screen.findByText('1 button will be added. 1 already here.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Horn')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/controls/robot/robot-1/copy', {
      method: 'POST',
      body: '{"fromRobotId":"robot-2"}',
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copy from another robot' })).toHaveFocus());
  });

  it('offers no copying to the owner of a single robot', async () => {
    render(<ControlsTab robotId="robot-1" />);
    await screen.findByRole('button', { name: 'Add button' });
    expect(screen.queryByRole('button', { name: 'Copy from another robot' })).not.toBeInTheDocument();
  });
});

describe('newCameraId', () => {
  it('makes a free id from the name', () => {
    expect(newCameraId('Rear view!', [])).toBe('rear-view');
    expect(newCameraId('Rear view', ['rear-view', 'rear-view-2', null])).toBe('rear-view-3');
    expect(newCameraId('Kamera ü', [])).toBe('kamera');
    expect(newCameraId('***', ['camera'])).toBe('camera-2');
  });
});
