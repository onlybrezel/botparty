import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import type { OwnerRobot } from '@/lib/api/owner';
import { ConnectRobot } from './connect-robot';
import { phoneLink } from './phone-code';

const robot = { id: 'robot-1', name: 'Rover' } as OwnerRobot;
const phoneCode = { name: 'QR code for the BotParty Robot app' };

test('the code for a phone opens the robot app with server and connection code', () => {
  expect(phoneLink('https://botparty.live', 'a+b/c=')).toBe(
    'botparty-robot://connect?server=https%3A%2F%2Fbotparty.live&code=a%2Bb%2Fc%3D',
  );
});

test('a phone can scan the connection code only while it is shown', async () => {
  const { rerender } = render(<ConnectRobot robot={robot} code="secret" onCode={() => undefined} />);
  expect(await screen.findByRole('img', phoneCode)).toBeVisible();
  rerender(<ConnectRobot robot={robot} code={null} onCode={() => undefined} />);
  expect(screen.queryByRole('img', phoneCode)).toBeNull();
});
