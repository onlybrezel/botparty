import { act, render, screen } from '@testing-library/react';
import { fadeAway } from './fade-away';

const Panel = ({ open }: { open: boolean }) => (
  <div>
    {open ? <div ref={fadeAway} id="panel" role="dialog"><p className="animate-panel">Panel</p></div> : null}
    <p>After</p>
  </div>
);

describe('fadeAway', () => {
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    vi.unstubAllGlobals();
  });

  it('keeps a closed panel in its place until it has faded, out of reach', async () => {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    HTMLElement.prototype.animate = vi.fn(() => ({ finished }) as unknown as Animation);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { rerender } = render(<Panel open />);
    rerender(<Panel open={false} />);
    await act(async () => {});
    const panel = screen.getByText('Panel').parentElement!;
    expect(panel.nextSibling).toHaveTextContent('After');
    expect(panel).toHaveAttribute('aria-hidden', 'true');
    expect(panel).not.toHaveAttribute('role');
    expect(panel).not.toHaveAttribute('id');
    expect(panel.style.animation).toBe('none');
    expect(screen.getByText('Panel').style.animation).toBe('none');
    await act(async () => finish());
    expect(screen.queryByText('Panel')).not.toBeInTheDocument();
  });

  it('removes it at once for people who want less motion', async () => {
    HTMLElement.prototype.animate = vi.fn();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { rerender } = render(<Panel open />);
    rerender(<Panel open={false} />);
    await act(async () => {});
    expect(screen.queryByText('Panel')).not.toBeInTheDocument();
  });
});
