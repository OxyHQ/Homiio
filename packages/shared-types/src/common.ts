/**
 * Common utility types and enums shared across Homiio frontend and backend
 */

// Common enums
export enum PropertyType {
  APARTMENT = 'apartment',
  HOUSE = 'house',
  ROOM = 'room',
  STUDIO = 'studio',
  COUCHSURFING = 'couchsurfing',
  ROOMMATES = 'roommates',
  COLIVING = 'coliving',
  HOSTEL = 'hostel',
  GUESTHOUSE = 'guesthouse',
  CAMPSITE = 'campsite',
  BOAT = 'boat',
  TREEHOUSE = 'treehouse',
  YURT = 'yurt',
  OTHER = 'other',
}

export enum PropertyStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  RESERVED = 'reserved',
  RENTED = 'rented',
  SOLD = 'sold',
  INACTIVE = 'inactive',
  /** Soft-deleted listing: hidden from all public queries, kept for audit. */
  ARCHIVED = 'archived',
}

export enum HousingType {
  PRIVATE = 'private',
  PUBLIC = 'public',
}

export enum LayoutType {
  OPEN = 'open',
  SHARED = 'shared',
  PARTITIONED = 'partitioned',
  TRADITIONAL = 'traditional',
  STUDIO = 'studio',
  OTHER = 'other',
}

export enum PaymentFrequency {
  MONTHLY = 'monthly',
  WEEKLY = 'weekly',
  DAILY = 'daily',
}

export enum UtilitiesIncluded {
  INCLUDED = 'included',
  EXCLUDED = 'excluded',
  PARTIAL = 'partial',
}

export enum PriceUnit {
  DAY = 'day',
  NIGHT = 'night',
  WEEK = 'week',
  MONTH = 'month',
  YEAR = 'year',
}

/** Status of an availability window on the property calendar. */
export enum AvailabilityWindowStatus {
  AVAILABLE = 'available',
  BLOCKED = 'blocked',
  BOOKED = 'booked',
}

/**
 * The single axis describing how a listing is offered. A listing may carry
 * MULTIPLE offerings at once (e.g. `[LONG_TERM_RENT, SHORT_TERM_RENT]` for a
 * flat available both monthly and by the night). Each offering owns its own
 * priced block on the Property, so the unit (monthly vs nightly) is fixed per
 * block and never reinterpreted by browse mode.
 * - LONG_TERM_RENT: traditional monthly rent (Idealista-style)
 * - SHORT_TERM_RENT: vacation / by-the-night rental (Airbnb-style)
 * - SALE: property is for sale (buy)
 * - EXCHANGE: home swap and/or free hosting
 */
export enum OfferingType {
  LONG_TERM_RENT = 'long_term_rent',
  SHORT_TERM_RENT = 'short_term_rent',
  SALE = 'sale',
  EXCHANGE = 'exchange',
}

/**
 * How an EXCHANGE listing is offered.
 * - SWAP: reciprocal home swap (each party stays in the other's home)
 * - HOST: one-way free hosting (guest stays, no reciprocity required)
 * - BOTH: host accepts either a swap or a hosting arrangement
 */
export enum ExchangeMode {
  SWAP = 'swap',
  HOST = 'host',
  BOTH = 'both',
}

/** Lifecycle of an exchange (home-swap / hosting) request. */
export enum ExchangeRequestStatus {
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  DECLINED = 'declined',
  CANCELLED = 'cancelled',
  COMPLETED = 'completed',
}

/** Vacation-rental cancellation policy presets (Airbnb-style). */
export enum CancellationPolicy {
  FLEXIBLE = 'flexible',
  MODERATE = 'moderate',
  STRICT = 'strict',
  SUPER_STRICT = 'super_strict',
}

/** ISO-8601 timestamp string (e.g. `2026-05-28T12:34:56.000Z`). */
export type ISODate = string;

/**
 * A single calendar window for a property. Empty arrays mean "always available".
 * Windows MUST be inclusive of start and exclusive of end (half-open intervals)
 * so that adjacent reservations don't collide.
 */
export interface AvailabilityWindow {
  start: ISODate;
  end: ISODate;
  status: AvailabilityWindowStatus;
}

/** The most windows one calendar may carry in a single replace. */
export const AVAILABILITY_WINDOWS_MAX = 500;

/** The longest private note a host may keep on one calendar window. */
export const AVAILABILITY_WINDOW_REASON_MAX_LENGTH = 500;

/**
 * A calendar window as its OWNER writes and reads it: the public
 * {@link AvailabilityWindow} plus the host's private note on why the dates are
 * closed. Sent on `PUT /api/properties/:id` (`availabilityWindows[]`) and served
 * back only on the owner's own read of the listing (`GET /api/properties/:id`
 * signed in as the owner); never on the public calendar
 * (`GET /api/properties/:id/availability`) or any non-owner listing body.
 */
export interface OwnerAvailabilityWindow extends AvailabilityWindow {
  /** The row id, present on a read. Ignored on a write. */
  id?: string;
  /** At most {@link AVAILABILITY_WINDOW_REASON_MAX_LENGTH} characters; absent when the host wrote none. */
  reason?: string | null;
}

/**
 * The answer of `PUT /api/properties/:id/availability-windows`: the listing
 * calendar as its owner reads it back after the replace.
 */
export interface ListingAvailabilityCalendar {
  propertyId: string;
  availabilityWindows: OwnerAvailabilityWindow[];
}

export enum EmploymentStatus {
  EMPLOYED = 'employed',
  SELF_EMPLOYED = 'self_employed',
  STUDENT = 'student',
  RETIRED = 'retired',
  UNEMPLOYED = 'unemployed',
  OTHER = 'other',
}

export enum LeaseDuration {
  MONTHLY = 'monthly',
  THREE_MONTHS = '3_months',
  SIX_MONTHS = '6_months',
  YEARLY = 'yearly',
  FLEXIBLE = 'flexible',
}

export enum ReferenceRelationship {
  LANDLORD = 'landlord',
  EMPLOYER = 'employer',
  PERSONAL = 'personal',
  OTHER = 'other',
}

export enum ReasonForLeaving {
  LEASE_ENDED = 'lease_ended',
  BOUGHT_HOME = 'bought_home',
  JOB_RELOCATION = 'job_relocation',
  FAMILY_REASONS = 'family_reasons',
  UPGRADE = 'upgrade',
  OTHER = 'other',
}

export enum ProfileVisibility {
  PUBLIC = 'public',
  PRIVATE = 'private',
  CONTACTS_ONLY = 'contacts_only',
}

export enum GenderPreference {
  MALE = 'male',
  FEMALE = 'female',
  ANY = 'any',
}

// Common interfaces
export interface Coordinates {
  lat: number;
  lng: number;
}

export interface GeoJSONPoint {
  type: 'Point';
  coordinates: [number, number]; // [longitude, latitude]
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  error?: string;
  data?: T;
}

export interface Timestamps {
  createdAt: string;
  updatedAt: string;
}

export interface Location {
  city: string;
  state: string;
  country?: string;
  radius?: number;
}

// Utility types
export type Optional<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
export type RequiredFields<T, K extends keyof T> = T & Required<Pick<T, K>>;
export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};
