-- Supabase has the "authenticated" role. A plain PostgreSQL database, such as the local and CI
-- databases, does not, and the policies below need it. On Supabase this does nothing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
-- Row counts before the move. The check after the move compares against them.
CREATE TEMP TABLE bgg_move_counts ON COMMIT DROP AS
SELECT
  (SELECT count(*) FROM where_to_play.games) AS games,
  (SELECT count(*) FROM where_to_play.game_names) AS game_names,
  (SELECT count(*) FROM where_to_play.collection_games) AS collection_games;
--> statement-breakpoint
-- Games with no BGG ID have no place in "bgg", and nothing may drop them without a person's decision.
DO $$
BEGIN
  IF EXISTS (SELECT FROM where_to_play.games WHERE bgg_id IS NULL) THEN
    RAISE EXCEPTION 'where_to_play.games has games with no bgg_id. Remove them before this migration.';
  END IF;
END $$;
--> statement-breakpoint
CREATE SCHEMA "bgg";
--> statement-breakpoint
CREATE TYPE "bgg"."game_type" AS ENUM('base_game', 'expansion');
--> statement-breakpoint
CREATE TABLE "bgg"."collection_items" (
	"collection_item_id" bigint PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"bgg_id" integer NOT NULL,
	"own" boolean DEFAULT false NOT NULL,
	"prev_owned" boolean DEFAULT false NOT NULL,
	"for_trade" boolean DEFAULT false NOT NULL,
	"want" boolean DEFAULT false NOT NULL,
	"want_to_play" boolean DEFAULT false NOT NULL,
	"want_to_buy" boolean DEFAULT false NOT NULL,
	"wishlist" boolean DEFAULT false NOT NULL,
	"preordered" boolean DEFAULT false NOT NULL,
	"user_rating" real,
	"inventory_location" text,
	"acquisition_date" date
);
--> statement-breakpoint
CREATE TABLE "bgg"."families" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bgg"."game_families" (
	"bgg_id" integer NOT NULL,
	"family_id" integer NOT NULL,
	CONSTRAINT "game_families_bgg_id_family_id_pk" PRIMARY KEY("bgg_id","family_id")
);
--> statement-breakpoint
CREATE TABLE "bgg"."game_mechanics" (
	"bgg_id" integer NOT NULL,
	"mechanic_id" integer NOT NULL,
	CONSTRAINT "game_mechanics_bgg_id_mechanic_id_pk" PRIMARY KEY("bgg_id","mechanic_id")
);
--> statement-breakpoint
CREATE TABLE "bgg"."game_names" (
	"bgg_id" integer NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text GENERATED ALWAYS AS (btrim(regexp_replace(regexp_replace(lower(name), '[''‘’]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'))) STORED NOT NULL,
	CONSTRAINT "game_names_name_normalized_unique" UNIQUE("name_normalized")
);
--> statement-breakpoint
CREATE TABLE "bgg"."game_tags" (
	"username" text NOT NULL,
	"bgg_id" integer NOT NULL,
	"tag" text NOT NULL,
	CONSTRAINT "game_tags_username_bgg_id_tag_pk" PRIMARY KEY("username","bgg_id","tag")
);
--> statement-breakpoint
CREATE TABLE "bgg"."games" (
	"bgg_id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"year_published" smallint,
	"description" text,
	"min_players" smallint,
	"max_players" smallint,
	"min_playtime_minutes" integer,
	"max_playtime_minutes" integer,
	"bgg_rating" real,
	"bgg_rank" integer,
	"type" "bgg"."game_type",
	"weight" real,
	"image_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bgg"."mechanics" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bgg"."player_count_votes" (
	"bgg_id" integer NOT NULL,
	"player_count" smallint NOT NULL,
	"is_plus" boolean DEFAULT false NOT NULL,
	"best_votes" integer DEFAULT 0 NOT NULL,
	"recommended_votes" integer DEFAULT 0 NOT NULL,
	"not_recommended_votes" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "player_count_votes_bgg_id_player_count_is_plus_pk" PRIMARY KEY("bgg_id","player_count","is_plus")
);
--> statement-breakpoint
CREATE TABLE "bgg"."plays" (
	"play_id" bigint PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"bgg_id" integer NOT NULL,
	"played_on" date,
	"quantity" integer DEFAULT 1 NOT NULL,
	"location" text
);
--> statement-breakpoint
CREATE TABLE "bgg"."sync_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bgg"."sync_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "bgg"."users" (
	"username" text PRIMARY KEY NOT NULL,
	"synced_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bgg"."collection_items" ADD CONSTRAINT "collection_items_username_users_username_fk" FOREIGN KEY ("username") REFERENCES "bgg"."users"("username") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."collection_items" ADD CONSTRAINT "collection_items_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_families" ADD CONSTRAINT "game_families_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_families" ADD CONSTRAINT "game_families_family_id_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "bgg"."families"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_mechanics" ADD CONSTRAINT "game_mechanics_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_mechanics" ADD CONSTRAINT "game_mechanics_mechanic_id_mechanics_id_fk" FOREIGN KEY ("mechanic_id") REFERENCES "bgg"."mechanics"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_names" ADD CONSTRAINT "game_names_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_tags" ADD CONSTRAINT "game_tags_username_users_username_fk" FOREIGN KEY ("username") REFERENCES "bgg"."users"("username") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."game_tags" ADD CONSTRAINT "game_tags_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."player_count_votes" ADD CONSTRAINT "player_count_votes_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."plays" ADD CONSTRAINT "plays_username_users_username_fk" FOREIGN KEY ("username") REFERENCES "bgg"."users"("username") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "bgg"."plays" ADD CONSTRAINT "plays_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "collection_items_username_idx" ON "bgg"."collection_items" USING btree ("username");
--> statement-breakpoint
CREATE INDEX "collection_items_bgg_id_idx" ON "bgg"."collection_items" USING btree ("bgg_id");
--> statement-breakpoint
CREATE INDEX "game_names_name_normalized_trgm_idx" ON "bgg"."game_names" USING gin ("name_normalized" extensions.gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX "game_names_bgg_id_idx" ON "bgg"."game_names" USING btree ("bgg_id");
--> statement-breakpoint
CREATE INDEX "plays_username_idx" ON "bgg"."plays" USING btree ("username");
--> statement-breakpoint
CREATE INDEX "plays_bgg_id_idx" ON "bgg"."plays" USING btree ("bgg_id");
--> statement-breakpoint
INSERT INTO "bgg"."games" (
  "bgg_id", "name", "year_published", "description", "min_players", "max_players",
  "min_playtime_minutes", "max_playtime_minutes", "bgg_rating", "bgg_rank", "created_at", "updated_at"
)
SELECT
  "bgg_id", "name", "year_published", "description", "min_players", "max_players",
  "min_playtime_minutes", "max_playtime_minutes", "bgg_rating", "bgg_rank", "created_at", "updated_at"
FROM "where_to_play"."games";
--> statement-breakpoint
INSERT INTO "bgg"."game_names" ("bgg_id", "name")
SELECT g."bgg_id", n."name"
FROM "where_to_play"."game_names" n
JOIN "where_to_play"."games" g ON g."id" = n."game_id";
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" ADD COLUMN "bgg_id" integer;
--> statement-breakpoint
UPDATE "where_to_play"."collection_games" cg
SET "bgg_id" = g."bgg_id"
FROM "where_to_play"."games" g
WHERE g."id" = cg."game_id";
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" ALTER COLUMN "bgg_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" DROP CONSTRAINT "collection_games_game_id_games_id_fk";
--> statement-breakpoint
DROP INDEX "where_to_play"."collection_games_game_id_idx";
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" DROP CONSTRAINT "collection_games_collection_id_game_id_pk";
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" DROP COLUMN "game_id";
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" ADD CONSTRAINT "collection_games_collection_id_bgg_id_pk" PRIMARY KEY("collection_id","bgg_id");
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" ADD CONSTRAINT "collection_games_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "collection_games_bgg_id_idx" ON "where_to_play"."collection_games" USING btree ("bgg_id");
--> statement-breakpoint
-- A failed check rolls back the whole migration, so the old tables stay until the data is proven.
DO $$
DECLARE
  before_move bgg_move_counts%ROWTYPE;
BEGIN
  SELECT * INTO before_move FROM bgg_move_counts;
  IF (SELECT count(*) FROM bgg.games) <> before_move.games THEN
    RAISE EXCEPTION 'bgg.games has % rows, expected %', (SELECT count(*) FROM bgg.games), before_move.games;
  END IF;
  IF (SELECT count(*) FROM bgg.game_names) <> before_move.game_names THEN
    RAISE EXCEPTION 'bgg.game_names has % rows, expected %', (SELECT count(*) FROM bgg.game_names), before_move.game_names;
  END IF;
  IF (SELECT count(*) FROM where_to_play.collection_games) <> before_move.collection_games THEN
    RAISE EXCEPTION 'collection_games has % rows, expected %', (SELECT count(*) FROM where_to_play.collection_games), before_move.collection_games;
  END IF;
END $$;
--> statement-breakpoint
DROP TABLE "where_to_play"."game_names";
--> statement-breakpoint
DROP TABLE "where_to_play"."games";
--> statement-breakpoint
ALTER TABLE "bgg"."collection_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."families" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."game_families" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."game_mechanics" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."game_names" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."game_tags" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."games" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."mechanics" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."player_count_votes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."plays" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."sync_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bgg"."users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "collection_items_select_authenticated" ON "bgg"."collection_items" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "families_select_authenticated" ON "bgg"."families" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "game_families_select_authenticated" ON "bgg"."game_families" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "game_mechanics_select_authenticated" ON "bgg"."game_mechanics" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "game_names_select_authenticated" ON "bgg"."game_names" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "game_tags_select_authenticated" ON "bgg"."game_tags" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "games_select_authenticated" ON "bgg"."games" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "mechanics_select_authenticated" ON "bgg"."mechanics" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "player_count_votes_select_authenticated" ON "bgg"."player_count_votes" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "plays_select_authenticated" ON "bgg"."plays" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "sync_runs_select_authenticated" ON "bgg"."sync_runs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "users_select_authenticated" ON "bgg"."users" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
-- A policy alone gives no access. The role also needs the privileges. Reads only: no write
-- privilege is granted, so other apps cannot change this data.
GRANT USAGE ON SCHEMA "bgg" TO authenticated;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "bgg" TO authenticated;
