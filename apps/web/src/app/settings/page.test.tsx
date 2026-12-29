import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastStack } from '@/components/ui/toast-stack';
import { useAuth } from '@/lib/store';
import SettingsPage from './page';

const mocks = vi.hoisted(() => ({
  deleteMe: vi.fn(),
  updateMe: vi.fn(),
  changePassword: vi.fn(),
  updatePreferences: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/lib/api', () => ({
  ApiError: class extends Error {},
  api: {
    setToken: vi.fn(),
    users: {
      getMe: () => Promise.resolve({ displayName: 'Viewer', avatarUrl: null }),
      deleteMe: mocks.deleteMe,
      updateMe: mocks.updateMe,
    },
    auth: { changePassword: mocks.changePassword },
    notifications: { preferences: () => new Promise(() => undefined), updatePreferences: mocks.updatePreferences },
    analytics: { consent: () => new Promise(() => undefined) },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.deleteMe.mockResolvedValue(undefined);
  mocks.changePassword.mockResolvedValue({});
  useAuth.setState({ accessToken: 'token', username: 'viewer', userId: 'user-1', hasHydrated: true });
});

test('deletes the account only with the password', async () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete account?' });
  const confirm = Array.from(dialog.querySelectorAll('button')).find((entry) => entry.textContent === 'Delete account')!;
  expect(confirm).toBeDisabled();
  mocks.deleteMe.mockRejectedValueOnce(new Error('Password is wrong.'));
  fireEvent.change(dialog.querySelector('input')!, { target: { value: 'nope' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(dialog).toHaveTextContent('Password is wrong.'));
  fireEvent.change(dialog.querySelector('input')!, { target: { value: 'my-password' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.deleteMe).toHaveBeenCalledWith('my-password'));
  await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/'));
});

test('changes the password and shows no payment mail switch while payments are off', async () => {
  render(<SettingsPage />);
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password' } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'new-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
  await waitFor(() => expect(mocks.changePassword).toHaveBeenCalledWith('old-password', 'new-password'));
  expect(screen.queryByLabelText(/payments/i)).not.toBeInTheDocument();
});

test('keeps the other notifications when queue messages are turned off', () => {
  render(<SettingsPage />);
  fireEvent.click(screen.getByLabelText('My place in line changes'));
  expect(mocks.updatePreferences).not.toHaveBeenCalled();
});

test('keeps the name when saving fails, so it can be tried again', async () => {
  render(
    <>
      <SettingsPage />
      <ToastStack />
    </>,
  );
  const name = await screen.findByLabelText('Name');
  await waitFor(() => expect(name).toHaveValue('Viewer'));
  fireEvent.change(name, { target: { value: 'New name' } });
  mocks.updateMe.mockRejectedValueOnce(new Error('The profile service is not available.'));
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The profile service is not available.');
  expect(name).toHaveValue('New name');

  mocks.updateMe.mockResolvedValueOnce({ displayName: 'New name', role: 'USER' });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  expect(await screen.findByText('Profile updated.')).toBeInTheDocument();
  expect(mocks.updateMe).toHaveBeenLastCalledWith({ displayName: 'New name' });
});
