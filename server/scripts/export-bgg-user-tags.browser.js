// Reads the BGG tags of one account, apart from the collection tags, and returns them as JSON text
// for `pnpm bgg:sync --job tags --file <path>`.
//
// Run it in a browser tab that is open on https://boardgamegeek.com/tags/user/<username>, signed in
// to BGG. BGG has no API that lists a user's tags, and its Cloudflare firewall serves the tag pages
// only to real browsers, so the sync cannot read them itself. The script awaits to the JSON text,
// and also keeps it in `window.bggUserTagExport.result`. It downloads no file: save the text in a
// file, for example `server/bgg-tags-user.json`.
//
// The result is `{ exportedAt, username, tags: [{ tag, bggIds }], sha256 }`. The sha256 covers
// `JSON.stringify({ username, tags })`. The import checks it to find a damaged copy.
(async () => {
  const COLLECTION_TAG_PREFIX = "collection:-";
  // BGG "things" share one ID space, so an RPG item's ID cannot be a board game's ID.
  const THING_LINK =
    /^\/(?:boardgame|boardgameexpansion|boardgameaccessory|rpgitem|videogame)\/(\d+)/;
  // The same gap as the BGG client in `src/bgg/client.ts`.
  const REQUEST_GAP_MS = 2000;
  const MAX_RETRIES = 3;

  const username = decodeURIComponent(
    window.location.pathname.match(/^\/tags\/user\/([^/]+)/)?.[1] ?? "",
  );
  if (!username) throw new Error("Open https://boardgamegeek.com/tags/user/<username> first.");

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const progress = {
    tagsRead: 0,
    tagsTotal: 0,
    pagesRead: 0,
    done: false,
    error: null,
    result: null,
  };
  window.bggUserTagExport = progress;

  async function fetchPage(url) {
    for (let retry = 0; ; retry++) {
      const response = await fetch(url, { credentials: "include" });
      if (response.ok) {
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        progress.pagesRead++;
        await sleep(REQUEST_GAP_MS);
        return page;
      }
      if (retry >= MAX_RETRIES) throw new Error(`${response.status} from ${url}`);
      await sleep(30_000);
    }
  }

  // The tag bar of the first page lists all of the user's tags, with the number of games of each.
  function readTagBar(page) {
    return [...page.querySelectorAll(".tagbar-inner ul li")].flatMap((item) => {
      const link = item.querySelector('a[href^="/tag/"], a[href^="/geektag.php"]');
      const countText = item.querySelector("span")?.textContent.trim() ?? "";
      // The bar also lists links such as "Rename Tags", which have no count.
      if (!link || !/^\d+$/.test(countText)) return [];
      return [
        {
          tag: link.textContent.trim(),
          href: link.getAttribute("href"),
          gameCount: Number(countText),
        },
      ];
    });
  }

  function readBggIds(page, tag) {
    return [...page.querySelectorAll("div.tagouter")].flatMap((row) => {
      const bggIds = new Set(
        [...row.querySelectorAll("a")].flatMap((link) => {
          const match = (link.getAttribute("href") ?? "").match(THING_LINK);
          return match ? [Number(match[1])] : [];
        }),
      );
      if (bggIds.size > 1) throw new Error(`A row of the tag "${tag}" has ${bggIds.size} games.`);
      return [...bggIds];
    });
  }

  // A tag with characters such as "&" links to /geektag.php, which has no /page/N path. Its next
  // page is the link that the page marks as next. The count check finds a page that it misses.
  async function readTagGames({ tag, href, gameCount }) {
    const isGeektag = new URL(href, window.location.origin).pathname === "/geektag.php";
    const firstUrl = new URL(href, window.location.origin);
    const bggIds = new Set();
    let url = firstUrl.href;
    for (let pageNumber = 1; url && bggIds.size < gameCount; pageNumber++) {
      const page = await fetchPage(url);
      const knownCount = bggIds.size;
      for (const bggId of readBggIds(page, tag)) bggIds.add(bggId);
      // A page past the last one can list no games, or repeat the last page.
      if (bggIds.size === knownCount) break;
      const nextLink = page.querySelector('a[rel="next"]');
      if (!isGeektag) url = `${firstUrl.origin}${firstUrl.pathname}/page/${pageNumber + 1}`;
      else url = nextLink ? new URL(nextLink.getAttribute("href"), firstUrl).href : null;
    }
    if (bggIds.size !== gameCount) {
      throw new Error(
        `The tag "${tag}" has ${gameCount} games on BGG, but the script found ${bggIds.size}.` +
          (isGeektag ? " Its pages may have a next link that the script cannot follow." : ""),
      );
    }
    return [...bggIds].sort((a, b) => a - b);
  }

  async function sha256Hex(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  try {
    const wantedTags = readTagBar(document).filter(
      ({ tag }) => !tag.toLowerCase().startsWith(COLLECTION_TAG_PREFIX),
    );
    if (wantedTags.length === 0) throw new Error("The page has no tag bar with tags.");
    progress.tagsTotal = wantedTags.length;

    const tags = [];
    for (const wantedTag of wantedTags) {
      tags.push({ tag: wantedTag.tag, bggIds: await readTagGames(wantedTag) });
      progress.tagsRead = tags.length;
      console.log(`Read tag ${tags.length} of ${wantedTags.length}.`);
    }
    // `localeCompare` can differ between browsers and Node, so the order uses plain comparison.
    tags.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

    const sha256 = await sha256Hex(JSON.stringify({ username, tags }));
    progress.result = { exportedAt: new Date().toISOString(), username, tags, sha256 };
    progress.done = true;
    return JSON.stringify(progress.result);
  } catch (error) {
    progress.error = String(error);
    throw error;
  }
})();
