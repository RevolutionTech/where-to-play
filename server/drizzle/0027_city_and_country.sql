ALTER TABLE "where_to_play"."collections" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "where_to_play"."collections" ADD COLUMN "country" text;--> statement-breakpoint
-- "City, ST" with the code of a US state or DC is in the USA, and the city keeps the state.
-- In each other location, the last part is the country, for example "London, England, UK".
UPDATE "where_to_play"."collections"
SET "city" = CASE
      WHEN "location" ~ '^[^,]+, (AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)$'
      THEN "location"
      ELSE substring("location" from '^(.*), [^,]*$')
    END,
    "country" = CASE
      WHEN "location" ~ '^[^,]+, (AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)$'
      THEN 'USA'
      ELSE substring("location" from '^.*, ([^,]*)$')
    END
WHERE "location" IS NOT NULL;--> statement-breakpoint
-- The next statements drop "location", so a value that did not split must stop the migration.
DO $$
DECLARE
  unsplit text;
BEGIN
  SELECT string_agg("slug", ', ') INTO unsplit
  FROM "where_to_play"."collections"
  WHERE "location" IS NOT NULL
    AND ("city" IS NULL OR "country" IS NULL OR "city" !~ '[^[:space:]]' OR "country" !~ '[^[:space:]]');
  IF unsplit IS NOT NULL THEN
    -- The deploy log is public, so name only the slugs, and not the locations.
    RAISE EXCEPTION 'The locations of these collections do not split into a city and a country: %', unsplit;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "where_to_play"."collections" DROP COLUMN "location";--> statement-breakpoint
ALTER TABLE "where_to_play"."collections" ADD COLUMN "location" text GENERATED ALWAYS AS ("where_to_play"."collections"."city" || ', ' || "where_to_play"."collections"."country") STORED;--> statement-breakpoint
ALTER TABLE "where_to_play"."collections" ADD CONSTRAINT "collections_city_and_country" CHECK (("where_to_play"."collections"."city" is null and "where_to_play"."collections"."country" is null) or ("where_to_play"."collections"."city" is not null and "where_to_play"."collections"."country" is not null and "where_to_play"."collections"."city" ~ '[^[:space:]]' and "where_to_play"."collections"."country" ~ '[^[:space:]]'));
