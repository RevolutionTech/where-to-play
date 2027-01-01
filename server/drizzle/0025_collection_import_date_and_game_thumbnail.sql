ALTER TABLE "where_to_play"."collections" ADD COLUMN "last_imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bgg"."games" ADD COLUMN "thumbnail_url" text;