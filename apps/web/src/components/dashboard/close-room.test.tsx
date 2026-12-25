import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RobotAccessMode } from '@botparty/shared';
import { createRobotManaged } from '@/test/robot-fixtures';
import { namesInRoom, useCloseRoom } from './close-room';

const mocks = vi.hoisted(() => ({ getPeopleInRoom: vi.fn(), keepPeopleInRoom: vi.fn() }));
vi.mock('@/lib/api/owner', () => ({ ownerApi: mocks, readError: () => ({ message: 'failed' }) }));

const robot = createRobotManaged({ name: 'Rover' });
const close = vi.fn();
const kept = vi.fn();

function Page({ forList = false, accessMode = robot.accessMode }) {
  const room = useCloseRoom({ ...robot, accessMode }, kept);
  return (
    <>
      <button onClick={() => void room.closeRoom(close, forList)}>Close</button>
      {room.dialog}
    </>
  );
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('closing a room', () => {
  beforeEach(() => vi.resetAllMocks());

  it('names the people in the room', () => {
    expect(namesInRoom({ people: ['anna'], guests: 0 })).toBe('anna');
    expect(namesInRoom({ people: ['anna', 'ben'], guests: 2 })).toBe('anna, ben and 2 guests');
    expect(namesInRoom({ people: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], guests: 0 })).toBe('a, b, c, d, e and 2 more');
  });

  it('closes an empty room, or one nobody can look into, without asking', async () => {
    mocks.getPeopleInRoom.mockResolvedValueOnce({ people: [], guests: 0 });
    render(<Page />);
    click('Close');
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    mocks.getPeopleInRoom.mockRejectedValueOnce(new Error('offline'));
    click('Close');
    await waitFor(() => expect(close).toHaveBeenCalledTimes(2));
  });

  it('asks first, and closes only after the answer', async () => {
    mocks.getPeopleInRoom.mockResolvedValue({ people: ['anna'], guests: 1 });
    render(<Page />);
    click('Close');
    expect(await screen.findByText('2 people are in the room: anna and 1 guest.')).toBeInTheDocument();
    click('Cancel');
    expect(close).not.toHaveBeenCalled();
    click('Close');
    await screen.findByRole('dialog');
    click('Remove everyone');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps the signed-in people', async () => {
    mocks.getPeopleInRoom.mockResolvedValue({ people: ['anna'], guests: 0 });
    mocks.keepPeopleInRoom.mockResolvedValue({ id: 'updated' });
    render(<Page />);
    click('Close');
    await screen.findByRole('dialog');
    click('Keep signed-in people');
    await waitFor(() => expect(kept).toHaveBeenCalledWith({ id: 'updated' }));
    expect(close).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers no list to guests or to people who are on it already', async () => {
    mocks.getPeopleInRoom.mockResolvedValueOnce({ people: [], guests: 2 });
    const { unmount } = render(<Page />);
    click('Close');
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Keep signed-in people' })).not.toBeInTheDocument();
    unmount();
    mocks.getPeopleInRoom.mockResolvedValueOnce({ people: ['anna'], guests: 0 });
    render(<Page accessMode={RobotAccessMode.ALLOWED_USERS} />);
    click('Close');
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Keep signed-in people' })).not.toBeInTheDocument();
  });
});
