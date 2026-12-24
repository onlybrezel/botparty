import type { Metadata } from 'next';
import { ArenaLoader } from '@/components/arena/arena-loader';

export const metadata: Metadata = {
  title: 'Robot football',
  description: 'Three against three on a workbench. Take over a robot and play in your browser.',
  alternates: { canonical: '/arena' },
};

export default function ArenaPage() {
  return <ArenaLoader />;
}
