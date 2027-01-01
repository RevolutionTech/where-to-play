CREATE TABLE "where_to_play"."bgg_accounts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "where_to_play"."bgg_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "where_to_play"."want_to_play_games" (
	"user_id" uuid NOT NULL,
	"bgg_id" integer NOT NULL,
	CONSTRAINT "want_to_play_games_user_id_bgg_id_pk" PRIMARY KEY("user_id","bgg_id")
);
--> statement-breakpoint
ALTER TABLE "where_to_play"."want_to_play_games" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "where_to_play"."want_to_play_games" ADD CONSTRAINT "want_to_play_games_user_id_bgg_accounts_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "where_to_play"."bgg_accounts"("user_id") ON DELETE cascade ON UPDATE no action;