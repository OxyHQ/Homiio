/**
 * Mass-assignment protection for property/room write endpoints.
 *
 * The create/update controllers must NEVER spread `req.body` straight into the
 * Property model: that would let a client set owner/system-managed fields
 * (`profileId`, `isVerified`, `views`, partner attribution, etc.) and reassign
 * ownership (IDOR / privilege escalation). Instead, every write path picks ONLY
 * the explicit, user-editable fields listed here. Anything not on this list is
 * resolved server-side (`profileId`, `addressId`), derived (`sale.pricePerSqm`),
 * system-managed (`views`, `rating`, timestamps), or simply rejected.
 *
 * Keep this list in sync with the user-facing fields of the Property schema in
 * `models/schemas/PropertySchema.ts`. Owner/system fields are intentionally absent.
 */

import {
  AVAILABILITY_WINDOW_REASON_MAX_LENGTH,
  LISTING_ADDRESS_PRECISIONS,
  isListingAddressPrecision,
} from '@homiio/shared-types';

import { AppError } from '../../middlewares/errorHandler';
import { pickFields } from '../../utils/pickFields';

/**
 * Fields a user may set when CREATING a listing. `type` is allowed here (it is
 * fixed at creation) but is intentionally NOT in {@link EDITABLE_PROPERTY_FIELDS}
 * so it cannot be changed on update.
 */
export const CREATABLE_PROPERTY_FIELDS: readonly string[] = [
  'type',
  'housingType',
  'layoutType',
  'description',
  'squareFootage',
  'bedrooms',
  'bathrooms',
  'offerings',
  'longTermRent',
  'shortTermRent',
  'amenities',
  'images',
  'status',
  'floor',
  'hasElevator',
  'parkingSpaces',
  'yearBuilt',
  'furnishedStatus',
  'utilitiesIncluded',
  'petFriendly',
  'petPolicy',
  'petFee',
  'parkingType',
  'hasBalcony',
  'hasGarden',
  'proximityToTransport',
  'proximityToSchools',
  'proximityToShopping',
  'availableFrom',
  'leaseTerm',
  'smokingAllowed',
  'partiesAllowed',
  'guestsAllowed',
  'maxGuests',
  'availabilityWindows',
  'cancellationPolicy',
  'sale',
  'exchange',
  'isEcoFriendly',
  'addressPublishedPrecision',
  // Which documents an applicant must supply for this listing — the requirement
  // half of the application checklist (#518 §7.4). The landlord's own field,
  // like every other one on this list; the DATABASE bounds the vocabulary.
  'applicationRequiredDocuments',
];

/**
 * The owner's own publication choice, validated before it reaches the CHECK.
 *
 * A value outside the ladder would otherwise surface as a constraint violation
 * and a 500. Returns the 400 to send, or `null` when the payload either names a
 * valid precision or does not mention one (a create then stores the column
 * default, `building`; an update leaves the stored choice alone).
 */
export function invalidAddressPublishedPrecision(
  payload: Record<string, unknown>,
): AppError | null {
  if (!Object.hasOwn(payload, 'addressPublishedPrecision')) return null;
  if (isListingAddressPrecision(payload.addressPublishedPrecision)) return null;
  return new AppError(
    `addressPublishedPrecision must be one of: ${LISTING_ADDRESS_PRECISIONS.join(', ')}`,
    400,
    'INVALID_ADDRESS_PRECISION',
  );
}

/**
 * Fields a user may change when UPDATING an existing listing. Identical to the
 * creatable set MINUS `type` (a listing's kind is immutable post-creation).
 */
export const EDITABLE_PROPERTY_FIELDS: readonly string[] = CREATABLE_PROPERTY_FIELDS.filter(
  (field) => field !== 'type',
);

/**
 * The members of ONE calendar window an owner may set, on either calendar
 * (`availabilityWindows[]` and `exchange.availabilityWindows[]`). `reason` is
 * the host's private note; a window's `id` is read-only and never picked.
 */
export const EDITABLE_AVAILABILITY_WINDOW_FIELDS: readonly string[] = [
  'start',
  'end',
  'status',
  'reason',
];

type WindowPayload = Record<string, unknown>;

function pickWindow(window: unknown): WindowPayload {
  const picked = pickFields<WindowPayload>(window, EDITABLE_AVAILABILITY_WINDOW_FIELDS);
  if (!Object.hasOwn(picked, 'reason')) return picked;
  const reason = picked.reason;
  if (reason !== null && typeof reason !== 'string') {
    throw new AppError(
      'Each availability window reason must be a string',
      400,
      'INVALID_AVAILABILITY_WINDOW_REASON',
    );
  }
  const trimmed = reason?.trim() ?? '';
  if (trimmed.length > AVAILABILITY_WINDOW_REASON_MAX_LENGTH) {
    throw new AppError(
      `Each availability window reason must be at most ${AVAILABILITY_WINDOW_REASON_MAX_LENGTH} characters`,
      400,
      'INVALID_AVAILABILITY_WINDOW_REASON',
    );
  }
  picked.reason = trimmed.length > 0 ? trimmed : null;
  return picked;
}

function pickWindows(windows: unknown): unknown {
  return Array.isArray(windows) ? windows.map(pickWindow) : windows;
}

/**
 * Whitelist the members of every calendar window on an already-picked listing
 * payload, on both calendars. Returns a new payload; the request body is never
 * mutated. The cap is checked here as well as in `validateProperty`, because
 * the room routes write the same windows without that middleware.
 */
export function pickAvailabilityWindowFields<T extends object>(payload: Partial<T>): Partial<T> {
  const source = payload as WindowPayload;
  const out: WindowPayload = { ...source };
  if (Object.hasOwn(source, 'availabilityWindows')) {
    out.availabilityWindows = pickWindows(source.availabilityWindows);
  }
  const exchange = source.exchange;
  if (exchange && typeof exchange === 'object' && !Array.isArray(exchange)) {
    const block = exchange as WindowPayload;
    if (Object.hasOwn(block, 'availabilityWindows')) {
      out.exchange = { ...block, availabilityWindows: pickWindows(block.availabilityWindows) };
    }
  }
  return out as Partial<T>;
}
