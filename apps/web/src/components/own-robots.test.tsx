import { render, screen, waitFor } from '@testing-library/react';
import { RobotStatus, RobotVisibility } from '@botparty/shared';
import { createRobotManaged } from '@/test/robot-fixtures';
import { OwnRobots } from './own-robots';

const mocks = vi.hoisted(() => ({ accessToken: 'token' as string | null, getMyRobots: vi.fn() }));
vi.mock('@/lib/store', () => ({ useAuth: () => ({ accessToken: mocks.accessToken, userId: 'owner-1' }) }));
vi.mock('@/lib/api', () => ({ api: { robots: { getMyRobots: mocks.getMyRobots } } }));

const robots = [
  createRobotManaged({ id: '1', name: 'Hidden Rover', visibility: RobotVisibility.PRIVATE }),
  createRobotManaged({ id: '2', name: 'Linked', visibility: RobotVisibility.UNLISTED, status: RobotStatus.OFFLINE }),
  createRobotManaged({ id: '3', name: 'Open Rover' }),
];

describe('OwnRobots', () => {
  beforeEach(() => {
    mocks.accessToken = 'token';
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

  it('asks nothing for guests', async () => {
    mocks.accessToken = null;
    const { container } = render(<OwnRobots shown={[]} q="" tag="" />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(mocks.getMyRobots).not.toHaveBeenCalled();
  });
});
