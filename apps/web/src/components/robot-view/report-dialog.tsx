import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { getErrorMessage } from './robot-view-state.helpers';

const REASONS = ['Dangerous', 'Sexual content', 'Hate or harassment', 'Spam', 'Something else'];

export type ReportTarget = {
  name: string;
  robotId: string;
  userId?: string;
  /** The chat message this is about. */
  message?: string;
};

export function ReportDialog({ target, onClose }: { target: ReportTarget; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setSending(true);
    setError(null);
    const text = [target.message ? `${target.name}: "${target.message}"` : '', details.trim()]
      .filter(Boolean)
      .join('\n')
      .slice(0, 1000);
    try {
      await api.robots.report({
        robotId: target.robotId,
        ...(target.userId ? { userId: target.userId } : {}),
        reason,
        ...(text ? { details: text } : {}),
      });
      setSent(true);
    } catch (caught) {
      setError(getErrorMessage(caught, "That didn't work. Try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open title={`Report ${target.name}`} onClose={onClose}>
      {sent ? (
        <>
          <p role="status" className="text-sm">
            Thank you. We will look at it.
          </p>
          <Button type="button" className="mt-4 h-11" onClick={onClose}>
            Close
          </Button>
        </>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset>
            <legend className="text-sm font-medium">What is wrong?</legend>
            {REASONS.map((entry) => (
              <label key={entry} className="flex min-h-11 items-center gap-3 text-sm">
                <input
                  type="radio"
                  name="reason"
                  required
                  value={entry}
                  checked={reason === entry}
                  onChange={() => setReason(entry)}
                  className="h-4 w-4 accent-[var(--primary)]"
                />
                {entry}
              </label>
            ))}
          </fieldset>
          <label className="block text-sm font-medium">
            Details (optional)
            <textarea
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              maxLength={500}
              rows={3}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-normal"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" className="h-11" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-11" disabled={sending || !reason}>
              Send report
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
