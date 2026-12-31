-- The role can already exist, because the migrations of bg-shortlist create it too. The
-- migration user on Supabase is not a superuser, so it cannot switch to a role that it creates
-- without this grant.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'bg_shortlist_organizer') THEN
    CREATE ROLE bg_shortlist_organizer NOLOGIN;
  END IF;
  EXECUTE format('GRANT bg_shortlist_organizer TO %I WITH INHERIT FALSE, SET TRUE', current_user);
END
$$;--> statement-breakpoint
GRANT USAGE ON SCHEMA "bgg", "where_to_play" TO bg_shortlist_organizer;--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA "bgg" TO bg_shortlist_organizer;--> statement-breakpoint
GRANT SELECT ON "where_to_play"."collections", "where_to_play"."collection_games" TO bg_shortlist_organizer;--> statement-breakpoint
CREATE POLICY "categories_select_bg_shortlist_organizer" ON "bgg"."categories" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "collection_games_select_bg_shortlist_organizer" ON "where_to_play"."collection_games" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "collection_items_select_bg_shortlist_organizer" ON "bgg"."collection_items" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "collections_select_bg_shortlist_organizer" ON "where_to_play"."collections" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "families_select_bg_shortlist_organizer" ON "bgg"."families" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "game_categories_select_bg_shortlist_organizer" ON "bgg"."game_categories" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "game_families_select_bg_shortlist_organizer" ON "bgg"."game_families" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "game_mechanics_select_bg_shortlist_organizer" ON "bgg"."game_mechanics" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "game_names_select_bg_shortlist_organizer" ON "bgg"."game_names" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "game_tags_select_bg_shortlist_organizer" ON "bgg"."game_tags" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "games_select_bg_shortlist_organizer" ON "bgg"."games" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "mechanics_select_bg_shortlist_organizer" ON "bgg"."mechanics" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "player_count_votes_select_bg_shortlist_organizer" ON "bgg"."player_count_votes" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "plays_select_bg_shortlist_organizer" ON "bgg"."plays" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "publishers_select_bg_shortlist_organizer" ON "bgg"."publishers" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "sync_runs_select_bg_shortlist_organizer" ON "bgg"."sync_runs" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);--> statement-breakpoint
CREATE POLICY "users_select_bg_shortlist_organizer" ON "bgg"."users" AS PERMISSIVE FOR SELECT TO "bg_shortlist_organizer" USING (true);