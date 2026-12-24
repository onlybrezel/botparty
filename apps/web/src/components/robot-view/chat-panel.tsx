import Link from 'next/link';
import { useState, type RefObject } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ChatMsg } from './types';

type Props = {
  messages: ChatMsg[];
  viewerId: string;
  /** Shown instead of the text field. Null when the visitor can write, empty when the status line already says why not. */
  closedText: string | null;
  signInHref: string | null;
  hasOlderMessages: boolean;
  historyLoading: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onLoadOlder: () => void;
  onSend: (text: string) => boolean;
  onOpenUser: (message: ChatMsg) => void;
  /** Name of the button next to a message, followed by the person. */
  userAction: string;
};

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function RobotChatPanel({
  messages,
  viewerId,
  closedText,
  signInHref,
  hasOlderMessages,
  historyLoading,
  scrollRef,
  onScroll,
  onLoadOlder,
  onSend,
  onOpenUser,
  userAction,
}: Props) {
  const [text, setText] = useState('');

  return (
    <section
      aria-label="Chat"
      className="flex min-h-0 flex-1 flex-col rounded-xl border border-[var(--border)] bg-[var(--card)] p-3"
    >
      <div
        ref={scrollRef}
        role="log"
        aria-label="Messages"
        tabIndex={0}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto text-sm"
      >
        <div className="flex min-h-full flex-col justify-end gap-1">
          {(hasOlderMessages || historyLoading) && (
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={historyLoading}
              className="w-full rounded-lg text-xs font-medium text-[var(--muted-foreground)] transition hover:text-[var(--foreground)] disabled:opacity-60"
            >
              {historyLoading ? 'Loading…' : 'Show older messages'}
            </button>
          )}
          {messages.map((message) =>
            message.isSystem ? (
              <p
                key={`system-${message.timestamp}-${message.content}`}
                className="py-1 text-xs text-[var(--muted-foreground)]"
              >
                {message.content}
              </p>
            ) : (
              <div
                key={message.clientMessageId ?? `${message.userId}-${message.timestamp}-${message.content}`}
                className="flex items-start gap-1"
              >
                <p className="min-w-0 flex-1 whitespace-pre-wrap break-words py-1">
                  <span className="font-semibold text-[var(--link)]">
                    {message.userId === viewerId ? 'You' : message.username}
                  </span>{' '}
                  <time
                    dateTime={new Date(message.timestamp).toISOString()}
                    className="text-xs text-[var(--muted-foreground)]"
                  >
                    {formatTime(message.timestamp)}
                  </time>
                  <br />
                  {message.content}
                  {message.delivery === 'failed' && (
                    <span className="block text-xs font-medium text-red-400">Not sent</span>
                  )}
                </p>
                {message.userId !== viewerId && (
                  <button
                    type="button"
                    aria-label={`${userAction} ${message.username}`}
                    title={`${userAction} ${message.username}`}
                    onClick={() => onOpenUser(message)}
                    className="inline-flex w-8 flex-shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                )}
              </div>
            ),
          )}
          {messages.length === 0 && (
            <p className="py-2 text-sm text-[var(--muted-foreground)]">No messages yet.</p>
          )}
        </div>
      </div>

      {closedText === '' ? null : closedText !== null ? (
        <p className="mt-2 flex min-h-11 items-center text-sm text-[var(--muted-foreground)]">
          {signInHref ? (
            <Link href={signInHref} prefetch={false} className="font-medium text-[var(--link)] underline">
              {closedText}
            </Link>
          ) : (
            closedText
          )}
        </p>
      ) : (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (onSend(text)) setText('');
          }}
        >
          <Input
            aria-label="Message"
            placeholder="Write a message"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={300}
            autoComplete="off"
            className="h-11 min-w-0 flex-1 scroll-mb-24 text-base sm:text-sm"
          />
          <Button type="submit" className="h-11" disabled={!text.trim()}>
            Send
          </Button>
        </form>
      )}
    </section>
  );
}
