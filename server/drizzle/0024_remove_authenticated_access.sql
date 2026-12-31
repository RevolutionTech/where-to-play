DROP POLICY "categories_select_authenticated" ON "bgg"."categories" CASCADE;--> statement-breakpoint
DROP POLICY "collection_games_select_authenticated" ON "where_to_play"."collection_games" CASCADE;--> statement-breakpoint
DROP POLICY "collection_items_select_authenticated" ON "bgg"."collection_items" CASCADE;--> statement-breakpoint
DROP POLICY "collections_select_authenticated" ON "where_to_play"."collections" CASCADE;--> statement-breakpoint
DROP POLICY "families_select_authenticated" ON "bgg"."families" CASCADE;--> statement-breakpoint
DROP POLICY "game_categories_select_authenticated" ON "bgg"."game_categories" CASCADE;--> statement-breakpoint
DROP POLICY "game_families_select_authenticated" ON "bgg"."game_families" CASCADE;--> statement-breakpoint
DROP POLICY "game_mechanics_select_authenticated" ON "bgg"."game_mechanics" CASCADE;--> statement-breakpoint
DROP POLICY "game_names_select_authenticated" ON "bgg"."game_names" CASCADE;--> statement-breakpoint
DROP POLICY "game_tags_select_authenticated" ON "bgg"."game_tags" CASCADE;--> statement-breakpoint
DROP POLICY "games_select_authenticated" ON "bgg"."games" CASCADE;--> statement-breakpoint
DROP POLICY "mechanics_select_authenticated" ON "bgg"."mechanics" CASCADE;--> statement-breakpoint
DROP POLICY "player_count_votes_select_authenticated" ON "bgg"."player_count_votes" CASCADE;--> statement-breakpoint
DROP POLICY "plays_select_authenticated" ON "bgg"."plays" CASCADE;--> statement-breakpoint
DROP POLICY "publishers_select_authenticated" ON "bgg"."publishers" CASCADE;--> statement-breakpoint
DROP POLICY "sync_runs_select_authenticated" ON "bgg"."sync_runs" CASCADE;--> statement-breakpoint
DROP POLICY "users_select_authenticated" ON "bgg"."users" CASCADE;--> statement-breakpoint
-- Any user can sign in with Google and get this role, so it must not read these schemas.
REVOKE ALL ON ALL TABLES IN SCHEMA "bgg", "where_to_play" FROM authenticated;--> statement-breakpoint
REVOKE ALL ON SCHEMA "bgg", "where_to_play" FROM authenticated;
