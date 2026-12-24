'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { RobotPublic } from '@botparty/shared';
import { buttonVariants } from '@/components/ui/button';
import { loginPath } from '@/lib/next-path';
import { recordingEnabled, releaseFeatures } from '@/lib/release-features';
import { canonicalRobotPath } from '@/lib/robot-route';
import { RobotChatPanel } from './chat-panel';
import { ChatUserDialog } from './chat-user-dialog';
import { DonationDialog } from './donation-dialog';
import { ReportDialog, type ReportTarget } from './report-dialog';
import { RoomAbout } from './room-about';
import { RoomControls } from './room-controls';
import { RoomHeader } from './room-header';
import { RoomPassword } from './room-password';
import { RoomQueue } from './room-queue';
import { RoomRecording } from './room-recording';
import type { RoomAction } from './room-status';
import { RoomStatusLine } from './room-status-line';
import type { ChatMsg } from './types';
import { useRobotViewState } from './use-robot-view-state';
import { useRoomStage } from './use-room-stage';

const LiveKitPlayer = dynamic(
  () => import('@/components/livekit-player').then((module) => module.LiveKitPlayer),
  { ssr: false },
);

const CARD = 'rounded-xl border border-[var(--border)] bg-[var(--card)] p-4';

export default function RobotView({ robot }: { robot: RobotPublic }) {
  const router = useRouter();
  const state = useRobotViewState(robot);
  const [tab, setTab] = useState<'drive' | 'chat'>('drive');
  const [openMessage, setOpenMessage] = useState<ChatMsg | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [donateOpen, setDonateOpen] = useState(false);
  const stage = useRoomStage(tab === 'drive' && state.room.access === 'open');
  const { overlay } = stage;

  const here = canonicalRobotPath(robot);
  const query = typeof window === 'undefined' ? '' : window.location.search;
  const hrefWithQuery = (drive: boolean) => {
    const params = new URLSearchParams(query);
    params.delete('drive');
    if (drive) params.set('drive', '1');
    const text = params.toString();
    return loginPath(text ? `${here}?${text}` : here);
  };

  const { scrollToEnd } = state.chat;
  useEffect(() => {
    if (tab === 'chat') scrollToEnd();
  }, [scrollToEnd, tab]);

  const runAction = (action: Exclude<RoomAction, 'sign-in' | 'other-robots'>) => {
    if (action === 'join') void state.joinQueue();
    else if (action === 'reset') void state.resetEmergencyStop();
    else void state.leaveQueue();
  };

  const openReport = (target: ReportTarget) => {
    setOpenMessage(null);
    if (state.signedIn) setReport(target);
    else router.push(hrefWithQuery(false));
  };
  const reportMessage = (message: ChatMsg) =>
    openReport({
      name: message.username,
      robotId: robot.id,
      message: message.content,
      ...(message.userId.startsWith('guest:') ? {} : { userId: message.userId }),
    });

  let chatClosed: string | null = null;
  if (state.chatOff) chatClosed = 'Chat is turned off for this robot.';
  else if (!state.canChat) chatClosed = state.chatNeedsSignIn ? 'Sign in to chat' : '';

  const statusLine = (
    <RoomStatusLine
      status={state.status}
      busy={state.busyAction}
      signInHref={hrefWithQuery(true)}
      onAction={runAction}
    />
  );

  const queue = state.queueEnabled ? (
    <RoomQueue
      waiting={state.waiting}
      turn={state.turn}
      viewerId={state.viewerId}
      canVote={robot.queueMode === 'VOTING' && state.signedIn}
      votingForUserId={state.votingForUserId}
      onVote={(userId) => void state.voteFor(userId)}
    />
  ) : null;

  return (
    <div className="mx-auto flex min-h-[calc(100svh-3.5rem)] w-full max-w-7xl flex-col px-4 pb-4 pt-3 lg:block lg:min-h-0 lg:pb-6 lg:pt-5">
      <RoomHeader
        robot={robot}
        isOnline={state.isOnline}
        watching={state.viewers.length}
        recording={state.recording}
      />

      <div className="lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] lg:items-start lg:gap-5">
        <div className="max-lg:contents lg:min-w-0">
          {/* On phones the video stays in view while scrolling, so it must not sit inside a short box. */}
          <div
            ref={stage.stageRef}
            className={overlay ? 'fixed inset-0 z-[60] bg-black' : 'max-lg:contents'}
          >
            <div
              className={
                overlay
                  ? 'absolute inset-0'
                  : 'sticky top-14 z-30 -mx-4 aspect-video overflow-hidden bg-black sm:mx-0 sm:rounded-xl lg:relative lg:top-auto lg:z-auto'
              }
            >
              {state.video.credentials && !state.video.openElsewhere && (
                <LiveKitPlayer
                  key={state.video.credentials.id}
                  token={state.video.credentials.token}
                  livekitUrl={state.video.credentials.url}
                  streamConfig={robot.metadata?.stream}
                  volumeStorageKey={`botparty:robot:${robot.id}:stream-volume`}
                  onPlaying={state.video.onVideoPlaying}
                  onStreamStalled={state.video.retryVideo}
                  onOpenElsewhere={state.video.onOpenElsewhere}
                  isFullscreen={stage.isFullscreen}
                  onToggleFullscreen={stage.toggleFullscreen}
                />
              )}
              {(state.videoText !== null || !state.video.credentials) && (
                <div className="pointer-events-none absolute inset-0 z-[5] flex flex-col items-center justify-center gap-3 bg-black px-6 text-center text-sm text-zinc-200">
                  <p>{state.videoText ?? 'Loading video…'}</p>
                  {state.video.openElsewhere && (
                    <button
                      type="button"
                      onClick={state.video.playHere}
                      className={buttonVariants({ className: 'pointer-events-auto h-11' })}
                    >
                      Watch here
                    </button>
                  )}
                </div>
              )}
              {!state.isOnline && stage.isFullscreen && (
                <button
                  type="button"
                  onClick={stage.toggleFullscreen}
                  className={buttonVariants({ variant: 'secondary', className: 'absolute right-3 top-3 z-20 h-11' })}
                >
                  Exit fullscreen
                </button>
              )}
            </div>

            {overlay ? (
              <>
                <div className="absolute left-2 top-2 z-20 max-w-[70%] rounded-xl bg-[var(--card)]/90 px-3 py-1.5">
                  {statusLine}
                </div>
                <RoomControls state={state} overlay />
              </>
            ) : (
              <div className="mt-3 space-y-4">
                <div className={CARD}>
                  {statusLine}
                  {state.recording && (
                    <p className="mt-1 text-sm text-[var(--muted-foreground)]">REC · This session is recorded.</p>
                  )}
                  {state.room.access === 'password' && state.isOnline && (
                    <RoomPassword
                      error={state.room.error}
                      loading={state.room.loading}
                      onSubmit={(password) => void state.room.submitPassword(password)}
                    />
                  )}
                </div>
                <div className={tab === 'chat' ? 'max-lg:hidden' : ''}>
                  <RoomControls state={state} overlay={false} />
                </div>
              </div>
            )}
          </div>

          {queue && <div className={`mt-3 empty:hidden lg:hidden ${tab === 'chat' ? 'hidden' : ''}`}>{queue}</div>}

          <div className={`my-6 space-y-3 ${tab === 'chat' ? 'max-lg:hidden' : ''}`}>
            <RoomAbout robot={robot} />
            <div className="flex flex-wrap items-center gap-x-4">
              {!state.isOwner && (
                <button
                  type="button"
                  onClick={() => openReport({ name: robot.name, robotId: robot.id })}
                  className="text-sm text-[var(--muted-foreground)] underline hover:text-[var(--foreground)]"
                >
                  Report this robot
                </button>
              )}
              {releaseFeatures.donations && state.signedIn && (
                <button
                  type="button"
                  onClick={() => setDonateOpen(true)}
                  className="text-sm text-[var(--link)] underline"
                >
                  Donate
                </button>
              )}
            </div>
            {recordingEnabled && state.isAdmin && (
              <RoomRecording robotId={robot.id} robotStatus={state.robotStatus} accessToken={state.accessToken} />
            )}
          </div>
        </div>

        <aside
          className={`mb-4 mt-3 flex flex-col gap-3 lg:sticky lg:top-20 lg:my-0 lg:h-[calc(100svh-6.5rem)] lg:max-h-[46rem] ${
            tab === 'chat' ? 'h-[max(15rem,calc(100svh-56.25vw-22rem))]' : 'max-lg:hidden'
          }`}
        >
          {queue && <div className="empty:hidden max-lg:hidden">{queue}</div>}
          <RobotChatPanel
            messages={state.chat.messages}
            viewerId={state.viewerId}
            closedText={chatClosed}
            signInHref={state.chatNeedsSignIn ? hrefWithQuery(false) : null}
            hasOlderMessages={state.chat.historyHasMore}
            historyLoading={state.chat.historyLoading}
            scrollRef={state.chat.scrollRef}
            onScroll={state.chat.onScroll}
            onLoadOlder={() => void state.chat.loadOlder()}
            onSend={state.chat.send}
            onOpenUser={(message) => (state.canModerate ? setOpenMessage(message) : reportMessage(message))}
            userAction={state.canModerate ? 'Options for' : 'Report'}
          />
        </aside>
      </div>

      <div
        role="group"
        aria-label="View"
        className={`flex gap-1 rounded-xl border border-[var(--border)] bg-[var(--background)] p-1 shadow-lg lg:hidden ${
          overlay
            ? `fixed right-2 top-2 z-[61] ${stage.isFullscreen ? 'hidden' : ''}`
            : 'safe-bottom sticky z-40 mx-auto mt-auto w-56'
        }`}
      >
        {(['drive', 'chat'] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={tab === entry}
            onClick={() => setTab(entry)}
            className={`flex-1 rounded-lg px-4 text-sm font-semibold ${
              tab === entry ? 'bg-[var(--primary)] text-white' : 'text-[var(--foreground)]'
            }`}
          >
            {entry === 'drive' ? 'Drive' : 'Chat'}
          </button>
        ))}
      </div>

      {openMessage && (
        <ChatUserDialog
          message={openMessage}
          busy={state.moderatingUserId !== null}
          onModerate={state.moderateUser}
          onReport={() => reportMessage(openMessage)}
          onClose={() => setOpenMessage(null)}
        />
      )}
      {report && <ReportDialog target={report} onClose={() => setReport(null)} />}
      {releaseFeatures.donations && donateOpen && (
        <DonationDialog
          robotId={robot.id}
          robotName={robot.name}
          ownerName={robot.owner.displayName ?? robot.owner.username}
          onClose={() => setDonateOpen(false)}
        />
      )}
    </div>
  );
}
