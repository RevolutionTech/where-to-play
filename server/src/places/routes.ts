import { and, asc, count, eq, exists, like, or, type SQL, sql } from "drizzle-orm";
import { Hono } from "hono";
import { validator } from "hono/validator";
import type { AccessTokenVerifier } from "../auth/access-token";
import { createSignedInOnly } from "../auth/signed-in-only";
import { DIGITAL_IMPLEMENTATION_PREFIX, toDigitalImplementations } from "../bgg/client";
import { findBggAccount } from "../bgg-account/accounts";
import type { Database } from "../db/client";
import { type CollectionVisibility, visibleCollections } from "../db/collection-visibility";
import {
  collectionGames,
  collections,
  families,
  gameNames,
  games,
  normalizeGameName,
  wantToPlayGames,
} from "../db/schema";
import { privateNoStore } from "../private-no-store";
import { PUBLIC_CACHE_CONTROL } from "../public-cache-control";

export type PlacesDependencies = {
  db: Database;
  verifyAccessToken: AccessTokenVerifier;
  visibility: CollectionVisibility;
};

export const COLLECTION_GAMES_PAGE_SIZE = 20;

/** The largest value of a Postgres "integer". */
const MAX_INTEGER = 2_147_483_647;

const listedCollectionFields = {
  slug: collections.slug,
  name: collections.name,
  kind: collections.kind,
  websiteUrl: collections.websiteUrl,
  location: collections.location,
  isPrivate: collections.isPrivate,
};

const collectionNotFound = { error: "Collection not found." as const };

type CollectionGamesSort = "name" | "rating";

// Hono derives the client's query parameter names from these keys, and makes the optional keys
// optional for the client too.
type CollectionGamesQuery = {
  q?: string;
  expansions?: boolean;
  players?: number;
  maxPlaytime?: number;
  /** Keep only games on the "Want to Play" list of the user. */
  wantToPlay?: boolean;
  sort?: CollectionGamesSort;
  page?: number;
};

/** Returns undefined for a missing value, and null for a value that is not valid. */
function positiveInteger(value: unknown) {
  if (value === undefined) return undefined;
  const number = typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isInteger(number) && number >= 1 && number <= MAX_INTEGER ? number : null;
}

const collectionGamesQueryValidator = validator(
  "query",
  (query, c): CollectionGamesQuery | Response => {
    const { q, expansions, wantToPlay, sort = "name" } = query;
    const players = positiveInteger(query.players);
    const maxPlaytime = positiveInteger(query.maxPlaytime);
    const page = positiveInteger(query.page);
    if (
      (q !== undefined && typeof q !== "string") ||
      (expansions !== undefined && expansions !== "true" && expansions !== "false") ||
      (wantToPlay !== undefined && wantToPlay !== "true" && wantToPlay !== "false") ||
      (sort !== "name" && sort !== "rating") ||
      players === null ||
      maxPlaytime === null ||
      page === null
    ) {
      return c.json({ error: "A filter, the sort, or the page is not valid." as const }, 400);
    }
    return {
      q: q?.trim() || undefined,
      expansions: expansions === "true",
      players,
      maxPlaytime,
      wantToPlay: wantToPlay === "true",
      sort,
      page,
    };
  },
);

export function createPlacesRoutes({ db, verifyAccessToken, visibility }: PlacesDependencies) {
  const findCollection = async (slug: string) => {
    const [collection] = await db
      .select({
        id: collections.id,
        ...listedCollectionFields,
        lastImportedAt: collections.lastImportedAt,
      })
      .from(collections)
      .where(and(eq(collections.slug, slug), visibleCollections(visibility)));
    return collection;
  };

  const places = new Hono().get("/", async (c) => {
    const listedCollections = await db
      .select(listedCollectionFields)
      .from(collections)
      .where(visibleCollections(visibility))
      .orderBy(asc(collections.name));
    // Most families are not digital platforms, so leave them in the database.
    const platformFamilies = await db
      .select({ id: families.id, name: families.name })
      .from(families)
      .where(like(families.name, `${DIGITAL_IMPLEMENTATION_PREFIX}%`));

    c.header("Cache-Control", PUBLIC_CACHE_CONTROL);
    return c.json(
      {
        collections: listedCollections,
        digitalPlatforms: toDigitalImplementations(platformFamilies),
      },
      200,
    );
  });

  return places
    .get("/:slug", async (c) => {
      const collection = await findCollection(c.req.param("slug"));
      if (!collection) return c.json(collectionNotFound, 404);

      const { id, lastImportedAt, ...listedCollection } = collection;
      c.header("Cache-Control", PUBLIC_CACHE_CONTROL);
      return c.json(
        {
          ...listedCollection,
          lastImportedAt: lastImportedAt?.toISOString() ?? null,
          ...(await countGames(db, id)),
        },
        200,
      );
    })
    .get(
      "/:slug/games",
      // The list is only for signed-in users, so a shared cache must not keep it.
      privateNoStore,
      createSignedInOnly(verifyAccessToken),
      collectionGamesQueryValidator,
      async (c) => {
        const collection = await findCollection(c.req.param("slug"));
        if (!collection) return c.json(collectionNotFound, 404);

        const {
          q,
          expansions: includeExpansions,
          players,
          maxPlaytime,
          wantToPlay,
          sort,
          page = 1,
        } = c.req.valid("query");
        const userId = c.get("userId");
        if (wantToPlay && !(await findBggAccount(db, userId))) {
          return c.json({ error: "Link a BoardGameGeek account first." as const }, 409);
        }
        const filters = and(
          eq(collectionGames.collectionId, collection.id),
          q === undefined ? undefined : nameContains(db, q),
          includeExpansions ? undefined : isNotExpansion,
          wantToPlay ? isOnWantToPlayList(db, userId) : undefined,
          // The casts stop Postgres from reading a large number as a "smallint".
          players === undefined
            ? undefined
            : sql`${players}::integer between ${games.minPlayers} and ${games.maxPlayers}`,
          maxPlaytime === undefined
            ? undefined
            : sql`${games.maxPlaytimeMinutes} <= ${maxPlaytime}::integer`,
        );

        const [matches] = await db
          .select({ total: count() })
          .from(collectionGames)
          .innerJoin(games, eq(games.bggId, collectionGames.bggId))
          .where(filters);
        const pageGames = await db
          .select({
            bggId: games.bggId,
            name: games.name,
            yearPublished: games.yearPublished,
            type: games.type,
            thumbnailUrl: games.thumbnailUrl,
            minPlayers: games.minPlayers,
            maxPlayers: games.maxPlayers,
            minPlaytimeMinutes: games.minPlaytimeMinutes,
            maxPlaytimeMinutes: games.maxPlaytimeMinutes,
            bggRating: games.bggRating,
          })
          .from(collectionGames)
          .innerJoin(games, eq(games.bggId, collectionGames.bggId))
          .where(filters)
          // The BGG ID gives equal games a fixed order, so that no game is on two pages.
          .orderBy(
            sort === "rating" ? sql`${games.bggRating} desc nulls last` : sql`lower(${games.name})`,
            asc(games.bggId),
          )
          .limit(COLLECTION_GAMES_PAGE_SIZE)
          .offset((page - 1) * COLLECTION_GAMES_PAGE_SIZE);

        return c.json(
          {
            results: pageGames.map(({ type, ...game }) => ({
              ...game,
              isExpansion: type === "expansion",
            })),
            total: matches?.total ?? 0,
            page,
            pageSize: COLLECTION_GAMES_PAGE_SIZE,
          },
          200,
        );
      },
    );
}

// A game with an unknown type counts as a game.
const isNotExpansion = sql`${games.type} is distinct from 'expansion'`;

async function countGames(db: Database, collectionId: number) {
  const [counts] = await db
    .select({
      gameCount: sql<number>`count(*) filter (where ${isNotExpansion})`.mapWith(Number),
      expansionCount: sql<number>`count(*) filter (where ${games.type} = 'expansion')`.mapWith(
        Number,
      ),
    })
    .from(collectionGames)
    .innerJoin(games, eq(games.bggId, collectionGames.bggId))
    .where(eq(collectionGames.collectionId, collectionId));
  return { gameCount: counts?.gameCount ?? 0, expansionCount: counts?.expansionCount ?? 0 };
}

function isOnWantToPlayList(db: Database, userId: string) {
  return exists(
    db
      .select({ found: sql`1` })
      .from(wantToPlayGames)
      .where(and(eq(wantToPlayGames.userId, userId), eq(wantToPlayGames.bggId, games.bggId))),
  );
}

/** Matches a game when one of its names contains the text. */
function nameContains(db: Database, text: string): SQL | undefined {
  const searched = normalizeGameName(sql`${text}`);
  const contains = (normalizedName: SQL) => sql`${normalizedName} like '%' || ${searched} || '%'`;
  return and(
    // Text with no letters and no digits would otherwise match each name.
    sql`${searched} <> ''`,
    or(
      // A name belongs to one game only in "game_names", so a second game with the same name
      // has no row there for it.
      contains(normalizeGameName(sql`${games.name}`)),
      exists(
        db
          .select({ found: sql`1` })
          .from(gameNames)
          .where(and(eq(gameNames.bggId, games.bggId), contains(sql`${gameNames.nameNormalized}`))),
      ),
    ),
  );
}
