import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { RobotPicture } from './robot-picture';

it('shows the initial when there is no picture or it cannot be loaded', () => {
  const { container, rerender } = render(<RobotPicture src="/broken.png" name="rover" className="h-4" />);
  const image = container.querySelector('img');
  expect(image).toHaveAttribute('src', '/broken.png');
  if (image) fireEvent.error(image);
  expect(screen.getByText('R')).toHaveClass('h-4');
  rerender(<RobotPicture src={null} name="" />);
  expect(screen.getByText('R')).toBeInTheDocument();
});
