/**
 * Notification Dispatch Service
 *
 * The single chokepoint for *producing* in-app notifications from domain
 * events (lease signed, viewing approved, roommate request received, …).
 * Controllers never insert into `notifications` directly for event-driven
 * notifications — they call `createForUser` here so that recipient
 * resolution, defaults and failure handling live in one place.
 *
 * ## A failed dispatch is swallowed, and that is the contract
 *
 * Every caller is a domain action that has already succeeded — a lease was
 * signed, an RSVP was recorded. Rethrowing here would roll back or 500 a write
 * the user completed because a mailbox row could not be inserted, which is a
 * worse outcome than a missing notification. The failure is logged rather than
 * hidden, and `null` is the answer.
 *
 * That is also why this function does NOT take a caller's transaction. It is
 * called AFTER the domain write commits, deliberately: joining the caller's
 * transaction would make a mailbox failure abort the domain write, which is the
 * exact coupling the swallow exists to prevent.
 *
 * ## The person's saved preferences are honoured HERE, and only here
 *
 * `settings.notifications` on the profile holds three per-kind switches
 * (property alerts, viewing reminders, lease updates). They were stored and
 * shown and read by nothing, so switching one off changed nothing. Every
 * event-driven notification passes through this function, which makes it the
 * one place the switch can be honoured without every caller remembering to:
 * {@link NOTIFICATION_PREFERENCE_BY_TYPE} says which types each switch covers,
 * and a switched-off kind is not written. An opt-out is not a failure, so
 * {@link NotificationDispatchService.dispatch} reports it as its own outcome.
 *
 * The profile's `push` (and `email`, `sms`) switch has nothing to gate yet:
 * Homiio has no push, email or SMS transport for these notifications — the
 * mailbox row is the only delivery (`DELIVERABLE_ALERT_CHANNELS` is `in_app`).
 * Whoever adds a transport gates it on that switch in this function.
 */

import { getDb } from '../db/postgres';
import {
  createNotification,
  isNotificationPriority,
  type NotificationRow,
} from '../db/notifications/notificationRepository';
import {
  hasSwitchedOff,
  type NotificationPreference,
} from '../db/notifications/notificationPreferences';
import { HOUSING_ALERT_NOTIFICATION_TYPE } from './watches/alertNarrative';
import { logger } from '../middlewares/logging';
import { describeErrorForLog } from '../middlewares/errorHandler';

export type NotificationPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface DispatchPayload {
  type: string;
  title: string;
  message: string;
  priority?: NotificationPriority;
  data?: Record<string, unknown>;
  app?: string;
}

/**
 * The notification types each saved preference covers. A type not listed here
 * is not gated by any switch (a community or safety notice about something the
 * person did, a reply to their own review, a repair on their home).
 *
 *  - `propertyAlerts`: a saved search or watch matching a listing.
 *  - `viewingReminders`: the viewing request lifecycle — requested, approved,
 *    declined, cancelled. `domain/viewings.ts` is the only writer of `property`.
 *  - `leaseUpdates`: the contract and its payments.
 */
export const NOTIFICATION_PREFERENCE_BY_TYPE: Readonly<Record<string, NotificationPreference>> = {
  [HOUSING_ALERT_NOTIFICATION_TYPE]: 'propertyAlerts',
  property: 'viewingReminders',
  contract: 'leaseUpdates',
  lease_payment_declared: 'leaseUpdates',
  lease_payment_confirmed: 'leaseUpdates',
  lease_payment_rejected: 'leaseUpdates',
  lease_payment_refunded: 'leaseUpdates',
};

/** What one dispatch did. */
export type DispatchOutcome =
  | { readonly status: 'delivered'; readonly notification: NotificationRow }
  | { readonly status: 'switched_off'; readonly preference: NotificationPreference }
  | { readonly status: 'failed' };

class NotificationDispatchService {
  /**
   * Write one notification for `recipientOxyUserId`, unless they switched its
   * kind off. Never throws: see the module header.
   */
  async dispatch(
    recipientOxyUserId: string | undefined | null,
    payload: DispatchPayload,
  ): Promise<DispatchOutcome> {
    if (!recipientOxyUserId) {
      return { status: 'failed' };
    }
    try {
      const preference = NOTIFICATION_PREFERENCE_BY_TYPE[payload.type];
      if (preference && (await hasSwitchedOff(getDb(), String(recipientOxyUserId), preference))) {
        logger.info('Notification not sent: switched off by the recipient', {
          recipientOxyUserId: String(recipientOxyUserId),
          type: payload.type,
          preference,
        });
        return { status: 'switched_off', preference };
      }

      const notification = await createNotification(getDb(), {
        recipientOxyUserId: String(recipientOxyUserId),
        type: payload.type,
        title: payload.title,
        message: payload.message,
        // Narrowed rather than passed through: an undeclared priority is
        // refused by `notifications_priority_check` as a `23514`, which would
        // turn a best-effort mailbox write into a logged error for a caller
        // that merely mistyped a constant.
        priority: isNotificationPriority(payload.priority) ? payload.priority : undefined,
        data: payload.data ?? {},
        app: payload.app,
      });

      logger.info('Notification dispatched', {
        notificationId: notification.id,
        recipientOxyUserId: String(recipientOxyUserId),
        type: payload.type,
      });

      return { status: 'delivered', notification };
    } catch (error) {
      logger.error('Notification dispatch failed', {
        recipientOxyUserId: String(recipientOxyUserId),
        type: payload.type,
        error: describeErrorForLog(error),
      });
      return { status: 'failed' };
    }
  }

  /**
   * {@link dispatch} for a caller that only needs the row: `null` when nothing
   * was written, whether the recipient switched the kind off or the write failed.
   */
  async createForUser(
    recipientOxyUserId: string | undefined | null,
    payload: DispatchPayload,
  ): Promise<NotificationRow | null> {
    const outcome = await this.dispatch(recipientOxyUserId, payload);
    return outcome.status === 'delivered' ? outcome.notification : null;
  }
}

export const notificationDispatchService = new NotificationDispatchService();

export default notificationDispatchService;
