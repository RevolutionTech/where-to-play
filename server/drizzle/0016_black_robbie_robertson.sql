ALTER TABLE "bgg"."plays" ADD COLUMN "player_count" smallint;--> statement-breakpoint
ALTER TABLE "bgg"."plays" ADD CONSTRAINT "plays_player_count_positive" CHECK ("bgg"."plays"."player_count" > 0);