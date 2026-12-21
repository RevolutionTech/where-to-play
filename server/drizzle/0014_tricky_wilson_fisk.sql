-- Supabase has the "authenticated" and "anon" roles. A plain PostgreSQL database, such as the
-- local and CI databases, has neither, and the policies below need "authenticated". On Supabase
-- this does nothing. "anon" exists so that tests can check that it gets nothing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "where_to_play"."bgg_tag_removals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "where_to_play"."collection_games" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "where_to_play"."collections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "where_to_play"."unmatched_names" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "collection_games_select_authenticated" ON "where_to_play"."collection_games" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
CREATE POLICY "collections_select_authenticated" ON "where_to_play"."collections" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
-- A policy alone gives no access. The role also needs USAGE on the schema and SELECT on the table.
-- Only these two tables get a grant. Every other table in the schema stays closed to the role.
GRANT USAGE ON SCHEMA "where_to_play" TO authenticated;
--> statement-breakpoint
GRANT SELECT ON "where_to_play"."collections", "where_to_play"."collection_games" TO authenticated;
--> statement-breakpoint
-- Drizzle's migrator connects as the table owner, which RLS does not limit, so it still works.
ALTER TABLE "drizzle"."__drizzle_migrations" ENABLE ROW LEVEL SECURITY;
