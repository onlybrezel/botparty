import { getSite } from '@/lib/site';
import { LoginForm } from './login-form';

export default async function LoginPage() {
  const site = await getSite();
  return <LoginForm registrationOpen={site?.registrationOpen !== false} />;
}
