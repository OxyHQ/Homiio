/**
 * Binding at sign-in: only a person's own session, never in the request's way,
 * and retried on Homiio's own backoff while CrowdSource cannot take it.
 */

import { CrowdSourceApiError, CrowdSourceTransportError } from '@crowdsource.you/core';
import type { NextFunction, Request, Response } from 'express';

import {
  bindReputationIdentity,
  createIdentityBinder,
} from '../../services/reputation/identityBinding';

const refusal = (status: number) =>
  new CrowdSourceApiError({ status, code: 'internal_error', message: `answered ${status}` });

const SESSION = { accessToken: 'person-token', userId: 'oxy-person', sessionId: 'sess_1' };

function run(request: object) {
  const offer = jest.fn();
  const next: NextFunction = jest.fn();
  bindReputationIdentity({ offer })(request as Request, {} as Response, next);
  expect(next).toHaveBeenCalledTimes(1);
  return offer;
}

describe('which requests bind', () => {
  it('binds a person’s own session', () => {
    expect(run(SESSION)).toHaveBeenCalledWith('oxy-person', 'person-token');
  });

  it.each([
    ['a service token', { ...SESSION, sessionId: undefined, serviceApp: {} }],
    ['a service acting for somebody', { ...SESSION, serviceActingAs: {} }],
    [
      'a person operating another account',
      {
        ...SESSION,
        userId: 'oxy-org',
        oxyActor: {
          effectiveAccountId: 'oxy-org',
          actorAccountId: 'oxy-person',
          delegated: true,
        },
      },
    ],
    ['a request with no session', { userId: 'oxy-person', accessToken: 'token' }],
  ])('does not bind %s', (_name, request) => {
    expect(run(request)).not.toHaveBeenCalled();
  });
});

/**
 * A clock the test moves itself, handed to the binder as its scheduler. Jest and
 * `bun test` run this file and do not share an async fake-timer API.
 */
function manualClock() {
  let now = 0;
  const due = new Set<{ readonly at: number; readonly run: () => void }>();
  /** Let the binding a timer started settle and schedule what comes next. */
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

  return {
    schedule: (run: () => void, delayMs: number) => {
      const timer = { at: now + delayMs, run };
      due.add(timer);
      return () => {
        due.delete(timer);
      };
    },
    async advance(ms: number): Promise<void> {
      const until = now + ms;
      for (;;) {
        const [next] = [...due].sort((a, b) => a.at - b.at);
        if (!next || next.at > until) break;
        due.delete(next);
        now = next.at;
        next.run();
        await settle();
      }
      now = until;
    },
  };
}

describe('the binder', () => {
  const binderWith = (bind: jest.Mock, enabled = true) => {
    const clock = manualClock();
    const binder = createIdentityBinder({
      bind,
      isEnabled: () => enabled,
      schedule: clock.schedule,
    });
    return { binder, clock };
  };

  it('does nothing while CrowdSource is switched off', async () => {
    const bind = jest.fn();
    const { binder, clock } = binderWith(bind, false);
    binder.offer('a', 'token');
    await clock.advance(60 * 60_000);
    expect(bind).not.toHaveBeenCalled();
  });

  it('returns before binding, and binds a person once', async () => {
    const bind = jest.fn().mockResolvedValue(undefined);
    const { binder, clock } = binderWith(bind);
    binder.offer('a', 'token');
    expect(bind).not.toHaveBeenCalled();
    await clock.advance(0);
    binder.offer('a', 'token-2');
    await clock.advance(60_000);
    expect(bind.mock.calls).toEqual([['token']]);
  });

  it.each([
    ['503', refusal(503)],
    ['429', refusal(429)],
    ['no answer', new CrowdSourceTransportError('no answer')],
  ])('retries after %s with the freshest token, backing off', async (_name, error) => {
    const bind = jest.fn().mockRejectedValue(error);
    const { binder, clock } = binderWith(bind);
    binder.offer('a', 'first');
    await clock.advance(0);
    expect(bind).toHaveBeenCalledTimes(1);

    // Further requests neither hurry the retry nor multiply it.
    binder.offer('a', 'second');
    await clock.advance(5_000);
    expect(bind).toHaveBeenCalledTimes(1);

    await clock.advance(30_000);
    expect(bind).toHaveBeenCalledTimes(2);
    expect(bind).toHaveBeenLastCalledWith('second');

    // Stopping calls the pending retry off.
    binder.stop();
    await clock.advance(24 * 60 * 60_000);
    expect(bind).toHaveBeenCalledTimes(2);
  });

  it('drops a spent token and takes the next one', async () => {
    const bind = jest.fn().mockRejectedValueOnce(refusal(401)).mockResolvedValue(undefined);
    const { binder, clock } = binderWith(bind);
    binder.offer('a', 'expired');
    await clock.advance(60 * 60_000);
    expect(bind).toHaveBeenCalledTimes(1);

    binder.offer('a', 'fresh');
    await clock.advance(0);
    expect(bind).toHaveBeenLastCalledWith('fresh');
  });
});
