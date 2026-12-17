-- oxy:deploy-phase=pre
-- The host's private note on a calendar window ("family visit", "repairs").
-- Additive: one nullable column, no default, no CHECK, so it is a catalogue-only
-- change on a table with production rows and the old image never names it.
ALTER TABLE "property_availability_windows" ADD COLUMN "reason" text;
