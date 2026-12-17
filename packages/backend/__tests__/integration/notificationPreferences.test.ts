/**
 * The dispatch chokepoint honours the profile's `settings.notifications`,
 * against a REAL Postgres.
 *
 * Every switch is asserted in BOTH directions with the same notification: on
 * delivers, off writes nothing, and never-set (NULL, or no profile at all)
 * delivers. A gate that dropped everything would fail the first, one that read
 * nothing would fail the second. A type no switch covers is delivered even with
 * every switch off, so the gate cannot widen into "off means silence".
 */

import { eq } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';

import { getDb } from '../../db/postgres';
import { notifications, profiles } from '../../db/schema';
import {
  NOTIFICATION_PREFERENCE_BY_TYPE,
  notificationDispatchService,
} from '../../services/notificationDispatchService';

type Switch = 'propertyAlerts' | 'viewingReminders' | 'leaseUpdates';

const COLUMN: Record<Switch, keyof typeof profiles.$inferInsert> = {
  propertyAlerts: 'settingsNotificationsPropertyAlerts',
  viewingReminders: 'settingsNotificationsViewingReminders',
  leaseUpdates: 'settingsNotificationsLeaseUpdates',
};

const oxy = () => `oxy-pref-${uuidv7()}`;

async function profileWith(
  oxyUserId: string,
  columns: Partial<typeof profiles.$inferInsert>,
): Promise<void> {
  await getDb()
    .insert(profiles)
    .values({ oxyUserId, ...columns });
}

async function mailbox(oxyUserId: string) {
  return getDb()
    .select({ type: notifications.type })
    .from(notifications)
    .where(eq(notifications.recipientOxyUserId, oxyUserId));
}

function payload(type: string) {
  return { type, title: 'Something happened', message: 'Details' };
}

/** Every type each switch covers, as the dispatch map declares it. */
const COVERED: Array<[Switch, string]> = Object.entries(NOTIFICATION_PREFERENCE_BY_TYPE).map(
  ([type, preference]) => [preference as Switch, type],
);

describe('the preference map', () => {
  it('covers each switch with the types its callers write', () => {
    expect(NOTIFICATION_PREFERENCE_BY_TYPE).toEqual({
      housing_alert: 'propertyAlerts',
      property: 'viewingReminders',
      contract: 'leaseUpdates',
      lease_payment_declared: 'leaseUpdates',
      lease_payment_confirmed: 'leaseUpdates',
      lease_payment_rejected: 'leaseUpdates',
      lease_payment_refunded: 'leaseUpdates',
    });
  });
});

describe.each(COVERED)('%s gates %s', (preference, type) => {
  it('on: delivers', async () => {
    const recipient = oxy();
    await profileWith(recipient, { [COLUMN[preference]]: true });
    const outcome = await notificationDispatchService.dispatch(recipient, payload(type));
    expect(outcome.status).toBe('delivered');
    expect(await mailbox(recipient)).toEqual([{ type }]);
  });

  it('off: writes nothing, and says it was the person’s choice', async () => {
    const recipient = oxy();
    await profileWith(recipient, { [COLUMN[preference]]: false });
    const outcome = await notificationDispatchService.dispatch(recipient, payload(type));
    expect(outcome).toEqual({ status: 'switched_off', preference });
    expect(await mailbox(recipient)).toEqual([]);
    // The row-only entry point agrees: nothing was written.
    expect(await notificationDispatchService.createForUser(recipient, payload(type))).toBeNull();
    expect(await mailbox(recipient)).toEqual([]);
  });

  it('never set: delivers (NULL column, and no profile at all)', async () => {
    const withNull = oxy();
    await profileWith(withNull, {});
    expect((await notificationDispatchService.dispatch(withNull, payload(type))).status).toBe(
      'delivered',
    );
    expect(await mailbox(withNull)).toHaveLength(1);

    const noProfile = oxy();
    expect((await notificationDispatchService.dispatch(noProfile, payload(type))).status).toBe(
      'delivered',
    );
    expect(await mailbox(noProfile)).toHaveLength(1);
  });

  it('is read for THIS recipient only', async () => {
    const off = oxy();
    const on = oxy();
    await profileWith(off, { [COLUMN[preference]]: false });
    await profileWith(on, { [COLUMN[preference]]: true });
    await notificationDispatchService.dispatch(on, payload(type));
    expect(await mailbox(on)).toHaveLength(1);
    expect(await mailbox(off)).toHaveLength(0);
  });
});

describe('a switch never silences what it does not cover', () => {
  it('delivers an ungated type with every switch off', async () => {
    const recipient = oxy();
    await profileWith(recipient, {
      settingsNotificationsPropertyAlerts: false,
      settingsNotificationsViewingReminders: false,
      settingsNotificationsLeaseUpdates: false,
    });
    for (const type of ['review_helpful', 'maintenance_status_changed', 'eviction_comment']) {
      expect((await notificationDispatchService.dispatch(recipient, payload(type))).status).toBe(
        'delivered',
      );
    }
    expect(await mailbox(recipient)).toHaveLength(3);
  });

  it('only turns off the kind that was switched off', async () => {
    const recipient = oxy();
    await profileWith(recipient, { settingsNotificationsLeaseUpdates: false });
    expect(
      (await notificationDispatchService.dispatch(recipient, payload('contract'))).status,
    ).toBe('switched_off');
    expect(
      (await notificationDispatchService.dispatch(recipient, payload('property'))).status,
    ).toBe('delivered');
    expect(
      (await notificationDispatchService.dispatch(recipient, payload('housing_alert'))).status,
    ).toBe('delivered');
  });

  it('push off does not remove the in-app row: Homiio has no push transport to gate', async () => {
    // A recorded decision, not an omission: the mailbox row is the only
    // delivery today (`DELIVERABLE_ALERT_CHANNELS` is `in_app`). A push
    // transport, when one exists, is gated on this switch in the dispatch.
    const recipient = oxy();
    await profileWith(recipient, { settingsNotificationsPush: false });
    expect(
      (await notificationDispatchService.dispatch(recipient, payload('contract'))).status,
    ).toBe('delivered');
  });
});
