/**
 * Proving to CrowdSource that a person uses Homiio, with their own session.
 *
 * Without a binding made BEFORE an action, no deduction can follow from it.
 * Homiio has no sign-in route of its own, so a person signs in here with their
 * first authenticated request.
 *
 * The person's access token lives in this process's memory only: never stored,
 * never logged. A binding lost with the process is made again by the next
 * request. Nothing here delays or fails the request it came from.
 */

import { isCrowdSourceApiError } from '@crowdsource.you/core';
import { getOxyActor, type OxyAuthRequest } from '@oxy.so/core/server';
import type { RequestHandler } from 'express';
import config from '../../config';
import { describeErrorForLog } from '../../middlewares/errorHandler';
import { logger } from '../../middlewares/logging';
import { getCrowdSourceClient } from '../moderation/crowdSourceClient';
import { backoffMs } from './backoff';

const BACKOFF = { baseMs: 30_000, maxMs: 60 * 60_000 };
const MAX_WAITING = 10_000;
const MAX_REMEMBERED = 50_000;
/** Between spent tokens, so a queue of them is not sent back to back. */
const SPENT_TOKEN_PAUSE_MS = 1_000;

/** Keep a set or map from growing without bound: the oldest entry goes. */
function evictOldest(entries: Set<string> | Map<string, string>, limit: number): void {
  while (entries.size > limit) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) return;
    entries.delete(oldest);
  }
}

/** Run something later; the returned function calls it off. */
export type Schedule = (run: () => void, delayMs: number) => () => void;

const scheduleInBackground: Schedule = (run, delayMs) => {
  const timer = setTimeout(run, delayMs);
  // A waiting binding never keeps the process alive.
  timer.unref?.();
  return () => clearTimeout(timer);
};

export function createIdentityBinder(input: {
  readonly bind: (userAccessToken: string) => Promise<void>;
  readonly isEnabled: () => boolean;
  readonly schedule?: Schedule;
}) {
  const later = input.schedule ?? scheduleInBackground;
  const waiting = new Map<string, string>();
  const bound = new Set<string>();
  let cancel: (() => void) | undefined;
  let draining = false;
  let failures = 0;

  function schedule(delayMs: number): void {
    if (cancel || draining || waiting.size === 0) return;
    cancel = later(() => {
      cancel = undefined;
      void drain();
    }, delayMs);
  }

  /** One binding at a time; a failure of the service pauses the whole queue. */
  async function drain(): Promise<void> {
    const next = waiting.entries().next().value;
    if (!next) return;
    const [userId, token] = next;
    draining = true;
    let delayMs = 0;
    try {
      await input.bind(token);
      failures = 0;
      waiting.delete(userId);
      bound.add(userId);
      evictOldest(bound, MAX_REMEMBERED);
    } catch (error: unknown) {
      if (isCrowdSourceApiError(error) && error.status === 401) {
        // This token is spent. The person's next request brings a fresh one.
        waiting.delete(userId);
        delayMs = SPENT_TOKEN_PAUSE_MS;
      } else {
        failures += 1;
        delayMs = backoffMs(failures, BACKOFF);
        // To the back, with whatever token arrived meanwhile.
        const latest = waiting.get(userId) ?? token;
        waiting.delete(userId);
        waiting.set(userId, latest);
        logger.warn('[Reputation] identity binding deferred', {
          retryInMs: delayMs,
          waiting: waiting.size,
          error: describeErrorForLog(error),
        });
      }
    } finally {
      draining = false;
    }
    schedule(delayMs);
  }

  return {
    /** Remember to bind this person. Returns at once. */
    offer(userId: string, userAccessToken: string): void {
      if (!input.isEnabled() || bound.has(userId)) return;
      waiting.set(userId, userAccessToken);
      evictOldest(waiting, MAX_WAITING);
      schedule(0);
    },
    stop(): void {
      cancel?.();
      cancel = undefined;
      waiting.clear();
    },
  };
}

export const identityBinder = createIdentityBinder({
  bind: (userAccessToken) => getCrowdSourceClient().reputation.bindIdentity(userAccessToken),
  isEnabled: () => config.crowdSource.enabled,
});

/**
 * Mounted right after the session middleware. Only a person's own session binds:
 * not a service token, not a service acting for somebody, not a person operating
 * another account.
 */
export function bindReputationIdentity(
  binder: Pick<ReturnType<typeof createIdentityBinder>, 'offer'> = identityBinder,
): RequestHandler {
  return (req, _res, next) => {
    const { accessToken, userId, sessionId, serviceApp, serviceActingAs } = req as OxyAuthRequest;
    if (
      accessToken &&
      userId &&
      sessionId &&
      !serviceApp &&
      !serviceActingAs &&
      !getOxyActor(req)?.delegated
    ) {
      binder.offer(userId, accessToken);
    }
    next();
  };
}
