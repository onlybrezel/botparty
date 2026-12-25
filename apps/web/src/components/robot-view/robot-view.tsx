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
import { Arrows, ExtraButtons, OverlayControls, StopButton } from './room-controls';
import { RoomHeader } from './room-header';
import { RoomPassword } from './room-password';
import { RoomQueue } from './room-queue';
import { RoomRecording } from './room-recording';
import type { RoomAction } from './room-status';
import { RoomStatusLine } from './room-status-line';
import type { ChatMsg } from './types';
import { useRobotViewState } from './use-robot-view-state';
import { useRoomStage } from './use-room-stage';
import { useWindowHeight } from './use-window-height';

const LiveKitPlayer = dynamic(
  () => import('@/components/livekit-player').then((module) => module.LiveKitPlayer),
  { ssr: false },
);

export default function RobotView({ robot }: { robot: RobotPublic }) {
  const router = useRouter();
  const state = useRobotViewState(robot);
  // Only for phones held sideways: there the video covers the chat.
  const [chatInFront, setChatInFront] = useState(false);
  const [openMessage, setOpenMessage] = useState<ChatMsg | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [donateOpen, setDonateOpen] = useState(false);
  const stage = useRoomStage(!chatInFront && state.room.access === 'open');
  const { overlay } = stage;
  useWindowHeight();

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
    if (!overlay) scrollToEnd();
  }, [overlay, scrollToEnd]);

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
      turnMs={robot.maxTurnTime}
      onNotify={state.canAskToNotify ? state.askForNotifications : undefined}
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

  const steering = state.isDriver && state.controlsLoaded;
  const chatSwitch = stage.isLandscape && !stage.isFullscreen && state.room.access === 'open' && (
    <button
      type="button"
      onClick={() => setChatInFront(!chatInFront)}
      className={buttonVariants({
        variant: 'secondary',
        className: `h-11 ${overlay ? 'fixed right-2 top-2 z-[61]' : 'shrink-0'}`,
      })}
    >
      {chatInFront ? 'Drive' : 'Chat'}
    </button>
  );

  return (
    <>
      {/* On phones everything is one column that fills the screen. The order classes sort it. */}
      <div className="flex min-h-[min(100svh,var(--window-height,100svh))] flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="max-lg:contents lg:px-7">
          {/* On large screens the video is only as wide as the height for it and the controls allows. */}
          <div className="max-lg:contents lg:mx-auto lg:max-w-[max(30rem,calc((100svh-17rem)*16/9))]">
            <div className="order-1 px-4 lg:px-0">
              <RoomHeader
                robot={robot}
                isOnline={state.isOnline}
                watching={state.viewers.length}
                recording={state.recording}
              >
                {overlay ? null : chatSwitch}
              </RoomHeader>
            </div>
            <div ref={stage.stageRef} className={overlay ? 'fixed inset-0 z-[60] bg-black' : 'max-lg:contents'}>
              <div
                className={
                  overlay
                    ? 'absolute inset-0'
                    : 'sticky top-0 z-30 order-2 aspect-video w-full shrink-0 overflow-hidden bg-black max-lg:landscape:max-h-[45svh] lg:relative lg:z-auto lg:rounded-[10px]'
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
                <div className="absolute left-2 top-2 z-20 min-w-64 max-w-[70%] rounded-lg bg-[var(--card)] px-3 py-1.5">
                  {statusLine}
                </div>
                <OverlayControls state={state} />
              </>
            ) : (
              <div className="max-lg:contents lg:mt-5 lg:flex lg:items-center lg:gap-7">
                <div className="max-lg:contents lg:order-2 lg:flex lg:min-w-0 lg:flex-1 lg:flex-wrap lg:items-center lg:gap-x-7 lg:gap-y-4">
                <div className="order-3 px-4 pt-3.5 lg:order-none lg:flex-1 lg:basis-52 lg:p-0">
                  {statusLine}
                  {state.recording && (
                    <p className="mt-1 text-sm text-[var(--muted-foreground)]">This session is recorded.</p>
                  )}
                  {state.room.access === 'password' && state.isOnline && (
                    <RoomPassword
                      error={state.room.error}
                      loading={state.room.loading}
                      onSubmit={(password) => void state.room.submitPassword(password)}
                    />
                  )}
                </div>
                <div className="order-4 px-4 pt-3 empty:hidden lg:order-none lg:max-w-64 lg:p-0 2xl:max-w-80">
                  <ExtraButtons state={state} />
                </div>
                </div>
                <div className="order-5 flex items-end justify-between gap-4 px-4 pb-4 pt-4 empty:hidden lg:contents">
                  {steering && (
                    <div className="lg:order-1">
                      <Arrows state={state} />
                    </div>
                  )}
                  <StopButton
                    state={state}
                    className={`lg:order-3 lg:h-[114px] lg:w-32 lg:shrink-0 ${steering ? 'h-[134px] w-32 max-w-[40%]' : 'h-14 w-full'}`}
                  />
                </div>
              </div>
            )}
          </div>

          {queue && <div className="order-7 border-t border-[var(--border)] px-4 py-4 empty:hidden lg:hidden">{queue}</div>}

          <div className="order-8 space-y-3 border-t border-[var(--border)] px-4 py-5 lg:mt-6 lg:px-0">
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
        </div>

        <aside className="relative order-6 min-h-36 flex-1 lg:order-none lg:min-h-0 lg:border-l lg:border-[var(--border)]">
          {/* Fills the space that is left and scrolls inside, instead of making the page longer. */}
          <div className="flex flex-col px-4 py-3 max-lg:absolute max-lg:inset-0 lg:sticky lg:top-0 lg:h-svh lg:gap-4 lg:px-[18px] lg:py-5">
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
          </div>
        </aside>
      </div>
      {overlay ? chatSwitch : null}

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
    </>
  );
}
