import * as cheerio from "cheerio";
import type { ScraperRule, SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch, type Sleep } from "../../http";
import type { SourceGame } from "./index";
import { valueAt } from "./json-items";

// Some sites refuse requests that do not look like they come from a browser, and some refuse
// browser versions that they consider too old.
export const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

// Stops a list that never ends, for example a calendar, a broken pager, or a site that ignores the
// page number.
const MAX_PAGES = 200;
const PAGE_GAP_MS = 1000;

/**
 * Each scraper rule selects elements inside the elements that the rule before it selected. The
 * text of each element that the last rule selects is one game name. With a next page rule, the
 * games of each following page are read too. With pagination, the source reads numbered pages until
 * a page has no games. With a remove rule, the source removes the matching child elements from each
 * element before it reads the name. With a form, each request is a POST of the form fields, and the
 * pagination parameter is one of these fields. With an HTML path, the response is JSON, and the HTML is the
 * string at that path.
 */
export async function fetchWebPage(
  {
    url,
    form,
    htmlPath,
    scraperRules,
    nextPageRule,
    pagination,
    removeRule,
  }: SourceConfigByKind["web_page"],
  { fetch, sleep }: { fetch: Fetch; sleep: Sleep },
): Promise<SourceGame[]> {
  async function readHtml(response: Response) {
    if (!htmlPath) return response.text();
    const html = valueAt(await response.json(), htmlPath);
    // An error answer must not look like a page with no games, which ends the list.
    if (typeof html !== "string") {
      throw new Error(`The JSON response has no HTML at "${htmlPath}".`);
    }
    return html;
  }

  async function readPage(pageUrl: string, formFields = form && new URLSearchParams(form)) {
    const response = await ensureOk(
      await fetch(pageUrl, {
        headers: { "User-Agent": BROWSER_USER_AGENT },
        ...(formFields && { method: "POST", body: formFields }),
      }),
    );
    const $ = cheerio.load(await readHtml(response));

    let selected = $.root().children();
    for (const rule of scraperRules) selected = selected.find(toCssSelector(rule));
    const games: SourceGame[] = selected.toArray().map((element) => {
      if (removeRule) $(element).find(toCssSelector(removeRule)).remove();
      return { name: $(element).text().replace(/\s+/g, " "), bggId: null };
    });
    const nextHref = nextPageRule && $(toCssSelector(nextPageRule)).first().attr("href");
    return { games, nextUrl: nextHref ? new URL(nextHref, pageUrl).href : undefined };
  }

  const sourceGames: SourceGame[] = [];
  if (pagination) {
    for (let pageCount = 0; ; pageCount++) {
      if (pageCount === MAX_PAGES) {
        throw new Error(
          `The page limit of ${MAX_PAGES} pages was reached. The site may ignore the "${pagination.param}" parameter.`,
        );
      }
      if (pageCount > 0) await sleep(PAGE_GAP_MS);
      const pageUrl = new URL(url);
      const formFields = form && new URLSearchParams(form);
      const paramValue = pagination.start + pageCount * (pagination.step ?? 1);
      (formFields ?? pageUrl.searchParams).set(pagination.param, String(paramValue));
      const { games } = await readPage(pageUrl.href, formFields);
      if (games.length === 0) break;
      sourceGames.push(...games);
    }
  } else {
    const readUrls = new Set<string>();
    let pageUrl: string | undefined = url;
    while (pageUrl && !readUrls.has(pageUrl)) {
      if (readUrls.size === MAX_PAGES) {
        throw new Error(`The list has more than ${MAX_PAGES} pages.`);
      }
      if (readUrls.size > 0) await sleep(PAGE_GAP_MS);
      readUrls.add(pageUrl);
      const page = await readPage(pageUrl);
      sourceGames.push(...page.games);
      pageUrl = page.nextUrl;
    }
  }
  return sourceGames;
}

/** An attribute with a list of values matches an element that has any one of the values. */
export function toCssSelector({ element, attributes = {} }: ScraperRule) {
  let selectors = [element];
  for (const [attribute, valueOrValues] of Object.entries(attributes)) {
    const values = Array.isArray(valueOrValues) ? valueOrValues : [valueOrValues];
    // "~=" matches one class among the space-separated classes of an element.
    const operator = attribute === "class" ? "~=" : "=";
    selectors = selectors.flatMap((selector) =>
      values.map((value) => `${selector}[${attribute}${operator}${JSON.stringify(value)}]`),
    );
  }
  return selectors.join(", ");
}
