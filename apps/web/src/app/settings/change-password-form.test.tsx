import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/store';
import { ChangePasswordForm } from './change-password-form';

it('stays signed in with the new token after changing the password', async () => {
  useAuth.setState({ accessToken: 'old-token' });
  const change = vi.spyOn(api.auth, 'changePassword').mockResolvedValue({
    accessToken: 'new-token',
    user: { id: 'me', username: 'max', displayName: null, role: 'USER' },
  } as Awaited<ReturnType<typeof api.auth.changePassword>>);

  render(<ChangePasswordForm />);
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password' } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));

  await waitFor(() => expect(useAuth.getState().accessToken).toBe('new-token'));
  expect(change).toHaveBeenCalledWith('old-password', 'new-password');
});
