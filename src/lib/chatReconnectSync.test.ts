import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { chatQueryKeys } from '@/constants/queryKey';
import { getChatMessages } from '@/services/chatApi';

import { createChatReconnectSync } from './chatReconnectSync';
import {
  applySocketMessageToCaches,
  applySocketMessageUpdatedToCaches,
} from './chatSocketCache';

import type { ChatMessage, ChatMessagesResponse } from '@/types/chat';

vi.mock('@/services/chatApi', () => ({ getChatMessages: vi.fn() }));

const ROOM_ID = 1;
const mockGet = vi.mocked(getChatMessages);

const message = (messageId: number): ChatMessage => ({
  messageId,
  senderId: 'partner',
  senderUserType: 'MOVER',
  messageType: 'TEXT',
  content: `메시지 ${messageId}`,
  isFiltered: false,
  attachments: [],
  createdAt: '2026-12-27T00:00:00.000Z',
});

const page = (ids: number[], nextCursor: number | null = null) => ({
  data: { messages: ids.map(message) },
  meta: { hasNext: nextCursor !== null, nextCursor },
});

let queryClient: QueryClient;

const cachedIds = () =>
  queryClient
    .getQueryData<InfiniteData<ChatMessagesResponse>>(
      chatQueryKeys.messages(ROOM_ID)
    )
    ?.pages.flatMap((p) => p.data.messages.map((m) => m.messageId));

beforeEach(() => {
  mockGet.mockReset();
  queryClient = new QueryClient();
  queryClient.setQueryData(chatQueryKeys.messages(ROOM_ID), {
    pages: [page([3, 2, 1])],
    pageParams: [undefined],
  });
});

describe('createChatReconnectSync', () => {
  it('마지막으로 받은 메시지 다음부터 끝까지 채운다', async () => {
    mockGet
      .mockResolvedValueOnce(page([5, 4], 5))
      .mockResolvedValueOnce(page([6]));

    await createChatReconnectSync()(queryClient);

    expect(mockGet.mock.calls.map(([, params]) => params?.after)).toEqual([
      3, 5,
    ]);
    expect(cachedIds()).toEqual([6, 5, 4, 3, 2, 1]);
  });

  it('채우는 중에 소켓으로 새 메시지가 와도 빈 구간과 중복이 없다', async () => {
    mockGet.mockImplementationOnce(async () => {
      applySocketMessageToCaches(queryClient, {
        roomId: ROOM_ID,
        message: message(6),
      });
      return page([6, 5, 4]);
    });

    await createChatReconnectSync()(queryClient);

    expect(cachedIds()).toEqual([6, 5, 4, 3, 2, 1]);
  });

  it('실패하면 처음 기준을 기억해 다음 재연결 때 이어서 채운다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sync = createChatReconnectSync();

    mockGet.mockRejectedValueOnce(new Error('offline'));
    await sync(queryClient);
    applySocketMessageToCaches(queryClient, {
      roomId: ROOM_ID,
      message: message(6),
    });

    mockGet.mockResolvedValueOnce(page([6, 5, 4]));
    await sync(queryClient);

    expect(mockGet).toHaveBeenLastCalledWith(ROOM_ID, {
      after: 3,
      limit: 100,
    });
    expect(cachedIds()).toEqual([6, 5, 4, 3, 2, 1]);
    log.mockRestore();
  });
});

describe('applySocketMessageUpdatedToCaches', () => {
  it('가림이 풀린 메시지의 내용만 바꾼다', () => {
    applySocketMessageUpdatedToCaches(queryClient, {
      roomId: ROOM_ID,
      messageId: 2,
      content: '즉시발송 되나요',
      isFiltered: false,
    });

    const cache = queryClient.getQueryData<InfiniteData<ChatMessagesResponse>>(
      chatQueryKeys.messages(ROOM_ID)
    );
    expect(cache?.pages[0]?.data.messages.map((m) => m.content)).toEqual([
      '메시지 3',
      '즉시발송 되나요',
      '메시지 1',
    ]);
  });
});
