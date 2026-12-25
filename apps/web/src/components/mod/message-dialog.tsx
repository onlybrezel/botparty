'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { readError } from '@/lib/api/owner';
import { pushToast } from '@/lib/toast';

const MAX_LENGTH = 500;

export function MessageDialog({
  title,
  send,
  onClose,
}: {
  title: string;
  send: (text: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await send(text.trim());
      pushToast('Message sent.', 'success');
      onClose();
    } catch (failure) {
      setError(readError(failure, 'Could not send the message.').message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={title}
      description="Arrives as a notification from the moderators. Replies are not possible."
      onClose={onClose}
    >
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <div className="space-y-2">
          <div className="flex justify-between gap-4">
            <Label htmlFor="staff-message">Message</Label>
            <span className="text-sm tabular-nums text-[var(--muted-foreground)]">
              {text.length}/{MAX_LENGTH}
            </span>
          </div>
          <textarea
            id="staff-message"
            rows={5}
            maxLength={MAX_LENGTH}
            className="w-full rounded-lg border border-[var(--control-border)] bg-[var(--card)] px-3 py-2 text-base sm:text-[15px]"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !text.trim()}>
            Send message
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
