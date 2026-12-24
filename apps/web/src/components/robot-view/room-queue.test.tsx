import { fireEvent, render, screen } from '@testing-library/react';
import { RoomQueue } from './room-queue';

const waiting = [
  { userId: 'u2', username: 'beta', position: 2, votes: 4 },
  { userId: 'me', username: 'myself', position: 3, votes: 1 },
];
const turn = { userId: 'u1', username: 'alpha' };

describe('RoomQueue', () => {
  it('lists who drives and who is next', () => {
    render(
      <RoomQueue waiting={waiting} turn={turn} viewerId="me" canVote={false} votingForUserId={null} onVote={vi.fn()} />,
    );
    expect(screen.getByLabelText('Line')).toHaveTextContent('Driving now: alphaNext in line1.beta2.You');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers votes only for other waiting people', () => {
    const onVote = vi.fn();
    render(
      <RoomQueue waiting={waiting} turn={turn} viewerId="me" canVote votingForUserId={null} onVote={onVote} />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Vote for beta' }));
    expect(onVote).toHaveBeenCalledWith('u2');
    expect(screen.getByText('4 votes')).toBeInTheDocument();
  });
});
