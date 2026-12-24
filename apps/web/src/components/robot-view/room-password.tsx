import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function RoomPassword({
  error,
  loading,
  onSubmit,
}: {
  error: string | null;
  loading: boolean;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState('');
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (password.trim()) onSubmit(password.trim());
      }}
    >
      <Input
        type="password"
        aria-label="Room password"
        placeholder="Password"
        autoComplete="off"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className="h-11 min-w-0 max-w-xs flex-1"
      />
      <Button type="submit" disabled={loading || !password.trim()} className="h-11">
        Enter
      </Button>
      {error && (
        <p role="alert" className="w-full text-sm text-red-400">
          {error}
        </p>
      )}
    </form>
  );
}
