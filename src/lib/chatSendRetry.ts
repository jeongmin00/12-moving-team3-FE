import { ApiError } from '@/lib/apiClient';

import type { SendChatMessageRequest } from '@/types/chat';

/**
 * 서버에 저장됐는지 알 수 없는 실패인지 확인한다.
 * 네트워크 끊김(0)·시간 초과(408)·서버 오류(5xx)가 해당하고,
 * 권한 없음 같은 4xx는 서버가 확실히 거절한 것이라 다시 보내지 않는다.
 */
export const isUnknownResultError = (error: unknown): boolean =>
  error instanceof ApiError &&
  (error.status === 0 || error.status === 408 || error.status >= 500);

/**
 * 메시지별 중복 방지 키를 관리한다.
 * 실패한 메시지를 사용자가 그대로 다시 보내면 같은 키를 쓰고, 전송에 성공하면 비운다.
 */
export const createSendKeyStore = (
  createKey: () => string = () => crypto.randomUUID()
) => {
  let pending: { signature: string; key: string } | null = null;

  return {
    keyFor: (body: SendChatMessageRequest): string => {
      const signature = JSON.stringify(body);
      if (pending?.signature !== signature) {
        pending = { signature, key: createKey() };
      }
      return pending.key;
    },
    clear: (): void => {
      pending = null;
    },
  };
};
