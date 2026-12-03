/**
 * What an account change does to Homiio's React Query cache. `OxyProvider`
 * provides and touches no app cache (Services 15), so this is the whole of it:
 *
 * - Nothing the cache holds is written to disk; there is no persister.
 * - On a switch, `savedSearches` (a person's private areas) leaves memory the
 *   moment the new bearer lands, and every other query is read again.
 * - On a sign-out, no answer or queued mutation of that session stays.
 */
import { useEffect, useRef } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';

import { SAVED_SEARCHES_KEY } from '@/hooks/useSavedSearches';
import { useSignedInAccountStore } from '@/store/signedInAccountStore';

/**
 * A switch, seen on the token itself so it runs before anything renders the next
 * account. A cleared token is not one: the provider decides whether the session
 * ended. Returns the unsubscribe.
 */
export function observeAccountSwitch(
  client: QueryClient,
  session: ReturnType<typeof useOxy>['oxyServices']['session'],
): () => void {
  let subject = session.userId;
  return session.onChange(() => {
    const next = session.userId;
    if (!next || next === subject) return;
    const switched = Boolean(subject);
    subject = next;
    client.removeQueries({ queryKey: SAVED_SEARCHES_KEY });
    if (switched) void client.invalidateQueries();
  });
}

/** Drop everything the ended session read or queued; mounted views read again signed out. */
export function forgetSessionData(client: QueryClient): void {
  client.getMutationCache().clear();
  client.removeQueries({ type: 'inactive' });
  void client.resetQueries();
}

export function useFollowSignedInAccount(client: QueryClient): void {
  const { oxyServices, isAuthenticated, user } = useOxy();
  const userId = isAuthenticated ? user?.id : undefined;
  const previous = useRef(userId);

  useEffect(() => observeAccountSwitch(client, oxyServices.session), [client, oxyServices]);

  useEffect(() => {
    useSignedInAccountStore.setState({ isAuthenticated, userId });
    if (previous.current && !userId) forgetSessionData(client);
    previous.current = userId;
  }, [client, isAuthenticated, userId]);
}
