import * as cheerio from "cheerio";
import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch } from "../../http";
import type { SourceGame } from "./index";
import { toSourceGames, valueAt } from "./json-items";
import { BROWSER_USER_AGENT } from "./web-page";

// The loops are "unrolled" (plain characters, then one special one), so that a large literal
// does not cause heavy backtracking or overflow the stack of the regex engine.
const JSON_PARSE_LITERAL =
  /JSON\.parse\(\s*('[^'\\]*(?:\\[\s\S][^'\\]*)*'|"[^"\\]*(?:\\[\s\S][^"\\]*)*"|`[^`\\$]*(?:(?:\\[\s\S]|\$(?!\{))[^`\\$]*)*`)\s*\)/g;

const JAVASCRIPT_ESCAPE =
  /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\n\r\u2028\u2029])|([\s\S]))/g;

const CONTROL_CHARACTERS: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
  v: "\v",
  0: "\0",
};

/**
 * Reads a list that a site bundles into one of its scripts as `JSON.parse('...')`. See
 * docs/decisions/0021-page-script-source.md.
 */
export async function fetchPageScript(
  { url, namePath, bggIdPath, where }: SourceConfigByKind["page_script"],
  { fetch }: { fetch: Fetch },
): Promise<SourceGame[]> {
  async function fetchText(textUrl: string) {
    const response = await ensureOk(
      await fetch(textUrl, { headers: { "User-Agent": BROWSER_USER_AGENT } }),
    );
    return { text: await response.text(), finalUrl: response.url || textUrl };
  }

  const page = await fetchText(url);
  const lists: unknown[][] = [];
  for (const scriptUrl of sameOriginScriptUrls(page.text, page.finalUrl)) {
    const { text } = await fetchText(scriptUrl);
    for (const value of parsedJsonLiterals(text)) {
      if (Array.isArray(value) && value.some((item) => hasName(item, namePath))) lists.push(value);
    }
  }

  const [items] = lists;
  if (!items) {
    throw new Error(`No script of the page has a JSON list with names at "${namePath}".`);
  }
  if (lists.length > 1) {
    throw new Error(
      `The scripts of the page have ${lists.length} JSON lists with names at "${namePath}".`,
    );
  }

  const games = toSourceGames(items, { namePath, bggIdPath, where });
  if (games.every((game) => game.name.trim() === "" && game.bggId === null)) {
    throw new Error("No item in the list meets the conditions.");
  }
  return games;
}

/** Scripts from other origins are libraries and trackers, not the data of the site. */
function sameOriginScriptUrls(html: string, pageUrl: string) {
  const $ = cheerio.load(html);
  const scriptUrls = $("script[src]")
    .toArray()
    .map((script) => new URL($(script).attr("src") ?? "", pageUrl))
    .filter((scriptUrl) => scriptUrl.origin === new URL(pageUrl).origin)
    .map((scriptUrl) => scriptUrl.href);
  return new Set(scriptUrls);
}

/** Decodes the text of each literal. It never runs the code of the site. */
function parsedJsonLiterals(script: string) {
  const values: unknown[] = [];
  for (const [, literal = ""] of script.matchAll(JSON_PARSE_LITERAL)) {
    try {
      values.push(JSON.parse(decodeStringLiteral(literal)));
    } catch {
      // Text that is not valid JSON cannot be the list.
    }
  }
  return values;
}

function decodeStringLiteral(literal: string) {
  return literal
    .slice(1, -1)
    .replace(JAVASCRIPT_ESCAPE, (_escape, braced, unicode, hex, lineBreak, character: string) => {
      const codePoint = braced ?? unicode ?? hex;
      if (codePoint) return String.fromCodePoint(Number.parseInt(codePoint, 16));
      if (lineBreak) return "";
      return CONTROL_CHARACTERS[character] ?? character;
    });
}

function hasName(item: unknown, namePath: string) {
  const name = valueAt(item, namePath);
  return typeof name === "string" && name.trim() !== "";
}
