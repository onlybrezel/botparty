import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as schemas from '@botparty/shared/schemas/auth';
import { ApiError } from '@/lib/api';
import { readRememberedNextPath } from '@/lib/next-path';
import { LoginForm } from './login-form';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), login: vi.fn(), register: vi.fn(), setToken: vi.fn(), storeLogin: vi.fn(), router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock('./auth-schemas', () => ({ loadAuthSchemas: mocks.load }));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/lib/store', () => ({ useAuth: () => ({ login: mocks.storeLogin }) }));
vi.mock('@/lib/api', () => ({
  api: { auth: { login: mocks.login, register: mocks.register }, setToken: mocks.setToken },
  ApiError: class extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/login');
  mocks.load.mockResolvedValue(schemas);
  mocks.login.mockResolvedValue({ accessToken: 'token', user: {
    id: 'user', username: 'viewer', displayName: 'Viewer', role: 'USER',
  } });
});

function fillLogin(email = 'viewer@example.com') {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'valid-password' } });
}

function submit() {
  fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
}

test('loads no validation on mount; keyboard focus loads the original schemas', async () => {
  render(<LoginForm registrationOpen />);
  expect(mocks.load).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  fireEvent.focus(screen.getByLabelText('Email'));
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
  fillLogin();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled());
});

test('autofill changes trigger loading; concurrent submits wait and send only one validated request', async () => {
  let ready!: (value: typeof schemas) => void;
  mocks.load.mockReturnValue(new Promise<typeof schemas>((resolve) => { ready = resolve; }));
  render(<LoginForm registrationOpen />);
  fillLogin();
  submit();
  submit();
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  expect(mocks.load).toHaveBeenCalledTimes(1);
  expect(mocks.login).not.toHaveBeenCalled();
  await act(async () => { ready(schemas); });
  await waitFor(() => expect(mocks.login).toHaveBeenCalledTimes(1));
  expect(mocks.login).toHaveBeenCalledWith({ email: 'viewer@example.com', password: 'valid-password' });
  expect(mocks.router.push).toHaveBeenCalledWith('/');
});

test('loading failure sends nothing, displays a retry, and recovers without dropping validation', async () => {
  mocks.load.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(schemas);
  render(<LoginForm registrationOpen />);
  fillLogin('invalid');
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('form could not be loaded');
  expect(mocks.login).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument());
  submit();
  await waitFor(() => expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true'));
  expect(mocks.login).not.toHaveBeenCalled();
  fillLogin();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled());
  submit();
  await waitFor(() => expect(mocks.login).toHaveBeenCalledTimes(1));
});

test('registration cannot submit without valid username, password and legal consent', async () => {
  render(<LoginForm registrationOpen />);
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  fillLogin();
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: '!' } });
  submit();
  await waitFor(() => expect(screen.getByLabelText('Username')).toHaveAttribute('aria-invalid', 'true'));
  expect(mocks.register).not.toHaveBeenCalled();
  expect(mocks.login).not.toHaveBeenCalled();
});

test('valid registration fields still cannot bypass missing legal consent by submitting the form', async () => {
  render(<LoginForm registrationOpen />);
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  fillLogin();
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'viewer' } });
  await waitFor(() => expect(mocks.load).toHaveBeenCalled());
  submit();
  await act(async () => { await Promise.resolve(); });
  expect(mocks.register).not.toHaveBeenCalled();
  expect(mocks.login).not.toHaveBeenCalled();
});

test('goes back to the robot after signing in, but never to another site', async () => {
  window.history.replaceState(null, '', '/login?next=%2Frobot%2Folivia%2Frover%3Fdrive%3D1');
  const view = render(<LoginForm registrationOpen />);
  fillLogin();
  submit();
  await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/robot/olivia/rover?drive=1'));
  view.unmount();

  window.history.replaceState(null, '', '/login?next=%2F%2Fevil.test');
  render(<LoginForm registrationOpen />);
  fillLogin();
  submit();
  await waitFor(() => expect(mocks.router.push).toHaveBeenLastCalledWith('/'));
});

test('an unconfirmed email keeps the robot for after the confirmation', async () => {
  window.history.replaceState(null, '', '/login?next=%2Frobot%2Folivia%2Frover%3Fdrive%3D1');
  const TestError = ApiError as unknown as new (message: string, status: number) => Error;
  mocks.login.mockRejectedValue(new TestError('Email address not verified.', 403));
  render(<LoginForm registrationOpen />);
  fillLogin();
  submit();
  await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/verify-email?email=viewer%40example.com&confirm=1'));
  expect(readRememberedNextPath()).toBe('/robot/olivia/rover?drive=1');
});

test('other errors show the message from the server and keep the address', async () => {
  const TestError = ApiError as unknown as new (message: string, status: number) => Error;
  mocks.login.mockRejectedValue(new TestError('Too many attempts. Try again in one minute.', 429));
  render(<LoginForm registrationOpen />);
  fillLogin();
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again in one minute.');
  expect(screen.getByLabelText('Email')).toHaveValue('viewer@example.com');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
});

test('wrong credentials show one plain message', async () => {
  const TestError = ApiError as unknown as new (message: string, status: number) => Error;
  mocks.login.mockRejectedValue(new TestError('Invalid credentials', 401));
  render(<LoginForm registrationOpen />);
  fillLogin();
  submit();
  expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is wrong.');
});

test('closed registration shows no fields, signing in still works', async () => {
  window.history.replaceState(null, '', '/login?mode=register');
  render(<LoginForm registrationOpen={false} />);
  expect(await screen.findByText('New accounts are not possible at the moment.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  fillLogin();
  submit();
  await waitFor(() => expect(mocks.login).toHaveBeenCalledTimes(1));
});
