CREATE TABLE "where_to_play"."favorite_collections" (
	"user_id" uuid NOT NULL,
	"collection_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "favorite_collections_user_id_collection_id_pk" PRIMARY KEY("user_id","collection_id")
);
--> statement-breakpoint
ALTER TABLE "where_to_play"."favorite_collections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "where_to_play"."favorite_digital_platforms" (
	"user_id" uuid NOT NULL,
	"bgg_family_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "favorite_digital_platforms_user_id_bgg_family_id_pk" PRIMARY KEY("user_id","bgg_family_id")
);
--> statement-breakpoint
ALTER TABLE "where_to_play"."favorite_digital_platforms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "where_to_play"."favorite_collections" ADD CONSTRAINT "favorite_collections_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "where_to_play"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "where_to_play"."favorite_digital_platforms" ADD CONSTRAINT "favorite_digital_platforms_bgg_family_id_families_id_fk" FOREIGN KEY ("bgg_family_id") REFERENCES "bgg"."families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "favorite_collections_collection_id_idx" ON "where_to_play"."favorite_collections" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "favorite_digital_platforms_bgg_family_id_idx" ON "where_to_play"."favorite_digital_platforms" USING btree ("bgg_family_id");