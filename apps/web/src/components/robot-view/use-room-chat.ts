'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { api } from '@/lib/api';
import { pushToast } from '@/lib/toast';
import {
  getErrorMessage,
  loadStoredChatMessages,
  mergeChatMessages,
  saveStoredChatMessages,
} from './robot-view-state.helpers';
import { getOrCreateGuestSessionId, type ChatMsg } from './types';

const NOT_SENT_AFTER_MS = 5000;

export function useRoomChat({
  robotId,
  viewerId,
  viewerName,
  roomAccessToken,
  wsRef,
}: {
  robotId: string;
  viewerId: string;
  viewerName: string;
  roomAccessToken: string | null;
  wsRef: RefObject<WebSocket | null>;
}) {
  const [messages, setMessages] = useState<ChatMsg[]>(() => loadStoredChatMessages(robotId));
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [historyCursorId, setHistoryCursorId] = useState<string | null>(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldStickRef = useRef(true);

  const onScroll = useCallback(() => {
    const box = scrollRef.current;
    // A hidden chat has no height and would always count as scrolled up.
    if (!box || box.clientHeight === 0) return;
    shouldStickRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  }, []);

  const scrollToEnd = useCallback(() => {
    if (shouldStickRef.current) scrollRef.current?.scrollTo?.({ top: scrollRef.current.scrollHeight });
  }, []);

  useLayoutEffect(scrollToEnd, [messages, scrollToEnd]);

  useEffect(() => {
    const timer = window.setTimeout(() => saveStoredChatMessages(robotId, messages), 1000);
    return () => window.clearTimeout(timer);
  }, [messages, robotId]);

  const hasUnconfirmed = messages.some((message) => message.delivery === 'sending');
  useEffect(() => {
    if (!hasUnconfirmed) return;
    const interval = window.setInterval(() => {
      const limit = Date.now() - NOT_SENT_AFTER_MS;
      setMessages((current) =>
        current.some((message) => message.delivery === 'sending' && message.timestamp < limit)
          ? current.map((message) =>
              message.delivery === 'sending' && message.timestamp < limit
                ? { ...message, delivery: 'failed' }
                : message,
            )
          : current,
      );
    }, 1000);
    return () => window.clearInterval(interval);
  }, [hasUnconfirmed]);

  /** Returns false when there is no connection, so the text stays in the field. */
  const send = useCallback(
    (text: string) => {
      const content = text.trim();
      const socket = wsRef.current;
      if (!content || socket?.readyState !== WebSocket.OPEN) return false;
      const clientMessageId = crypto.randomUUID();
      shouldStickRef.current = true;
      setMessages((current) =>
        mergeChatMessages(current, [
          {
            userId: viewerId,
            username: viewerName,
            content,
            timestamp: Date.now(),
            clientMessageId,
            delivery: 'sending',
          },
        ]),
      );
      socket.send(
        JSON.stringify({ event: 'chat:message', data: { robotId, content, clientMessageId } }),
      );
      return true;
    },
    [robotId, viewerId, viewerName, wsRef],
  );

  /** Also from the browser, where the next save may never happen when the page is left now. */
  const removeFrom = useCallback(
    (isRemoved: (message: ChatMsg) => boolean) => {
      const others = (entries: ChatMsg[]) => entries.filter((message) => !isRemoved(message));
      setMessages(others);
      saveStoredChatMessages(robotId, others(loadStoredChatMessages(robotId)));
    },
    [robotId],
  );

  const loadOlder = async () => {
    if (historyLoading || !historyHasMore) return;
    const before = historyCursor ?? messages.find((message) => !message.isSystem)?.timestamp;
    if (before === undefined) {
      setHistoryHasMore(false);
      return;
    }

    const previousHeight = scrollRef.current?.scrollHeight ?? 0;
    shouldStickRef.current = false;
    setHistoryLoading(true);
    try {
      const page = await api.robots.getRobotChatHistory(robotId, {
        before,
        ...(historyCursorId ? { beforeId: historyCursorId } : {}),
        limit: 50,
        ...(roomAccessToken ? { roomAccessToken } : {}),
        guestSessionId: getOrCreateGuestSessionId(),
      });
      setMessages((current) => mergeChatMessages(current, page.messages));
      setHistoryCursor(page.nextCursor);
      setHistoryCursorId(page.nextCursorId ?? null);
      setHistoryHasMore(page.hasMore);
      requestAnimationFrame(() => {
        const box = scrollRef.current;
        if (box) box.scrollTop = box.scrollHeight - previousHeight;
      });
    } catch (error) {
      pushToast(getErrorMessage(error, 'Older messages could not be loaded.'), 'error', 2200);
    } finally {
      setHistoryLoading(false);
    }
  };

  return {
    messages,
    setMessages,
    setHistoryCursor,
    setHistoryHasMore,
    historyHasMore,
    historyLoading,
    scrollRef,
    scrollToEnd,
    onScroll,
    send,
    removeFrom,
    loadOlder,
  };
}
