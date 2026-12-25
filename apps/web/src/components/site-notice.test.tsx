import { fireEvent, render, screen } from '@testing-library/react';
import { SiteNotice } from './site-notice';

const path = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => path.current }));

describe('SiteNotice', () => {
  it('closes for this text and shows a new one', () => {
    path.current = '/';
    const view = render(<SiteNotice text="Maintenance tonight." mark="aaa" />);
    fireEvent.click(screen.getByRole('button', { name: 'Close notice' }));
    expect(view.container).toBeEmptyDOMElement();
    expect(document.cookie).toContain('bp_notice=aaa');
    view.rerender(<SiteNotice text="Back again." mark="bbb" />);
    expect(screen.getByText('Back again.')).toBeInTheDocument();
  });

  it.each(['/robot/olivia/rover', '/embed/olivia/rover', '/arena'])('stays away from %s', (current) => {
    path.current = current;
    const { container } = render(<SiteNotice text="Maintenance tonight." mark="aaa" />);
    expect(container).toBeEmptyDOMElement();
  });
});
