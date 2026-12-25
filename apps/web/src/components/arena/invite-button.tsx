import { ShareButton } from '@/components/share-button';

/** The link leads into the same match. */
export function InviteButton({ match }: { match: number | null }) {
  return (
    <ShareButton
      title="Robot football"
      path={`/arena${match === null ? '' : `?match=${match}`}`}
      label="Invite friends"
      className="h-12 px-4"
    />
  );
}
