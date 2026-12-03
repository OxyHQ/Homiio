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

describe('the binder', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const binderWith = (bind: jest.Mock, enabled = true) =>
    createIdentityBinder({ bind, isEnabled: () => enabled });

  it('does nothing while CrowdSource is switched off', async () => {
    const bind = jest.fn();
    binderWith(bind, false).offer('a', 'token');
    await jest.advanceTimersByTimeAsync(60 * 60_000);
    expect(bind).not.toHaveBeenCalled();
  });

  it('returns before binding, and binds a person once', async () => {
    const bind = jest.fn().mockResolvedValue(undefined);
    const binder = binderWith(bind);
    binder.offer('a', 'token');
    expect(bind).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(0);
    binder.offer('a', 'token-2');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(bind.mock.calls).toEqual([['token']]);
  });

  it.each([
    ['503', refusal(503)],
    ['429', refusal(429)],
    ['no answer', new CrowdSourceTransportError('no answer')],
  ])('retries after %s with the freshest token, backing off', async (_name, error) => {
    const bind = jest.fn().mockRejectedValue(error);
    const binder = binderWith(bind);
    binder.offer('a', 'first');
    await jest.advanceTimersByTimeAsync(0);
    expect(bind).toHaveBeenCalledTimes(1);

    // Further requests neither hurry the retry nor multiply it.
    binder.offer('a', 'second');
    await jest.advanceTimersByTimeAsync(5_000);
    expect(bind).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(30_000);
    expect(bind).toHaveBeenCalledTimes(2);
    expect(bind).toHaveBeenLastCalledWith('second');
    binder.stop();
  });

  it('drops a spent token and takes the next one', async () => {
    const bind = jest.fn().mockRejectedValueOnce(refusal(401)).mockResolvedValue(undefined);
    const binder = binderWith(bind);
    binder.offer('a', 'expired');
    await jest.advanceTimersByTimeAsync(60 * 60_000);
    expect(bind).toHaveBeenCalledTimes(1);

    binder.offer('a', 'fresh');
    await jest.advanceTimersByTimeAsync(0);
    expect(bind).toHaveBeenLastCalledWith('fresh');
  });
});
