import { createRef, type ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { RobotChatPanel } from './chat-panel';
import type { ChatMsg } from './types';

const message: ChatMsg = { userId: 'user-1', username: 'alpha', content: 'hello world', timestamp: 1000 };

function renderPanel(props: Partial<ComponentProps<typeof RobotChatPanel>> = {}) {
  return render(
    <RobotChatPanel
      messages={[message]}
      viewerId="viewer-1"
      closedText={null}
      signInHref={null}
      hasOlderMessages={false}
      historyLoading={false}
      scrollRef={createRef()}
      onScroll={vi.fn()}
      onLoadOlder={vi.fn()}
      onSend={() => true}
      onOpenUser={vi.fn()}
      userAction="Report"
      {...props}
    />,
  );
}

describe('RobotChatPanel', () => {
  it('clears the field only after the message was handed over', () => {
    const onSend = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderPanel({ onSend });
    const input = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(input, { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(input).toHaveValue('hi');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenLastCalledWith('hi');
    expect(input).toHaveValue('');
  });

  it('marks a message that was not sent', () => {
    renderPanel({ messages: [{ ...message, userId: 'viewer-1', delivery: 'failed' }] });
    expect(screen.getByText('Not sent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Report/ })).not.toBeInTheDocument();
  });

  it('opens the options of another person and older messages', () => {
    const onOpenUser = vi.fn();
    const onLoadOlder = vi.fn();
    renderPanel({ onOpenUser, onLoadOlder, hasOlderMessages: true });
    fireEvent.click(screen.getByRole('button', { name: 'Report alpha' }));
    expect(onOpenUser).toHaveBeenCalledWith(message);
    fireEvent.click(screen.getByRole('button', { name: 'Show older messages' }));
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it('shows a sign-in link instead of the field', () => {
    renderPanel({ closedText: 'Sign in to chat', signInHref: '/login?next=%2F' });
    expect(screen.getByRole('link', { name: 'Sign in to chat' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('does not execute HTML/script payloads coming from chat content', () => {
    const { container } = renderPanel({
      messages: [
        {
          ...message,
          content: '<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script>',
        },
      ],
    });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect('__pwned' in window).toBe(false);
    expect(screen.getByText(/<img src=x onerror/)).toBeInTheDocument();
  });
});
