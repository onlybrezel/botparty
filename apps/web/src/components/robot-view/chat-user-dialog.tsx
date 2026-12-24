import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import type { ChatMsg } from './types';

type Action = 'TIMEOUT' | 'BAN' | 'UNBAN';

export function ChatUserDialog({
  message,
  busy,
  onModerate,
  onReport,
  onClose,
}: {
  message: ChatMsg;
  busy: boolean;
  onModerate: (userId: string, action: Action) => Promise<boolean>;
  onReport: () => void;
  onClose: () => void;
}) {
  const [confirmBan, setConfirmBan] = useState(false);
  const run = async (action: Action) => {
    if (await onModerate(message.userId, action)) onClose();
  };

  if (confirmBan) {
    return (
      <Dialog
        open
        title={`Ban ${message.username}?`}
        description="They can no longer watch, chat or drive in this room."
        onClose={onClose}
      >
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-11" onClick={() => setConfirmBan(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="h-11"
            disabled={busy}
            onClick={() => void run('BAN')}
          >
            Ban
          </Button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open title={message.username} onClose={onClose}>
      <div className="grid gap-2">
        <Button type="button" variant="secondary" className="h-11" onClick={onReport}>
          Report
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="h-11"
          disabled={busy}
          onClick={() => void run('TIMEOUT')}
        >
          Time out for 5 minutes
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="h-11"
          disabled={busy}
          onClick={() => void run('UNBAN')}
        >
          Lift ban or timeout
        </Button>
        <Button type="button" variant="destructive" className="h-11" onClick={() => setConfirmBan(true)}>
          Ban…
        </Button>
      </div>
    </Dialog>
  );
}
