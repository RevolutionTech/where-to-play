CREATE TABLE "bgg"."categories" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bgg"."categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bgg"."game_categories" (
	"bgg_id" integer NOT NULL,
	"category_id" integer NOT NULL,
	CONSTRAINT "game_categories_bgg_id_category_id_pk" PRIMARY KEY("bgg_id","category_id")
);
--> statement-breakpoint
ALTER TABLE "bgg"."game_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bgg"."publishers" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bgg"."publishers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bgg"."games" ADD COLUMN "primary_publisher_id" integer;--> statement-breakpoint
ALTER TABLE "bgg"."game_categories" ADD CONSTRAINT "game_categories_bgg_id_games_bgg_id_fk" FOREIGN KEY ("bgg_id") REFERENCES "bgg"."games"("bgg_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bgg"."game_categories" ADD CONSTRAINT "game_categories_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "bgg"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "game_categories_category_id_idx" ON "bgg"."game_categories" USING btree ("category_id");--> statement-breakpoint
ALTER TABLE "bgg"."games" ADD CONSTRAINT "games_primary_publisher_id_publishers_id_fk" FOREIGN KEY ("primary_publisher_id") REFERENCES "bgg"."publishers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "games_primary_publisher_id_idx" ON "bgg"."games" USING btree ("primary_publisher_id");--> statement-breakpoint
CREATE POLICY "categories_select_authenticated" ON "bgg"."categories" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "game_categories_select_authenticated" ON "bgg"."game_categories" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "publishers_select_authenticated" ON "bgg"."publishers" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
--> statement-breakpoint
-- A policy alone gives no access. Migration 0012 granted SELECT only on the tables that existed then.
GRANT SELECT ON "bgg"."categories", "bgg"."game_categories", "bgg"."publishers" TO authenticated;
