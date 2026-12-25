import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RobotStatus, RobotVisibility } from '@botparty/shared';
import { createRobotManaged, createRobotPublic } from '@/test/robot-fixtures';
import OwnRobots from './own-robots';

const mocks = vi.hoisted(() => ({ getMyRobots: vi.fn(), getInvitedRobots: vi.fn(), removeAllowedUser: vi.fn() }));
vi.mock('@/lib/store', () => ({ useAuth: () => ({ userId: 'user-1' }) }));
vi.mock('@/lib/api', () => ({ api: { robots: mocks } }));

const robots = [
  createRobotManaged({ id: '1', name: 'Hidden Rover', visibility: RobotVisibility.PRIVATE }),
  createRobotManaged({ id: '2', name: 'Linked', visibility: RobotVisibility.UNLISTED, status: RobotStatus.OFFLINE }),
  createRobotManaged({ id: '3', name: 'Open Rover' }),
];

describe('OwnRobots', () => {
  beforeEach(() => {
    mocks.getInvitedRobots.mockReset().mockResolvedValue([]);
    mocks.getMyRobots.mockReset().mockResolvedValue(robots);
  });

  it('lists robots only their owner sees and says so', async () => {
    render(<OwnRobots shown={['3']} q="" tag="" />);
    expect(await screen.findByRole('link', { name: /Hidden Rover.*Private, live/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Linked.*Only with the link, offline/ })).toBeInTheDocument();
    expect(screen.queryByText('Open Rover')).not.toBeInTheDocument();
  });

  it('follows the search', async () => {
    render(<OwnRobots shown={[]} q="hidden" tag="" />);
    expect(await screen.findByText('Hidden Rover')).toBeInTheDocument();
    expect(screen.queryByText('Linked')).not.toBeInTheDocument();
  });

  it('lists robots of others this person was invited to', async () => {
    mocks.getInvitedRobots.mockResolvedValue([createRobotPublic({ id: '9', name: 'Garden Crawler' })]);
    render(<OwnRobots shown={[]} q="" tag="" />);
    expect(await screen.findByRole('link', { name: /Garden Crawler.*by Owner.*Invited, live/ })).toBeInTheDocument();

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.removeAllowedUser.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Leave Garden Crawler' }));
    await waitFor(() => expect(screen.queryByText('Garden Crawler')).not.toBeInTheDocument());
    expect(mocks.removeAllowedUser).toHaveBeenCalledWith('9', 'user-1');
  });

  it('still shows one list when the other cannot be loaded', async () => {
    mocks.getInvitedRobots.mockRejectedValue(new Error('offline'));
    render(<OwnRobots shown={[]} q="" tag="" />);
    expect(await screen.findByText('Hidden Rover')).toBeInTheDocument();
    expect(screen.queryByText('Shared with you')).not.toBeInTheDocument();
  });
});
