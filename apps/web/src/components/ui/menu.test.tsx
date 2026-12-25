import { fireEvent, render, screen } from '@testing-library/react';
import { Menu } from './menu';

const items = (onSelect = vi.fn()) => [
  { label: 'First', onSelect },
  { label: 'Second', disabled: true, onSelect },
  { label: 'Third', onSelect },
];

describe('Menu', () => {
  it('moves through the entries with the arrow keys and leaves out disabled ones', () => {
    render(<Menu label="More" items={items()} />);
    const button = screen.getByRole('button', { name: 'More' });
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? button, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'Third' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? button, { key: 'ArrowDown' });
    expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? button, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes after a choice and after a click outside', () => {
    const onSelect = vi.fn();
    render(<Menu label="More" items={items(onSelect)} />);
    const button = screen.getByRole('button', { name: 'More' });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Third' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
