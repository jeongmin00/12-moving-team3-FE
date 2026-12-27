import { describe, expect, it } from 'vitest';

import { ApiError } from './apiClient';
import { createSendKeyStore, isUnknownResultError } from './chatSendRetry';

describe('isUnknownResultError', () => {
  it.each([0, 408, 500, 503])(
    '%i이면 저장 여부를 모르므로 다시 보낸다',
    (status) => {
      expect(isUnknownResultError(new ApiError(status, ''))).toBe(true);
    }
  );

  it.each([400, 401, 403, 404])('%i이면 다시 보내지 않는다', (status) => {
    expect(isUnknownResultError(new ApiError(status, ''))).toBe(false);
  });
});

describe('createSendKeyStore', () => {
  const createStore = () => {
    let count = 0;
    return createSendKeyStore(() => `key-${(count += 1)}`);
  };
  const text = (content: string) => ({ messageType: 'TEXT', content }) as const;

  it('실패한 메시지를 그대로 다시 보내면 같은 키를 쓴다', () => {
    const store = createStore();
    expect(store.keyFor(text('네'))).toBe('key-1');
    expect(store.keyFor(text('네'))).toBe('key-1');
  });

  it('내용이 바뀌거나 전송에 성공한 뒤에는 새 키를 쓴다', () => {
    const store = createStore();
    store.keyFor(text('네'));
    expect(store.keyFor(text('아니요'))).toBe('key-2');
    store.clear();
    expect(store.keyFor(text('아니요'))).toBe('key-3');
  });
});
