import { chatQueryKeys } from '@/constants/queryKey';
import { invalidateChatRoomListAndDetails } from '@/lib/chatQueryCache';
import { getChatMessages } from '@/services/chatApi';

import type { ChatMessage, ChatMessagesResponse } from '@/types/chat';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';

/** 한 번에 채울 메시지 수와 최대 요청 횟수. 이보다 많이 밀렸으면 이력을 새로 불러온다. */
const SYNC_PAGE_SIZE = 100;
const SYNC_MAX_PAGES = 5;

type MessagesCache = InfiniteData<ChatMessagesResponse>;

/** 화면이 가진 가장 최근 messageId. 캐시가 없으면 null */
const findNewestMessageId = (
  cache: MessagesCache | undefined
): number | null => {
  const ids =
    cache?.pages.flatMap((page) =>
      page.data.messages.map((message) => message.messageId)
    ) ?? [];
  return ids.length > 0 ? Math.max(...ids) : null;
};

/** 놓친 메시지를 첫 페이지에 합친다. 그사이 소켓으로 온 메시지와 겹치면 한 번만 넣는다. */
const mergeMissedMessages = (
  queryClient: QueryClient,
  roomId: number,
  missed: ChatMessage[]
): void => {
  queryClient.setQueryData<MessagesCache>(
    chatQueryKeys.messages(roomId),
    (current) => {
      const firstPage = current?.pages[0];
      if (!current || !firstPage) {
        return current;
      }

      const existing = new Set(
        current.pages.flatMap((page) =>
          page.data.messages.map((message) => message.messageId)
        )
      );
      const added = missed.filter(
        (message) => !existing.has(message.messageId)
      );
      if (added.length === 0) {
        return current;
      }

      const messages = [...added, ...firstPage.data.messages].sort(
        (a, b) => b.messageId - a.messageId
      );
      return {
        ...current,
        pages: [
          { ...firstPage, data: { messages } },
          ...current.pages.slice(1),
        ],
      };
    }
  );
};

/** after 다음 메시지를 끝까지 받아 온다. 너무 많이 밀렸으면 null */
const fetchMissedMessages = async (
  roomId: number,
  after: number
): Promise<ChatMessage[] | null> => {
  const missed: ChatMessage[] = [];
  let cursor = after;

  for (let page = 0; page < SYNC_MAX_PAGES; page += 1) {
    const response = await getChatMessages(roomId, {
      after: cursor,
      limit: SYNC_PAGE_SIZE,
    });
    missed.push(...response.data.messages);

    const nextCursor = response.meta?.nextCursor;
    if (!response.meta?.hasNext || nextCursor == null) {
      return missed;
    }
    cursor = nextCursor;
  }

  return null;
};

/**
 * 소켓이 다시 연결됐을 때 끊긴 동안 온 메시지를 채운다.
 *
 * 기준(마지막으로 받은 messageId)은 연결되는 순간 바로 기록해야 한다. 늦게 읽으면
 * 연결 직후 소켓으로 온 새 메시지가 기준이 되어 그 앞의 빈 구간을 놓친다.
 * 채우기에 실패하면 기준을 지우지 않고 다음 재연결 때 이어서 채운다.
 */
export const createChatReconnectSync = () => {
  const pendingAfter = new Map<number, number>();

  return async (queryClient: QueryClient): Promise<void> => {
    const queries = queryClient
      .getQueryCache()
      .findAll({ queryKey: chatQueryKeys.messagesAll() });

    for (const query of queries) {
      const roomId = Number(query.queryKey.at(-1));
      const newest = findNewestMessageId(
        query.state.data as MessagesCache | undefined
      );
      if (newest !== null && !pendingAfter.has(roomId)) {
        pendingAfter.set(roomId, newest);
      }
    }

    void invalidateChatRoomListAndDetails(queryClient);
    void queryClient.invalidateQueries({ queryKey: chatQueryKeys.unread() });

    await Promise.all(
      [...pendingAfter].map(async ([roomId, after]) => {
        try {
          const missed = await fetchMissedMessages(roomId, after);
          if (missed === null) {
            await queryClient.resetQueries({
              queryKey: chatQueryKeys.messages(roomId),
            });
          } else {
            mergeMissedMessages(queryClient, roomId, missed);
          }
          pendingAfter.delete(roomId);
        } catch (error) {
          console.error('[chat] 놓친 메시지 동기화 실패', error);
        }
      })
    );
  };
};
