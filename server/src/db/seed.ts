import { sql } from "drizzle-orm";
import type { Database } from "./client";
import {
  bggAccounts,
  collectionGames,
  collections,
  favoriteDigitalPlatforms,
  gameNames,
  games,
} from "./schema";

type SampleGame = {
  name: string;
  bggId: number;
  yearPublished: number;
  otherNames: string[];
};

const sampleGames: SampleGame[] = [
  { name: "Catan", bggId: 13, yearPublished: 1995, otherNames: ["The Settlers of Catan"] },
  { name: "Carcassonne", bggId: 822, yearPublished: 2000, otherNames: [] },
  { name: "Ticket to Ride", bggId: 9209, yearPublished: 2004, otherNames: [] },
  { name: "Pandemic", bggId: 30549, yearPublished: 2008, otherNames: [] },
  { name: "7 Wonders", bggId: 68448, yearPublished: 2010, otherNames: ["Seven Wonders"] },
  { name: "Splendor", bggId: 148228, yearPublished: 2014, otherNames: [] },
  { name: "Codenames", bggId: 178900, yearPublished: 2015, otherNames: [] },
  { name: "Terraforming Mars", bggId: 167791, yearPublished: 2016, otherNames: ["TFM"] },
  { name: "Azul", bggId: 230802, yearPublished: 2017, otherNames: [] },
  { name: "Wingspan", bggId: 266192, yearPublished: 2019, otherNames: [] },
];

type SampleCollection = typeof collections.$inferInsert & { gameNames: string[] };

const sampleCollections: SampleCollection[] = [
  {
    slug: "the-game-parlour",
    name: "The Game Parlour",
    kind: "cafe",
    websiteUrl: "https://www.thegameparlour.com",
    city: "San Francisco, CA",
    country: "USA",
    bggTag: "Collection:-The-Game-Parlour",
    sourceKind: "bgg_collection",
    sourceConfig: { username: "Thegameparlour" },
    gameNames: ["Catan", "Carcassonne", "Ticket to Ride", "Azul", "Wingspan", "Codenames"],
  },
  {
    slug: "kublacon",
    name: "KublaCon",
    kind: "convention",
    websiteUrl: "https://www.kublacon.com",
    city: "Burlingame, CA",
    country: "USA",
    bggTag: "Collection:-KublaCon",
    sourceKind: "cardboard_connect",
    sourceConfig: { instanceId: "mbfrivpj" },
    gameNames: ["Catan", "Pandemic", "7 Wonders", "Terraforming Mars", "Splendor"],
  },
  {
    slug: "ebbg-con",
    name: "EBBG Con",
    kind: "convention",
    websiteUrl: "https://www.boardgameadventures.com/ebbg",
    city: "Oakland, CA",
    country: "USA",
    bggTag: "Collection:-EBBG-Con",
    sourceKind: "tabletop_events",
    sourceConfig: {
      username: "board-game-adventures",
      libraryId: "3C08058E-31AC-11EE-83FD-F1B1818EEC5D",
    },
    gameNames: ["Ticket to Ride", "Codenames", "Pandemic", "Carcassonne"],
  },
  {
    slug: "adventurers-guild",
    name: "Adventurers Guild",
    kind: "cafe",
    websiteUrl: "https://www.adventurersguildcafe.com",
    city: "Kitchener, ON",
    country: "Canada",
    bggTag: "Collection:-Adventurers-Guild",
    sourceKind: "web_page",
    sourceConfig: {
      url: "https://www.adventurersguildcafe.com/games",
      scraperRules: [
        { element: "div", attributes: { role: "tabpanel", "aria-label": "BOARD GAMES" } },
        { element: "div", attributes: { class: "menu-item-option" } },
      ],
    },
    gameNames: ["Wingspan", "Azul", "Splendor"],
  },
  {
    slug: "sample-private-shelf",
    name: "Sample Private Shelf",
    kind: "individual",
    isPrivate: true,
    sourceKind: "csv",
    sourceConfig: { url: "https://example.com/sample-private-shelf.csv", nameColumn: "Name" },
    gameNames: ["Catan", "Terraforming Mars"],
  },
];

/** Replaces all data in the where_to_play schema and all game data in the bgg schema with a small set of sample data. */
export async function seedDatabase(db: Database) {
  await db.transaction(async (tx) => {
    // CASCADE also empties the other tables in "bgg" that refer to games.
    await tx.execute(
      sql`TRUNCATE ${bggAccounts}, ${collectionGames}, ${collections}, ${favoriteDigitalPlatforms}, ${gameNames}, ${games} RESTART IDENTITY CASCADE`,
    );

    await tx
      .insert(games)
      .values(
        sampleGames.map(({ name, bggId, yearPublished }) => ({ name, bggId, yearPublished })),
      );
    const bggIdFor = (name: string) => {
      const game = sampleGames.find((sampleGame) => sampleGame.name === name);
      if (!game) throw new Error(`Seed data has no game named "${name}".`);
      return game.bggId;
    };

    await tx
      .insert(gameNames)
      .values(
        sampleGames.flatMap((game) =>
          [game.name, ...game.otherNames].map((name) => ({ bggId: game.bggId, name })),
        ),
      );

    const lastImportedAt = new Date("2026-12-28T12:00:00Z");
    for (const { gameNames: namesInCollection, ...collection } of sampleCollections) {
      const [insertedCollection] = await tx
        .insert(collections)
        .values({ ...collection, lastImportedAt })
        .returning({ id: collections.id });
      if (!insertedCollection) throw new Error(`Could not insert "${collection.name}".`);
      await tx.insert(collectionGames).values(
        namesInCollection.map((name) => ({
          collectionId: insertedCollection.id,
          bggId: bggIdFor(name),
        })),
      );
    }
  });
}
