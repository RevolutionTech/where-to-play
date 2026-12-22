import { getDocumentProxy } from "unpdf";
import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch } from "../../http";
import type { SourceGame } from "./index";
import { BROWSER_USER_AGENT } from "./web-page";

type TextPiece = { text: string; x: number; y: number; width: number; fontSize: number };

/**
 * Reads the text of a PDF. Each line of text is one game name. See
 * docs/decisions/0015-pdf-source.md.
 */
export async function fetchPdf(
  { url, fontSize }: SourceConfigByKind["pdf"],
  { fetch }: { fetch: Fetch },
): Promise<SourceGame[]> {
  const response = await ensureOk(
    await fetch(url, { headers: { "User-Agent": BROWSER_USER_AGENT } }),
  );
  const pdf = await getDocumentProxy(new Uint8Array(await response.arrayBuffer()));

  const sourceGames: SourceGame[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const content = await (await pdf.getPage(pageNumber)).getTextContent();
    const pieces: TextPiece[] = [];
    for (const item of content.items) {
      // Other items are markers without text. The empty text items are line ends that pdf.js adds.
      if (!("str" in item) || item.str === "") continue;
      const [, , c = 0, d = 0, x = 0, y = 0] = item.transform;
      pieces.push({ text: item.str, x, y, width: item.width, fontSize: Math.hypot(c, d) });
    }
    const wanted = pieces.filter(
      (piece) => !fontSize || (piece.fontSize >= fontSize.min && piece.fontSize <= fontSize.max),
    );
    for (const line of toLines(wanted)) {
      sourceGames.push({ name: line.replace(/\s+/g, " ").trim(), bggId: null });
    }
  }
  return sourceGames;
}

/**
 * Canva and other tools split one word into several pieces. Pieces that touch on one baseline are
 * one line. A gap of half a font size or more starts a new line, because columns are far apart.
 */
function toLines(pieces: TextPiece[]) {
  // The baselines of the pieces of one row can differ by a fraction of a point, so a plain
  // comparison of the baselines would split the row.
  const isSameRow = (a: TextPiece, b: TextPiece) => Math.abs(a.y - b.y) < 0.2 * a.fontSize;
  const rows: TextPiece[][] = [];
  for (const piece of [...pieces].sort((a, b) => b.y - a.y)) {
    const row = rows.find(([first]) => first && isSameRow(first, piece));
    if (row) row.push(piece);
    else rows.push([piece]);
  }

  const lines: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let previous: TextPiece | undefined;
    for (const piece of row) {
      // pdf.js adds a space item as wide as the gap between two pieces, so a column gap looks
      // like a space. A real space is narrower than half a font size.
      if (piece.text.trim() === "" && piece.width >= 0.5 * piece.fontSize) {
        previous = undefined;
        continue;
      }
      const gap = previous ? piece.x - (previous.x + previous.width) : Number.POSITIVE_INFINITY;
      const touchesPrevious = previous !== undefined && gap >= -1 && gap < 0.5 * piece.fontSize;
      if (touchesPrevious) lines[lines.length - 1] += piece.text;
      else lines.push(piece.text);
      previous = piece;
    }
  }
  return lines;
}
