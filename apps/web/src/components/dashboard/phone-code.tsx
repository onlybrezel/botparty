'use client';

import { encode } from 'uqr';

/** Opens the BotParty Robot app with the code filled in. The app knows exactly this format. */
export const phoneLink = (server: string, code: string) =>
  `botparty-robot://connect?server=${encodeURIComponent(server)}&code=${encodeURIComponent(code)}`;

export default function PhoneCode({ code }: { code: string }) {
  const { data, size } = encode(phoneLink(window.location.origin, code), { border: 3 });
  const dark = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : [])));
  return (
    <svg
      role="img"
      aria-label="QR code for the BotParty Robot app"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="w-48 rounded-lg bg-white"
    >
      <path d={dark.join('')} fill="#000" />
    </svg>
  );
}
