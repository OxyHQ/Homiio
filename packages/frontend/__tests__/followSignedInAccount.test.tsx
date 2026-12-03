/**
 * What an account change does to the app's React Query cache. Services 15
 * touches no app cache, so `useFollowSignedInAccount` is all of it.
 */
import { renderHook } from '@testing-library/react-native';
import { QueryClient } from '@tanstack/react-query';

import { useFollowSignedInAccount } from '@/hooks/useFollowSignedInAccount';
import { useSignedInAccountStore } from '@/store/signedInAccountStore';

let mockSubject: string | null = null;
const mockListeners = new Set<() => void>();
const mockSession = {
  get userId() {
    return mockSubject;
  },
  onChange(listener: () => void) {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  },
};
let mockUser: { id: string } | null = null;
jest.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({
    oxyServices: { session: mockSession },
    isAuthenticated: mockUser !== null,
    user: mockUser,
  }),
}));
jest.mock('@/hooks/useSavedSearches', () => ({ SAVED_SEARCHES_KEY: ['savedSearches'] }));

function token(subject: string | null) {
  mockSubject = subject;
  for (const listener of mockListeners) listener();
}

const SAVED = ['savedSearches', 'A'];
const OTHER = ['properties', 'A'];
let client: QueryClient;

function signedInAsA() {
  const view = renderHook(() => useFollowSignedInAccount(client));
  token('A');
  mockUser = { id: 'A' };
  view.rerender(undefined);
  client.setQueryData(SAVED, ['private area']);
  client.setQueryData(OTHER, ['home']);
  return view;
}

beforeEach(() => {
  mockSubject = null;
  mockUser = null;
  mockListeners.clear();
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
});

afterEach(() => client.clear());

it('drops saved searches and marks every query stale on a switch', () => {
  signedInAsA();
  token('B');

  expect(client.getQueryData(SAVED)).toBeUndefined();
  expect(client.getQueryState(OTHER)?.isInvalidated).toBe(true);
});

it('keeps the cache through a refreshed or cleared token of the same account', () => {
  signedInAsA();
  token('A');
  token(null);

  expect(client.getQueryData(SAVED)).toEqual(['private area']);
  expect(client.getQueryState(OTHER)?.isInvalidated).toBe(false);
});

it('invalidates nothing on the first sign-in', () => {
  renderHook(() => useFollowSignedInAccount(client));
  client.setQueryData(OTHER, ['home']);
  token('A');

  expect(client.getQueryState(OTHER)?.isInvalidated).toBe(false);
});

it('leaves no answer and no queued mutation behind a sign-out', () => {
  const view = signedInAsA();
  client.getMutationCache().build(client, { mutationKey: ['saveSearch'] });
  expect(useSignedInAccountStore.getState()).toEqual({ isAuthenticated: true, userId: 'A' });

  mockUser = null;
  view.rerender(undefined);

  expect(client.getQueryData(SAVED)).toBeUndefined();
  expect(client.getQueryData(OTHER)).toBeUndefined();
  expect(client.getMutationCache().getAll()).toEqual([]);
  expect(useSignedInAccountStore.getState()).toEqual({
    isAuthenticated: false,
    userId: undefined,
  });
});
