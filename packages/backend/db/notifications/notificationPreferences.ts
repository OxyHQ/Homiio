/**
 * Which kinds of notification a person has switched off, read from their
 * profile's `settings.notifications` (`profiles.settings_notifications_*`).
 *
 * The one reader of those columns for delivery, called only by
 * `services/notificationDispatchService.ts`. A preference is OFF only when it
 * is stored as `false`: a NULL column, or no profile at all, is a person who
 * never said, and they are told — the same default the settings screen shows.
 */

import { eq } from 'drizzle-orm';

import type { DatabaseOrTransaction } from '../postgres';
import { profiles } from '../schema';

/** The per-kind switches a notification can be gated on. */
export type NotificationPreference = 'propertyAlerts' | 'viewingReminders' | 'leaseUpdates';

const PREFERENCE_COLUMNS = {
  propertyAlerts: profiles.settingsNotificationsPropertyAlerts,
  viewingReminders: profiles.settingsNotificationsViewingReminders,
  leaseUpdates: profiles.settingsNotificationsLeaseUpdates,
} as const;

/** Whether `oxyUserId` has switched `preference` off. */
export async function hasSwitchedOff(
  db: DatabaseOrTransaction,
  oxyUserId: string,
  preference: NotificationPreference,
): Promise<boolean> {
  const [row] = await db
    .select({ enabled: PREFERENCE_COLUMNS[preference] })
    .from(profiles)
    .where(eq(profiles.oxyUserId, oxyUserId))
    .limit(1);
  return row?.enabled === false;
}
