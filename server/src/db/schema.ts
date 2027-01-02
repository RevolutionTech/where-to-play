import { type SQL, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgSchema,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// A separate schema keeps the app's tables apart from anything else in the database, and
// Supabase does not expose non-public schemas through its REST API by default.
export const whereToPlay = pgSchema("where_to_play");

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// The "bgg" schema holds data about BoardGameGeek games. This app owns it and the sync that
// writes it. Another app, bg-shortlist, reads it. See docs/decisions/0011-shared-bgg-schema.md.
export const bgg = pgSchema("bgg");

// bg-shortlist switches to this role for its organizer only, so it can read data that signed-in
// users must not. A migration creates the role, so Drizzle must not manage it.
// See docs/decisions/0022-bg-shortlist-organizer-role.md.
const bgShortlistOrganizerRole = pgRole("bg_shortlist_organizer").existing();

/** bg-shortlist reads these tables. Its organizer role can read each row and write none. */
function readableByBgShortlist(tableName: string) {
  return [
    pgPolicy(`${tableName}_select_bg_shortlist_organizer`, {
      for: "select",
      to: bgShortlistOrganizerRole,
      using: sql`true`,
    }),
  ];
}

export const gameType = bgg.enum("game_type", ["base_game", "expansion"]);

export const publishers = bgg.table(
  "publishers",
  {
    // The BGG ID of the publisher.
    id: integer("id").primaryKey(),
    name: text("name").notNull(),
  },
  () => readableByBgShortlist("publishers"),
);

export const games = bgg.table(
  "games",
  {
    bggId: integer("bgg_id").primaryKey(),
    name: text("name").notNull(),
    yearPublished: smallint("year_published"),
    description: text("description"),
    minPlayers: smallint("min_players"),
    maxPlayers: smallint("max_players"),
    minPlaytimeMinutes: integer("min_playtime_minutes"),
    maxPlaytimeMinutes: integer("max_playtime_minutes"),
    bggRating: real("bgg_rating"),
    bggRank: integer("bgg_rank"),
    type: gameType("type"),
    weight: real("weight"),
    imageUrl: text("image_url"),
    thumbnailUrl: text("thumbnail_url"),
    primaryPublisherId: integer("primary_publisher_id").references(() => publishers.id, {
      onDelete: "set null",
    }),
    // When a sync last saved the full thing details (weight, mechanics, families, polls).
    detailsSyncedAt: timestamp("details_synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("games_details_synced_at_idx").on(table.detailsSyncedAt),
    index("games_primary_publisher_id_idx").on(table.primaryPublisherId),
    ...readableByBgShortlist("games"),
  ],
);

/**
 * The rule that decides which names count as the same name. Importers must compare names with
 * this rule in SQL, so that there is only one definition of it.
 *
 * Apostrophes are deleted, because sources often leave them out ("Aeons End" for "Aeon's End").
 * Other punctuation becomes a space, so that "Deck-Building" and "Deck Building" match.
 */
export function normalizeGameName(name: SQL) {
  return sql`btrim(regexp_replace(regexp_replace(lower(${name}), '[''‘’]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'))`;
}

export const gameNames = bgg.table(
  "game_names",
  {
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Unique, so that an importer resolves each name in a source to exactly one game.
    nameNormalized: text("name_normalized")
      .notNull()
      .unique()
      .generatedAlwaysAs(normalizeGameName(sql.raw("name"))),
  },
  (table) => [
    index("game_names_name_normalized_trgm_idx").using(
      "gin",
      // pg_trgm lives in the "extensions" schema, as on Supabase, which is not always on the
      // search_path.
      sql`${table.nameNormalized} extensions.gin_trgm_ops`,
    ),
    index("game_names_bgg_id_idx").on(table.bggId),
    ...readableByBgShortlist("game_names"),
  ],
);

export const mechanics = bgg.table(
  "mechanics",
  {
    // The BGG ID of the mechanic.
    id: integer("id").primaryKey(),
    name: text("name").notNull(),
  },
  () => readableByBgShortlist("mechanics"),
);

export const gameMechanics = bgg.table(
  "game_mechanics",
  {
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    mechanicId: integer("mechanic_id")
      .notNull()
      .references(() => mechanics.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.bggId, table.mechanicId] }),
    ...readableByBgShortlist("game_mechanics"),
  ],
);

export const families = bgg.table(
  "families",
  {
    // The BGG ID of the family.
    id: integer("id").primaryKey(),
    name: text("name").notNull(),
  },
  () => readableByBgShortlist("families"),
);

export const gameFamilies = bgg.table(
  "game_families",
  {
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    familyId: integer("family_id")
      .notNull()
      .references(() => families.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.bggId, table.familyId] }),
    ...readableByBgShortlist("game_families"),
  ],
);

export const categories = bgg.table(
  "categories",
  {
    // The BGG ID of the category.
    id: integer("id").primaryKey(),
    name: text("name").notNull(),
  },
  () => readableByBgShortlist("categories"),
);

export const gameCategories = bgg.table(
  "game_categories",
  {
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.bggId, table.categoryId] }),
    index("game_categories_category_id_idx").on(table.categoryId),
    ...readableByBgShortlist("game_categories"),
  ],
);

export const playerCountVotes = bgg.table(
  "player_count_votes",
  {
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    playerCount: smallint("player_count").notNull(),
    // True for the vote on "this number of players or more".
    isPlus: boolean("is_plus").notNull().default(false),
    bestVotes: integer("best_votes").notNull().default(0),
    recommendedVotes: integer("recommended_votes").notNull().default(0),
    notRecommendedVotes: integer("not_recommended_votes").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.bggId, table.playerCount, table.isPlus] }),
    ...readableByBgShortlist("player_count_votes"),
  ],
);

export const users = bgg.table(
  "users",
  {
    username: text("username").primaryKey(),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
  },
  () => readableByBgShortlist("users"),
);

export const collectionItems = bgg.table(
  "collection_items",
  {
    // The "collid" of the item in the BGG collection.
    collectionItemId: bigint("collection_item_id", { mode: "number" }).primaryKey(),
    username: text("username")
      .notNull()
      .references(() => users.username, { onDelete: "cascade" }),
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    own: boolean("own").notNull().default(false),
    prevOwned: boolean("prev_owned").notNull().default(false),
    forTrade: boolean("for_trade").notNull().default(false),
    want: boolean("want").notNull().default(false),
    wantToPlay: boolean("want_to_play").notNull().default(false),
    wantToBuy: boolean("want_to_buy").notNull().default(false),
    wishlist: boolean("wishlist").notNull().default(false),
    preordered: boolean("preordered").notNull().default(false),
    userRating: real("user_rating"),
    inventoryLocation: text("inventory_location"),
    acquisitionDate: date("acquisition_date"),
  },
  (table) => [
    index("collection_items_username_idx").on(table.username),
    index("collection_items_bgg_id_idx").on(table.bggId),
    ...readableByBgShortlist("collection_items"),
  ],
);

export const plays = bgg.table(
  "plays",
  {
    playId: bigint("play_id", { mode: "number" }).primaryKey(),
    username: text("username")
      .notNull()
      .references(() => users.username, { onDelete: "cascade" }),
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    playedOn: date("played_on"),
    quantity: integer("quantity").notNull().default(1),
    location: text("location"),
    playerCount: smallint("player_count"),
  },
  (table) => [
    check("plays_player_count_positive", sql`${table.playerCount} > 0`),
    index("plays_username_idx").on(table.username),
    index("plays_bgg_id_idx").on(table.bggId),
    ...readableByBgShortlist("plays"),
  ],
);

export const gameTags = bgg.table(
  "game_tags",
  {
    username: text("username")
      .notNull()
      .references(() => users.username, { onDelete: "cascade" }),
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.username, table.bggId, table.tag] }),
    ...readableByBgShortlist("game_tags"),
  ],
);

export const syncRuns = bgg.table(
  "sync_runs",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    job: text("job").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull(),
    error: text("error"),
  },
  () => readableByBgShortlist("sync_runs"),
);

export const collectionKind = whereToPlay.enum("collection_kind", [
  "cafe",
  "convention",
  "individual",
]);

export const sourceKind = whereToPlay.enum("source_kind", [
  "airtable_shared_page",
  "bgg_collection",
  "cardboard_connect",
  "csv",
  "framer_page",
  "google_sheet",
  "graphql",
  "json_api",
  "notion_database",
  "page_script",
  "pdf",
  "tabletop_events",
  "web_page",
]);

export type ScraperRule = {
  element: string;
  attributes?: Record<string, string | string[]>;
};

export type JsonCondition =
  | { path: string; greaterThan: number }
  | { path: string; notContains: string }
  | { path: string; some: { path: string; equals: string | number } };

export type CsvCondition = { column: string; equals: string };

export type FramerCondition = { field: string; endsWith: string };

export type SourceConfigByKind = {
  // The link to a shared Airtable Interface page, or its embed link.
  airtable_shared_page: { url: string };
  bgg_collection: { username: string };
  cardboard_connect: { instanceId: string };
  // Columns are header names from the first row. bggIdColumn holds a BGG ID or a link to the game on BGG.
  csv: { url: string; nameColumn: string; bggIdColumn?: string; where?: CsvCondition[] };
  // nameField and each condition field are CMS field IDs from the handover data that a Framer page embeds.
  framer_page: { url: string; nameField: string; where?: FramerCondition[] };
  google_sheet: { url: string; sheetName?: string };
  // A GraphQL API, with paths as for json_api. headers must hold public values only, because other apps can read this config.
  graphql: {
    url: string;
    query: string;
    headers?: Record<string, string>;
    itemsPath: string;
    namePath: string;
    bggIdPath?: string;
    where?: JsonCondition[];
    // The path to a standard { hasNextPage endCursor } object. The query must then declare $cursor.
    pageInfoPath?: string;
  };
  // Each path is a dot-separated list of object keys. With no itemsPath, the response is the array.
  json_api: {
    url: string;
    itemsPath?: string;
    namePath: string;
    bggIdPath?: string;
    where?: JsonCondition[];
    // Reads a paged API: requests the URL with this query parameter set to start, start + 1, and so on, until a page has no items.
    // totalPagesHeader names the response header that holds the number of pages. totalItemsPath is the path to the number of
    // items in the body of each page. With one of these, the source requests no page after the last one.
    pagination?: { param: string; start: number } & (
      | { totalPagesHeader?: string; totalItemsPath?: never }
      | { totalPagesHeader?: never; totalItemsPath?: string }
    );
    // The names are HTML text, so the source removes the markup and decodes the character references.
    nameFormat?: "html";
    // For an API that needs a token that the site gives to each visitor. Before the list, the source gets url, and sends the
    // string at tokenPath in the request header that header names. The token can expire, so the config cannot hold it.
    tokenRequest?: { url: string; tokenPath: string; header: string };
  } & (
    | // Sends a POST with these fields as a form body, for APIs that return the list only to a form.
    { form?: Record<string, string>; jsonBody?: never }
    // Sends a POST with this value as a JSON body.
    | { form?: never; jsonBody?: Record<string, unknown> }
  );
  // A public Notion link to a database view, with ?v=<view id>. A notion.site link or an /ebd/ embed link both work.
  notion_database: { url: string };
  // A JSON list that a site bundles into one of its scripts. url is the page, because script names change at each site build. Paths are as for json_api.
  page_script: { url: string; namePath: string; bggIdPath?: string; where?: JsonCondition[] };
  // Each line of text is one game name. fontSize keeps only the lines in this range, in points, to leave out headings.
  pdf: { url: string; fontSize?: { min: number; max: number } };
  tabletop_events: { username: string; libraryId: string };
  // nextPageRule selects the link to the next page of a list that has more than one page.
  // pagination is for such a list with no such link. It requests the URL with this query parameter set to start, start + step, and so on, until a page has no games. step is 1 by default. A list that pages by offset needs a larger step.
  // form sends these fields as the form body of a POST. The pagination parameter is then one of the form fields, not a query parameter.
  // htmlPath is for a response that is JSON: the dot-separated path to the string that holds the HTML.
  // removeRule removes the elements that it selects inside each game element, before the source reads the name. For example, it removes a shelf code in a child <strong>.
  web_page: {
    url: string;
    htmlPath?: string;
    scraperRules: ScraperRule[];
    removeRule?: ScraperRule;
  } & (
    | {
        nextPageRule?: ScraperRule;
        // A link is a GET, so a list with a next page rule takes no form.
        form?: never;
        pagination?: never;
      }
    | {
        nextPageRule?: never;
        form?: Record<string, string>;
        pagination?: { param: string; start: number; step?: number };
      }
  );
};

export type SourceConfig = SourceConfigByKind[keyof SourceConfigByKind];

// bg-shortlist reads "collections" and "collection_games".
// See docs/decisions/0013-shared-collections-read-access.md and 0022-bg-shortlist-organizer-role.md.
export const collections = whereToPlay.table(
  "collections",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    kind: collectionKind("kind").notNull(),
    // The public site must never show a private collection or its name.
    isPrivate: boolean("is_private").notNull().default(false),
    websiteUrl: text("website_url"),
    // The city can include a state or province, for example "Oakland, CA".
    city: text("city"),
    // The site filters by exact country name, so each country has one spelling: "USA", "UK".
    country: text("country"),
    // Kept for bg-shortlist, which reads it. See docs/decisions/0034-city-and-country.md.
    location: text("location").generatedAlwaysAs(
      (): SQL => sql`${collections.city} || ', ' || ${collections.country}`,
    ),
    bggTag: text("bgg_tag").unique(),
    sourceKind: sourceKind("source_kind").notNull(),
    sourceConfig: jsonb("source_config").$type<SourceConfig>().notNull(),
    // Null means that no import has succeeded since the database got this column.
    lastImportedAt: timestamp("last_imported_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    // A check passes when it is NULL, so each case tests for null explicitly.
    check(
      "collections_city_and_country",
      sql`(${table.city} is null and ${table.country} is null) or (${table.city} is not null and ${table.country} is not null and ${table.city} ~ '[^[:space:]]' and ${table.country} ~ '[^[:space:]]')`,
    ),
    ...readableByBgShortlist("collections"),
  ],
);

export const collectionGames = whereToPlay.table(
  "collection_games",
  {
    collectionId: bigint("collection_id", { mode: "number" })
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    bggId: integer("bgg_id")
      .notNull()
      .references(() => games.bggId, { onDelete: "cascade" }),
    // Null until BGG confirms the collection's tag on the game. Each tag sync tries the nulls again.
    bggTaggedAt: timestamp("bgg_tagged_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.bggId] }),
    index("collection_games_bgg_id_idx").on(table.bggId),
    ...readableByBgShortlist("collection_games"),
  ],
);

/**
 * BGG tags to remove from games that left a collection. A row stays until BGG confirms the
 * removal, so each tag sync tries a failed removal again. A sync handles only the tags of
 * current collections, so a deleted collection leaves its old tags on BGG; only an audit of the
 * tags on BGG finds them. A collection upsert that changes `bgg_tag` deletes the rows of the old
 * tag, and BGG keeps that tag until a person removes it.
 */
export const bggTagRemovals = whereToPlay
  .table(
    "bgg_tag_removals",
    {
      bggTag: text("bgg_tag").notNull(),
      bggId: integer("bgg_id").notNull(),
      createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [primaryKey({ columns: [table.bggTag, table.bggId] })],
  )
  // No policy: the roles of bg-shortlist have USAGE on the schema, and this table stays closed to them.
  .enableRLS();

export const unmatchedNameStatus = whereToPlay.enum("unmatched_name_status", [
  // Waiting for a person to match it to a game. Importers search BGG for it again on each run.
  "pending",
  // Not a game, for example "Deck of cards". Importers leave it out of collections.
  "ignored",
]);

/** Names from collection sources that do not resolve to a game. */
export const unmatchedNames = whereToPlay
  .table("unmatched_names", {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized")
      .notNull()
      .unique()
      .generatedAlwaysAs(normalizeGameName(sql.raw("name"))),
    status: unmatchedNameStatus("status").notNull().default("pending"),
    ...timestamps,
  })
  // No policy: the roles of bg-shortlist have USAGE on the schema, and this table stays closed to them.
  .enableRLS();

// The favorites of the signed-in users. "userId" is the ID of a Supabase Auth user. It has no
// foreign key, because plain PostgreSQL has no "auth" schema.
// See docs/decisions/0024-sign-in-and-favorites.md.
export const favoriteCollections = whereToPlay
  .table(
    "favorite_collections",
    {
      userId: uuid("user_id").notNull(),
      collectionId: bigint("collection_id", { mode: "number" })
        .notNull()
        .references(() => collections.id, { onDelete: "cascade" }),
      createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      primaryKey({ columns: [table.userId, table.collectionId] }),
      index("favorite_collections_collection_id_idx").on(table.collectionId),
    ],
  )
  // No policy: only the server reads this table.
  .enableRLS();

export const favoriteDigitalPlatforms = whereToPlay
  .table(
    "favorite_digital_platforms",
    {
      userId: uuid("user_id").notNull(),
      // A "Digital Implementations: " family on BGG.
      bggFamilyId: integer("bgg_family_id")
        .notNull()
        .references(() => families.id, { onDelete: "cascade" }),
      createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      primaryKey({ columns: [table.userId, table.bggFamilyId] }),
      index("favorite_digital_platforms_bgg_family_id_idx").on(table.bggFamilyId),
    ],
  )
  // No policy: only the server reads this table.
  .enableRLS();

// The BoardGameGeek username that a signed-in user linked, and a copy of that user's
// "Want to Play" list. See docs/decisions/0027-bgg-account-link.md.
export const bggAccounts = whereToPlay
  .table("bgg_accounts", {
    userId: uuid("user_id").primaryKey(),
    username: text("username").notNull(),
    /** When the list was last read from BGG. */
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  })
  // No policy: only the server reads this table.
  .enableRLS();

export const wantToPlayGames = whereToPlay
  .table(
    "want_to_play_games",
    {
      userId: uuid("user_id")
        .notNull()
        .references(() => bggAccounts.userId, { onDelete: "cascade" }),
      // No foreign key to "bgg.games": the list can have games that we do not store yet. They
      // match as soon as a collection adds them.
      bggId: integer("bgg_id").notNull(),
    },
    (table) => [primaryKey({ columns: [table.userId, table.bggId] })],
  )
  // No policy: only the server reads this table.
  .enableRLS();
