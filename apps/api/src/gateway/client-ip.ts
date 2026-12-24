import { BlockList, isIPv6 } from 'node:net';

const PRIVATE = new BlockList();
for (const [network, prefix] of [['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) {
  PRIVATE.addSubnet(network, prefix, 'ipv4');
}
PRIVATE.addAddress('::1', 'ipv6');
PRIVATE.addSubnet('fc00::', 7, 'ipv6');
PRIVATE.addSubnet('fe80::', 10, 'ipv6');

/** The address our own proxy saw. Entries further left can be made up by the sender. */
export function resolveClientIp(forwardedFor: string | undefined, remoteAddress: string | undefined): string {
  const addresses = [...(forwardedFor?.split(',') ?? []), remoteAddress ?? '']
    .map((address) => address.trim().replace(/^::ffff:/i, ''))
    .filter(Boolean);
  return (
    addresses.findLast((address) => !PRIVATE.check(address, isIPv6(address) ? 'ipv6' : 'ipv4'))
    ?? addresses[0]
    ?? 'unknown'
  );
}
