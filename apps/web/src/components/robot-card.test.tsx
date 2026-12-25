import type { AnchorHTMLAttributes } from 'react';
import { render, screen } from '@testing-library/react';
import { RobotAccessMode } from '@botparty/shared';
import { createRobotPublic } from '@/test/robot-fixtures';
import RobotCard from './robot-card';

vi.mock('next/link', () => ({
  default: ({ children, href, prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('RobotCard', () => {
  it('shows the picture, the viewers and only access limits that matter', () => {
    const robot = createRobotPublic({
      name: 'Mars Rover',
      slug: 'mars-rover',
      thumbnailUrl: '/api/v1/files/rover.webp',
      viewerCount: 42,
      owner: { id: 'user-1', username: 'julien', displayName: 'Julien', avatarUrl: null },
    });
    const { container, rerender } = render(<RobotCard robot={robot} />);

    expect(screen.getByText('Mars Rover')).toBeInTheDocument();
    expect(screen.getByText('42 watching')).toBeInTheDocument();
    expect(container.querySelector('img')).toHaveAttribute('src', '/api/v1/files/rover.webp');
    expect(screen.getByRole('link')).toHaveAttribute('href', '/robot/julien/mars-rover');
    expect(screen.queryByText(/queue|open room/i)).not.toBeInTheDocument();

    rerender(<RobotCard robot={{ ...robot, accessMode: RobotAccessMode.PASSWORD }} />);
    expect(screen.getByText('Password')).toBeInTheDocument();
  });
});
