import { fireEvent, render, screen } from '@testing-library/react';
import { RobotPicture } from './robot-picture';

describe('RobotPicture', () => {
  it('shows the first letter without a picture and when the picture does not load', () => {
    const { container, rerender } = render(<RobotPicture src={null} name="mars rover" className="h-4" />);
    expect(screen.getByText('M')).toHaveClass('h-4');
    expect(screen.getByText('M')).not.toHaveClass('h-full');

    rerender(<RobotPicture src="/gone.webp" name="mars rover" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('M')).toBeInTheDocument();

    rerender(<RobotPicture src="/new.webp" name="mars rover" />);
    expect(container.querySelector('img')).toHaveAttribute('src', '/new.webp');
  });

  it('shows a letter for a robot without a name', () => {
    render(<RobotPicture src={null} name="" />);
    expect(screen.getByText('R')).toBeInTheDocument();
  });
});
