import { decodeHTML } from "entities";
import { XMLParser } from "fast-xml-parser";
import { ensureOk, type Fetch, HttpError, redactUrl, type Sleep, sleep } from "../http";

const BGG_URL = "https://boardgamegeek.com";
// The host of the JSON API that the BGG website uses. BGG does not document it.
const GEEKDO_URL = "https://api.geekdo.com";
// A failed lookup only postpones a merge, so it is not worth a long wait.
const MAX_LOOKUP_RETRIES = 2;

/** The BGG thing API returns at most this many items for each request. */
export const THINGS_PER_REQUEST = 20;

export function bggGameUrl(bggId: number) {
  return `${BGG_URL}/boardgame/${bggId}`;
}

/** Game details that both the collection API and the thing API give. */
export type BggStats = {
  yearPublished: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  minPlaytimeMinutes: number | null;
  maxPlaytimeMinutes: number | null;
  bggRating: number | null;
  bggRank: number | null;
};

export type BggCollectionItem = { bggId: number; name: string; stats: BggStats };

export type BggThing = BggStats & {
  bggId: number;
  /** Playmats, terrain, card sleeves and such. Sources list them next to games. */
  isAccessory: boolean;
  isExpansion: boolean;
  name: string;
  alternateNames: string[];
  description: string | null;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  /** The average complexity rating from 1 to 5. Null when nobody rated it. */
  weight: number | null;
  mechanics: BggLabel[];
  families: BggLabel[];
  categories: BggLabel[];
  /**
   * The first publisher that BGG lists. BGG lists its primary publishers first, but the XML API
   * does not mark them, so this can be wrong. Finding the mark would cost a request for each game.
   */
  primaryPublisher: BggLabel | null;
  playerCountVotes: BggPlayerCountVote[];
};

export type BggLabel = { id: number; name: string };

/** A platform on which people can play a game, such as "Board Game Arena". */
export type DigitalImplementation = { bggFamilyId: number; name: string };

/** The votes of the "suggested number of players" poll for one player count. */
export type BggPlayerCountVote = {
  playerCount: number;
  /** True for the vote on "this number of players or more", which BGG writes as "6+". */
  isPlus: boolean;
  bestVotes: number;
  recommendedVotes: number;
  notRecommendedVotes: number;
};

export type BggUserCollectionItem = {
  collectionItemId: number;
  bggId: number;
  own: boolean;
  prevOwned: boolean;
  forTrade: boolean;
  want: boolean;
  wantToPlay: boolean;
  wantToBuy: boolean;
  wishlist: boolean;
  preordered: boolean;
  userRating: number | null;
  /** Only a signed-in request with private info gives the two fields below. */
  inventoryLocation: string | null;
  acquisitionDate: string | null;
};

export type BggPlay = {
  playId: number;
  bggId: number;
  /** As YYYY-MM-DD. Null when the person did not enter a valid date. */
  playedOn: string | null;
  quantity: number;
  location: string | null;
  /**
   * The number of `<player>` elements in the play's `<players>` list, including the user who logged
   * the play. Null when BGG sends no `<players>` list, which means unknown.
   */
  playerCount: number | null;
};

export type BggSearchResult = {
  bggId: number;
  /** The name that matched the query. It can be an alternate name of the game. */
  name: string;
  yearPublished: number | null;
  isExpansion: boolean;
};

export type BggClientOptions = {
  apiToken: string;
  /** Defaults to the real BGG. E2E tests point it at a fake BGG. */
  baseUrl?: string;
  /** Defaults to the real host. Only merged-game lookups go here. */
  geekdoUrl?: string;
  /** Only tag changes and private collection info need a logged-in session. */
  credentials?: { username: string; password: string };
  fetch?: Fetch;
  sleep?: Sleep;
  /** BGG rate-limits clients that send requests too fast. */
  minRequestGapMs?: number;
  /** BGG answers 202 while it prepares a collection, 429 when a client is too fast, and 5xx when it is busy. */
  maxRetries?: number;
  maxBackoffMs?: number;
};

type XmlAttributes = Record<string, string>;
type XmlItem = Record<string, unknown>;

export const DIGITAL_IMPLEMENTATION_PREFIX = "Digital Implementations: ";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  isArray: (tagName) =>
    [
      "item",
      "name",
      "rank",
      "error",
      "link",
      "poll",
      "results",
      "result",
      "play",
      "player",
    ].includes(tagName),
});

/** BGG refused the login, so no tag change can succeed until a new client logs in. */
export class BggLoginError extends Error {}

export class BggUserNotFoundError extends Error {
  constructor() {
    super("BGG has no user with this username.");
  }
}

/** BGG was still preparing its answer when the retries ran out. A later request can get it. */
export class BggNotReadyError extends Error {}

// BGG answers these when it is busy or restarting. A later request usually works.
const RETRYABLE_STATUSES = new Set([202, 429, 500, 502, 503, 504]);

const GAP_GROWTH_FACTOR = 1.5;
const MAX_REQUEST_GAP_MS = 15_000;

const PLAYS_PER_PAGE = 100;

export class BggClient {
  private readonly options: Required<Omit<BggClientOptions, "credentials">> &
    Pick<BggClientOptions, "credentials">;
  private sessionCookie: string | undefined;
  private loginError: BggLoginError | undefined;
  private lastRequestAt = Number.NEGATIVE_INFINITY;
  private requestGapMs: number;

  constructor(options: BggClientOptions) {
    this.options = {
      fetch,
      sleep,
      minRequestGapMs: 2000,
      maxRetries: 8,
      maxBackoffMs: 60_000,
      ...options,
      baseUrl: options.baseUrl ?? BGG_URL,
      geekdoUrl: options.geekdoUrl ?? GEEKDO_URL,
    };
    this.requestGapMs = this.options.minRequestGapMs;
  }

  async fetchCollection(username: string): Promise<BggCollectionItem[]> {
    const url = withParams(`${this.options.baseUrl}/xmlapi2/collection`, {
      username,
      own: "1",
      excludesubtype: "boardgameexpansion",
      // Stats cost no extra request, and they refresh games that are already in the database.
      stats: "1",
    });
    const items = parseItems(await (await this.request(url)).text());
    return items.map(toCollectionItem);
  }

  /**
   * Returns every item of a user's collection, whatever its status. BGG needs one request for
   * the games and another for the expansions.
   */
  async fetchUserCollection(
    username: string,
    { privateInfo }: { privateInfo: boolean },
  ): Promise<BggUserCollectionItem[]> {
    // Only a signed-in session gets private info.
    if (privateInfo) await this.login();
    const items: BggUserCollectionItem[] = [];
    const subtypeFilters: Record<string, string>[] = [
      { excludesubtype: "boardgameexpansion" },
      { subtype: "boardgameexpansion" },
    ];
    for (const subtypeFilter of subtypeFilters) {
      const url = withParams(`${this.options.baseUrl}/xmlapi2/collection`, {
        username,
        ...subtypeFilter,
        stats: "1",
        ...(privateInfo ? { showprivate: "1" } : {}),
      });
      const list = parseItemList(await (await this.request(url)).text());
      if (list.total !== list.items.length) {
        throw new Error(
          `BGG said the collection has ${list.total} items, but sent ${list.items.length}.`,
        );
      }
      items.push(...list.items.map((item) => toUserCollectionItem(item, privateInfo)));
    }
    return items;
  }

  /**
   * Returns the games and expansions on a user's "Want to Play" list. No error has the username
   * in its message, so that callers can log it.
   */
  async fetchWantToPlayBggIds(username: string): Promise<number[]> {
    const url = withParams(`${this.options.baseUrl}/xmlapi2/collection`, {
      username,
      wanttoplay: "1",
      brief: "1",
    });
    let response: Response;
    try {
      response = await this.request(url);
    } catch (error) {
      // The message of an HttpError has the body of the answer, which can repeat the username.
      if (error instanceof HttpError) throw new Error(`BGG answered ${error.status}.`);
      throw error;
    }
    const parsed = xmlParser.parse(await response.text()) as {
      items?: { totalitems?: string; item?: XmlItem[] };
      errors?: { error?: { message?: string }[] };
    };
    const errors = asArray(parsed.errors?.error);
    if (errors.some((error) => error.message === "Invalid username specified")) {
      throw new BggUserNotFoundError();
    }
    // An answer of another kind must not count as an empty list, which would replace a full one.
    if (parsed.errors || parsed.items?.totalitems === undefined) {
      throw new Error("BGG sent no Want to Play list.");
    }
    const items = parsed.items.item ?? [];
    const total = Number(parsed.items.totalitems);
    if (items.length !== total) {
      throw new Error(`BGG said the list has ${total} items, but sent ${items.length}.`);
    }
    // A user can have a game in the collection more than once.
    return [...new Set(items.map((item) => Number(item.objectid)))];
  }

  /** Returns every play that a user logged. It throws when a page is missing. */
  async fetchPlays(username: string): Promise<BggPlay[]> {
    const plays = new Map<number, BggPlay>();
    let total = Number.POSITIVE_INFINITY;
    for (let page = 1; plays.size < total; page++) {
      const url = withParams(`${this.options.baseUrl}/xmlapi2/plays`, {
        username,
        page: String(page),
      });
      const parsed = xmlParser.parse(await (await this.request(url)).text()) as {
        plays?: { total?: string; play?: XmlItem[] };
        errors?: unknown;
      };
      if (!parsed.plays) throw new Error("BGG sent no plays list.");
      total = Number(parsed.plays.total);
      if (!Number.isInteger(total)) throw new Error("BGG sent no play total.");
      const pagePlays = (parsed.plays.play ?? []).map(toPlay);
      if (pagePlays.length === 0) break;
      for (const play of pagePlays) plays.set(play.playId, play);
      if (pagePlays.length < PLAYS_PER_PAGE) break;
    }
    if (plays.size !== total) {
      throw new Error(`BGG said the user has ${total} plays, but sent ${plays.size}.`);
    }
    return [...plays.values()];
  }

  /** Returns the BGG ID of the first exact match, or null when nothing matches. */
  async search(name: string): Promise<number | null> {
    for (const query of searchQueries(name)) {
      const url = withParams(`${this.options.baseUrl}/xmlapi2/search`, { ...query, exact: "1" });
      const [firstItem] = parseItems(await (await this.request(url)).text());
      if (firstItem) return Number(firstItem.id);
    }
    return null;
  }

  /** Returns each board game and expansion whose name contains the query, in BGG's order. */
  async searchGames(query: string): Promise<BggSearchResult[]> {
    const url = withParams(`${this.options.baseUrl}/xmlapi2/search`, {
      query,
      type: "boardgame,boardgameexpansion",
    });
    const items = parseItems(await (await this.request(url)).text());
    // BGG lists each expansion twice: once as a board game, and once as an expansion.
    const expansionIds = new Set(
      items.filter((item) => item.type === "boardgameexpansion").map((item) => Number(item.id)),
    );
    const results = new Map<number, BggSearchResult>();
    for (const item of items) {
      const bggId = Number(item.id);
      if (results.has(bggId)) continue;
      results.set(bggId, {
        bggId,
        name: asArray(item.name as XmlAttributes[] | undefined)[0]?.value ?? "",
        yearPublished: numberAttribute(item.yearpublished),
        isExpansion: expansionIds.has(bggId),
      });
    }
    return [...results.values()];
  }

  async fetchThings(bggIds: number[]): Promise<BggThing[]> {
    const things: BggThing[] = [];
    for (let start = 0; start < bggIds.length; start += THINGS_PER_REQUEST) {
      const url = withParams(`${this.options.baseUrl}/xmlapi2/thing`, {
        id: bggIds.slice(start, start + THINGS_PER_REQUEST).join(","),
        type: "boardgame,boardgameexpansion,boardgameaccessory",
        stats: "1",
      });
      const items = parseItems(await (await this.request(url)).text());
      things.push(...items.map(toThing));
    }
    return things;
  }

  /**
   * Returns the game that BGG merged this one into, or null when there is none. The thing API
   * leaves a merged ID out of its answer, but this API redirects it to the current item. It throws
   * when BGG gives no answer, which is not the same as no merge.
   */
  async findCurrentBggId(oldBggId: number): Promise<number | null> {
    const url = withParams(`${this.options.geekdoUrl}/api/geekitems`, {
      objecttype: "thing",
      objectid: String(oldBggId),
    });
    let response: Response;
    try {
      response = await this.request(url, {}, { anonymous: true, maxRetries: MAX_LOOKUP_RETRIES });
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
    const { item } = (await response.json()) as {
      item?: { objectid?: number | string; subtype?: string };
    };
    const bggId = Number(item?.objectid);
    if (!Number.isInteger(bggId) || bggId < 1) throw new Error("BGG sent no item.");
    const isGame = item?.subtype === "boardgame" || item?.subtype === "boardgameexpansion";
    return isGame && bggId !== oldBggId ? bggId : null;
  }

  async addTag(bggId: number, tag: string) {
    await this.login();
    await this.request(`${this.options.baseUrl}/api/tag`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newtags: tag, objecttype: "thing", objectid: bggId }),
    });
  }

  async removeTag(bggId: number, tag: string) {
    await this.login();
    const url = withParams(`${this.options.baseUrl}/api/tag`, {
      objecttype: "thing",
      objectid: String(bggId),
    });
    const { mytags } = (await (await this.request(url)).json()) as {
      mytags: { rawtag: string; pinid: number }[];
    };
    // BGG treats tags that differ only in case as the same tag.
    const pin = mytags.find((myTag) => myTag.rawtag.toLowerCase() === tag.toLowerCase());
    if (pin)
      await this.request(`${this.options.baseUrl}/api/pin/${pin.pinid}`, { method: "DELETE" });
  }

  private async login() {
    if (this.sessionCookie) return;
    // Each try would fail the same way, and more refused logins make BGG's firewall stricter.
    if (this.loginError) throw this.loginError;
    try {
      const { credentials } = this.options;
      if (!credentials) throw new Error("BGG tag changes need BGG_USERNAME and BGG_PASSWORD.");
      await this.waitForRequestGap();
      const response = await ensureOk(
        await this.options.fetch(`${this.options.baseUrl}/login/api/v1`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ credentials }),
        }),
      );
      const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
      if (cookies.length === 0) throw new Error("BGG login gave no session cookie.");
      this.sessionCookie = cookies.join("; ");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.loginError = new BggLoginError(`BGG login failed: ${message}`);
      throw this.loginError;
    }
  }

  private async waitForRequestGap() {
    const gapLeftMs = this.lastRequestAt + this.requestGapMs - Date.now();
    if (gapLeftMs > 0) await this.options.sleep(gapLeftMs);
    this.lastRequestAt = Date.now();
  }

  /**
   * A 429 means the client is too fast. A longer gap for the rest of the client's life keeps a
   * long run from meeting the same answer again at each request.
   */
  private widenRequestGap() {
    const widenedGapMs = Math.min(
      Math.round(this.requestGapMs * GAP_GROWTH_FACTOR),
      MAX_REQUEST_GAP_MS,
    );
    if (widenedGapMs <= this.requestGapMs) return;
    this.requestGapMs = widenedGapMs;
    console.log(`  The gap between requests is now ${widenedGapMs / 1000} s.`);
  }

  private async request(
    url: string,
    init: RequestInit = {},
    // An anonymous request sends no token and no cookie, for hosts other than BGG's.
    { anonymous = false, maxRetries = this.options.maxRetries } = {},
  ): Promise<Response> {
    let backoffMs = Math.min(2000, this.options.maxBackoffMs);
    for (let retry = 0; ; retry++) {
      await this.waitForRequestGap();

      const response = await this.options.fetch(url, {
        ...init,
        headers: anonymous
          ? init.headers
          : {
              Authorization: `Bearer ${this.options.apiToken}`,
              ...(this.sessionCookie ? { Cookie: this.sessionCookie } : {}),
              ...init.headers,
            },
      });
      if (!RETRYABLE_STATUSES.has(response.status)) return ensureOk(response);

      await response.body?.cancel();
      if (retry >= Math.min(maxRetries, this.options.maxRetries)) {
        const message = `BGG still answered ${response.status} after ${retry} retries: ${redactUrl(url)}`;
        throw response.status === 202 ? new BggNotReadyError(message) : new Error(message);
      }
      console.log(`  BGG answered ${response.status}. Waiting ${backoffMs / 1000} s.`);
      if (response.status === 429) this.widenRequestGap();
      await this.options.sleep(backoffMs);
      backoffMs = Math.min(backoffMs * 2, this.options.maxBackoffMs);
    }
  }
}

/** The legacy importer's search order, which finds more games than one exact search. */
function searchQueries(name: string) {
  const cleanName = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const queries = [
    // BGG's exact search finds only the straight apostrophe.
    { query: name.replace(/[‘’´]/g, "'"), type: "boardgame" },
    { query: cleanName, type: "boardgame" },
  ];
  if (cleanName.includes("expansion")) {
    const baseName = cleanName.replace("expansion", "").replace(/\s+/g, " ").trim();
    queries.unshift({ query: baseName, type: "boardgameexpansion" });
  }
  return queries.filter(
    (query, index) =>
      queries.findIndex((other) => other.query === query.query && other.type === query.type) ===
      index,
  );
}

function withParams(url: string, params: Record<string, string>) {
  return `${url}?${new URLSearchParams(params)}`;
}

function parseItems(xml: string): XmlItem[] {
  return parseItemList(xml).items;
}

/** Collection responses state how many items they hold, so a short answer can be found. */
function parseItemList(xml: string): { total: number; items: XmlItem[] } {
  const parsed = xmlParser.parse(xml) as {
    items?: { totalitems?: string; item?: XmlItem[] };
    errors?: { error?: { message?: string }[] };
  };
  if (parsed.errors) {
    const messages = asArray(parsed.errors.error).map((error) => error.message);
    throw new Error(`BGG returned an error: ${messages.join("; ")}`);
  }
  const items = parsed.items?.item ?? [];
  return { total: Number(parsed.items?.totalitems ?? items.length), items };
}

function toUserCollectionItem(item: XmlItem, privateInfo: boolean): BggUserCollectionItem {
  const status = (item.status ?? {}) as XmlAttributes;
  const rating = ((item.stats ?? {}) as { rating?: XmlAttributes }).rating;
  const privateAttributes = (item.privateinfo ?? {}) as XmlAttributes;
  return {
    collectionItemId: Number(item.collid),
    bggId: Number(item.objectid),
    own: status.own === "1",
    prevOwned: status.prevowned === "1",
    forTrade: status.fortrade === "1",
    want: status.want === "1",
    wantToPlay: status.wanttoplay === "1",
    wantToBuy: status.wanttobuy === "1",
    wishlist: status.wishlist === "1",
    preordered: status.preordered === "1",
    // BGG writes "N/A" when the user gave no rating.
    userRating:
      rating?.value && Number.isFinite(Number(rating.value)) ? Number(rating.value) : null,
    inventoryLocation: privateInfo ? privateAttributes.inventorylocation || null : null,
    acquisitionDate: privateInfo ? validDate(privateAttributes.acquisitiondate) : null,
  };
}

function toPlay(play: XmlItem): BggPlay {
  const [item] = asArray(play.item as XmlAttributes[] | undefined);
  const attributes = play as unknown as XmlAttributes;
  return {
    playId: Number(attributes.id),
    bggId: Number(item?.objectid),
    playedOn: validDate(attributes.date),
    quantity: Number(attributes.quantity) || 1,
    location: attributes.location || null,
    playerCount: countPlayers(play.players),
  };
}

function countPlayers(players: unknown): number | null {
  if (typeof players !== "object" || players === null) return null;
  const count = asArray((players as XmlItem).player as XmlItem[] | undefined).length;
  // The database requires a positive count, and a list with no players tells no more than no list.
  return count > 0 ? count : null;
}

/** BGG writes "0000-00-00" for a missing date, and lets people enter dates that do not exist. */
function validDate(date: string | undefined): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
}

function toCollectionItem(item: XmlItem): BggCollectionItem {
  const stats = (item.stats ?? {}) as XmlAttributes & { rating?: Record<string, unknown> };
  return {
    bggId: Number(item.objectid),
    name: textOf(asArray(item.name)[0]) ?? "",
    stats: {
      yearPublished: numberOrNull(textOf(item.yearpublished)),
      minPlayers: numberOrNull(stats.minplayers),
      maxPlayers: numberOrNull(stats.maxplayers),
      minPlaytimeMinutes: numberOrNull(stats.minplaytime),
      maxPlaytimeMinutes: numberOrNull(stats.maxplaytime),
      bggRating: numberAttribute(stats.rating?.average),
      bggRank: overallRank(stats.rating),
    },
  };
}

function toThing(item: XmlItem): BggThing {
  const names = asArray(item.name as XmlAttributes[] | undefined);
  const ratings = (item.statistics as { ratings?: Record<string, unknown> } | undefined)?.ratings;
  const description = textOf(item.description);
  const links = asArray(item.link as XmlAttributes[] | undefined);
  const polls = asArray(item.poll as { name?: string[]; results?: XmlItem[] }[] | undefined);

  return {
    bggId: Number(item.id),
    isAccessory: item.type === "boardgameaccessory",
    isExpansion: item.type === "boardgameexpansion",
    name: names.find((name) => name.type === "primary")?.value ?? "",
    alternateNames: names.flatMap((name) =>
      name.type === "alternate" && name.value ? [name.value] : [],
    ),
    // BGG escapes HTML in descriptions twice, so one pass of the XML parser leaves entities.
    description: description ? decodeHTML(description) : null,
    thumbnailUrl: textOf(item.thumbnail)?.trim() || null,
    imageUrl: textOf(item.image)?.trim() || null,
    weight: numberAttribute(ratings?.averageweight),
    mechanics: labelsOfType(links, "boardgamemechanic"),
    families: labelsOfType(links, "boardgamefamily"),
    categories: labelsOfType(links, "boardgamecategory"),
    primaryPublisher: labelsOfType(links, "boardgamepublisher")[0] ?? null,
    playerCountVotes: toPlayerCountVotes(
      // The parser makes every "name" an array, the attribute of a poll included.
      polls.find((poll) => poll.name?.includes("suggested_numplayers"))?.results ?? [],
    ),
    yearPublished: numberAttribute(item.yearpublished),
    minPlayers: numberAttribute(item.minplayers),
    maxPlayers: numberAttribute(item.maxplayers),
    minPlaytimeMinutes: numberAttribute(item.minplaytime),
    maxPlaytimeMinutes: numberAttribute(item.maxplaytime),
    bggRating: numberAttribute(ratings?.average),
    bggRank: overallRank(ratings),
  };
}

/** BGG records each digital implementation of a game as a family. Returns them ordered by name. */
export function toDigitalImplementations(families: BggLabel[]): DigitalImplementation[] {
  return families
    .filter((family) => family.name.startsWith(DIGITAL_IMPLEMENTATION_PREFIX))
    .map((family) => ({
      bggFamilyId: family.id,
      name: family.name.slice(DIGITAL_IMPLEMENTATION_PREFIX.length),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function labelsOfType(links: XmlAttributes[], type: string): BggLabel[] {
  return links.flatMap((link) =>
    link.type === type && link.value ? [{ id: Number(link.id), name: link.value }] : [],
  );
}

function toPlayerCountVotes(resultSets: XmlItem[]): BggPlayerCountVote[] {
  return resultSets.flatMap((resultSet) => {
    const label = String((resultSet as XmlAttributes).numplayers);
    // BGG also has result sets with text, such as "Any". They have no player count.
    const match = /^(\d+)(\+?)$/.exec(label);
    if (!match) return [];
    const votes = asArray(resultSet.result as XmlAttributes[] | undefined);
    const votesFor = (value: string) =>
      Number(votes.find((vote) => vote.value === value)?.numvotes ?? 0);
    return [
      {
        playerCount: Number(match[1]),
        isPlus: match[2] === "+",
        bestVotes: votesFor("Best"),
        recommendedVotes: votesFor("Recommended"),
        notRecommendedVotes: votesFor("Not Recommended"),
      },
    ];
  });
}

function overallRank(ratings: Record<string, unknown> | undefined) {
  const ranks = asArray((ratings?.ranks as { rank?: XmlAttributes[] } | undefined)?.rank);
  return numberAttribute(ranks.find((rank) => rank.id === "1"));
}

function numberAttribute(element: unknown): number | null {
  return numberOrNull((element as XmlAttributes | undefined)?.value);
}

/** BGG uses 0, "N/A", and "Not Ranked" for unknown values. */
function numberOrNull(text: string | null | undefined): number | null {
  const value = Number(text);
  return text && Number.isFinite(value) && value !== 0 ? value : null;
}

function textOf(element: unknown): string | null {
  if (typeof element === "string") return element;
  const text = (element as { "#text"?: string } | undefined)?.["#text"];
  return text ?? null;
}

function asArray<T>(value: T[] | T | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}
