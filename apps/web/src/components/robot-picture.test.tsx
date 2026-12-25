import { fireEvent, render, screen } from '@testing-library/react';
import { RobotPicture } from './robot-picture';

describe('RobotPicture', () => {
  it('shows the first letter without a picture and when the picture does not load', () => {
    const { rerender } = render(<RobotPicture src={null} name="mars rover" />);
    expect(screen.getByText('M')).toBeInTheDocument();

    rerender(<RobotPicture src="/gone.webp" name="mars rover" />);
    fireEvent.error(screen.getByRole('img', { name: 'mars rover' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('M')).toBeInTheDocument();

    rerender(<RobotPicture src="/new.webp" name="mars rover" />);
    expect(screen.getByRole('img', { name: 'mars rover' })).toHaveAttribute('src', '/new.webp');
  });
});
