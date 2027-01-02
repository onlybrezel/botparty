'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { RobotPublic } from '@botparty/shared';
import { RobotPicture } from '@/components/robot-picture';
import { ShareButton } from '@/components/share-button';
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
import { RoomViewers } from './room-viewers';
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
  // Only for phones held sideways: there the video fills the screen and the chat opens next to it.
  const [chatOpen, setChatOpen] = useState(false);
  const [openMessage, setOpenMessage] = useState<ChatMsg | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [donateOpen, setDonateOpen] = useState(false);
  const entered = state.room.access === 'open';
  const stage = useRoomStage(entered);
  const { overlay } = stage;
  const sideways = overlay && !stage.isFullscreen;
  const chatBeside = sideways && chatOpen;
  useWindowHeight();

  const here = canonicalRobotPath(robot);
  const query = typeof window === 'undefined' ? '' : window.location.search;
  const hrefWithQuery = (drive: boolean, mode?: 'register') => {
    const params = new URLSearchParams(query);
    params.delete('drive');
    if (drive) params.set('drive', '1');
    const text = params.toString();
    return loginPath(text ? `${here}?${text}` : here, mode);
  };

  const { scrollToEnd } = state.chat;
  useEffect(() => {
    if (!overlay || chatBeside) scrollToEnd();
  }, [chatBeside, overlay, scrollToEnd]);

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

  // In fullscreen Esc only leaves the fullscreen.
  const { hint, ...statusWithoutHint } = state.status;
  const statusLine = (
    <RoomStatusLine
      status={hint && !overlay ? state.status : statusWithoutHint}
      busy={state.busyAction}
      signInHref={hrefWithQuery(true)}
      registerHref={hrefWithQuery(true, 'register')}
      turnMs={robot.maxTurnTime}
      compact={overlay}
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

  // Next to the name on large screens, below the chat on phones.
  const actions = (
    <>
      {robot.visibility !== 'PRIVATE' && robot.accessMode === 'OPEN' && (
        <ShareButton title={robot.name} path={canonicalRobotPath(robot)} label="Invite friends" className="h-11" />
      )}
      {state.isOwner && (
        <Link
          href={`/dashboard?robot=${robot.id}`}
          prefetch={false}
          className={buttonVariants({ variant: 'secondary', className: 'h-11' })}
        >
          Edit robot
        </Link>
      )}
    </>
  );

  const steering = state.isDriver && state.controlsLoaded;
  const locked = state.isOnline && !entered;
  const { extraButtonControls, sliderControls, xyControls } = state.widgets;
  const hasOwnButtons = extraButtonControls.length + sliderControls.length + xyControls.length > 0;

  // The second camera and the stats keep clear of the status, the own buttons and the chat button.
  let stageClass =
    'order-2 bg-[var(--background)] max-lg:z-30 max-lg:[@media(min-height:30rem)]:sticky max-lg:top-0';
  if (chatBeside) {
    stageClass =
      'fixed inset-y-0 left-0 right-72 z-[60] bg-black [--stream-stats-top:5.25rem] [--own-buttons-top:max(7.75rem,calc((100vw-18rem)*0.1875+1rem))]';
  } else if (overlay) {
    stageClass = `fixed inset-0 z-[60] bg-black [--stream-stats-top:5.25rem] max-sm:[--stream-stats-top:7.5rem] max-sm:[--second-camera-top:7.5rem] max-sm:portrait:[--own-buttons-top:calc(8.5rem+19vw)] max-sm:landscape:[--own-buttons-top:5.25rem] ${
      sideways ? 'sm:[--own-buttons-top:3.75rem]' : ''
    } ${hasOwnButtons ? 'landscape:[--second-camera-right:14.5rem] sm:[--second-camera-right:14.5rem]' : sideways ? 'sm:[--second-camera-right:5.5rem]' : ''}`;
  }

  return (
    <>
      {/* On phones everything is one column that fills the screen. The order classes sort it. */}
      <div
        className={`flex min-h-[min(100svh,var(--window-height,100svh))] flex-col ${
          entered ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_20rem]' : 'lg:block'
        }`}
      >
        <div className="max-lg:contents lg:px-7">
          {/* On large screens the video is only as wide as the height for it and the controls allows. */}
          <div className="max-lg:contents lg:mx-auto lg:max-w-[max(30rem,calc((100svh-22.5rem)*16/9))]">
            <div className="order-1 px-4 lg:px-0">
              <RoomHeader
                robot={robot}
                isOnline={state.isOnline}
                watching={state.viewers.length}
                recording={state.recording}
                actions={actions}
              />
            </div>
            {/* Video, arrows, time and Stop stay on screen while the own buttons and the chat scroll.
                A finger that holds an arrow must not select the text next to it. */}
            <div
              ref={stage.stageRef}
              className={`${stageClass} ${state.isDriver ? 'select-none' : ''}`}
            >
              <div
                className={
                  overlay
                    ? 'absolute inset-0'
                    : `relative aspect-video w-full overflow-hidden bg-black lg:rounded-[10px] ${
                        locked ? 'max-lg:landscape:max-h-[70svh]' : 'max-lg:landscape:max-h-[45svh]'
                      }`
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
                {locked && (
                  <>
                    <RobotPicture
                      src={robot.thumbnailUrl}
                      name={robot.name}
                      className="absolute inset-0 h-full w-full opacity-40"
                    />
                    <div className="absolute inset-0 flex items-center justify-center p-3">
                      <div className="w-full max-w-sm rounded-lg bg-[var(--card)] px-4 py-3">
                        {statusLine}
                        {state.room.access === 'password' && (
                          <RoomPassword
                            error={state.room.error}
                            loading={state.room.loading}
                            onSubmit={(password) => void state.room.submitPassword(password)}
                          />
                        )}
                      </div>
                    </div>
                  </>
                )}
                {!locked && (state.videoText !== null || !state.video.credentials) && (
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
                    className={buttonVariants({
                      variant: 'secondary',
                      className: 'absolute right-3 top-3 z-20 h-11',
                    })}
                  >
                    Exit fullscreen
                  </button>
                )}
              </div>

              {overlay ? (
                <>
                  <div
                    className={`absolute left-2 top-2 z-20 rounded-lg bg-[var(--card)] px-3 py-1.5 sm:max-w-[calc(100%-min(33.4%,18rem)-var(--second-camera-right,0.5rem)-1.25rem)] ${
                      sideways && !chatOpen ? 'max-sm:right-[5.5rem]' : 'max-sm:right-2'
                    }`}
                  >
                    {statusLine}
                  </div>
                  <OverlayControls state={state} />
                  {sideways && !chatOpen && (
                    <button
                      type="button"
                      onClick={() => setChatOpen(true)}
                      className={buttonVariants({
                        variant: 'secondary',
                        className: 'absolute right-2 top-2 z-20 h-11',
                      })}
                    >
                      Chat
                    </button>
                  )}
                </>
              ) : locked ? null : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-4 py-3 sm:flex-nowrap sm:gap-x-7 lg:px-0 lg:pb-0 lg:pt-5">
                  {steering && (
                    <div className="empty:hidden max-sm:order-2">
                      <Arrows state={state} />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 max-sm:order-1 max-sm:basis-full">
                    {statusLine}
                    {state.recording && (
                      <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                        This session is recorded.
                      </p>
                    )}
                  </div>
                  <StopButton
                    state={state}
                    className={`max-sm:order-3 max-sm:min-w-0 max-sm:flex-1 max-sm:px-1 sm:h-[114px] sm:w-32 sm:shrink-0 ${
                      steering
                        ? 'max-sm:h-[134px] max-[359px]:px-0 max-[359px]:text-xs'
                        : 'max-sm:h-14'
                    }`}
                  />
                </div>
              )}
            </div>

            {!overlay && (
              <div className="order-4 px-4 pb-4 pt-1 empty:hidden lg:px-0 lg:pb-0 lg:pt-3">
                <ExtraButtons state={state} />
              </div>
            )}

            {queue && (
              <div className="order-7 border-t border-[var(--border)] px-4 py-4 empty:hidden lg:hidden">
                {queue}
              </div>
            )}

            <div className="order-8 space-y-3 border-t border-[var(--border)] px-4 py-5 lg:mt-6 lg:px-0">
              <RoomAbout robot={robot} />
              {state.isOwner && !robot.description && (
                <p className="text-[15px] text-[var(--muted-foreground)]">
                  No description yet. Say what your robot is and what people can do with it.
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex gap-2 empty:hidden lg:hidden">{actions}</div>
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
              <div className="empty:hidden lg:hidden">
                <RoomViewers viewers={state.viewers} viewerId={state.viewerId} />
              </div>
              {recordingEnabled && state.isAdmin && (
                <RoomRecording
                  robotId={robot.id}
                  robotStatus={state.robotStatus}
                  accessToken={state.accessToken}
                />
              )}
            </div>
          </div>
        </div>

        {entered && (
          <aside
            className={
              chatBeside
                ? 'fixed inset-y-0 right-0 z-[60] w-72 bg-[var(--background)]'
                : 'relative order-6 min-h-36 flex-1 lg:order-none lg:min-h-0 lg:border-l lg:border-[var(--border)]'
            }
          >
            {/* Fills the space that is left and scrolls inside, instead of making the page longer. */}
            <div className="flex flex-col px-4 py-3 max-lg:absolute max-lg:inset-0 lg:sticky lg:top-[61px] lg:h-[calc(100svh-61px)] lg:gap-4 lg:px-[18px] lg:py-5">
              {chatBeside && (
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  className={buttonVariants({
                    variant: 'secondary',
                    className: 'mb-2 h-11 shrink-0 self-end',
                  })}
                >
                  Hide chat
                </button>
              )}
              {queue && <div className="empty:hidden max-lg:hidden">{queue}</div>}
              <div className="empty:hidden max-lg:hidden">
                <RoomViewers viewers={state.viewers} viewerId={state.viewerId} />
              </div>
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
                onOpenUser={(message) =>
                  state.canModerate ? setOpenMessage(message) : reportMessage(message)
                }
                userAction={state.canModerate ? 'Options for' : 'Report'}
              />
            </div>
          </aside>
        )}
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
    </>
  );
}
