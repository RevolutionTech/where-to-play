import * as cheerio from "cheerio";
import type { SourceConfigByKind } from "../../db/schema";
import { ensureOk, type Fetch } from "../../http";
import type { SourceGame } from "./index";
import { BROWSER_USER_AGENT } from "./web-page";

/**
 * Reads the CMS records that a Framer page embeds in its HTML. See
 * docs/decisions/0020-framer-page-source.md.
 */
export async function fetchFramerPage(
  { url, nameField, where = [] }: SourceConfigByKind["framer_page"],
  { fetch }: { fetch: Fetch },
): Promise<SourceGame[]> {
  const response = await ensureOk(
    await fetch(url, { headers: { "User-Agent": BROWSER_USER_AGENT } }),
  );
  const values = parseHandoverData(await response.text());

  const records = values.filter(
    (value): value is Record<string, unknown> =>
      isObject(value) && textOfField(values, value, nameField) !== undefined,
  );
  // Framer gives no contract for field IDs or values. An empty list would hide a change to them.
  if (records.length === 0) {
    throw new Error(`No record in the Framer data has a text field "${nameField}".`);
  }
  for (const { field } of where) {
    if (!records.some((record) => Object.hasOwn(record, field))) {
      throw new Error(`No record in the Framer data has the field "${field}".`);
    }
  }
  const matchingRecords = records.filter((record) =>
    where.every(({ field, endsWith }) => textOfField(values, record, field)?.endsWith(endsWith)),
  );
  if (matchingRecords.length === 0) {
    throw new Error("No record in the Framer data meets the conditions.");
  }

  return matchingRecords.map((record) => ({
    name: textOfField(values, record, nameField) ?? "",
    bggId: null,
  }));
}

/** The handover data is one flat array. Objects in it refer to other elements by index. */
function parseHandoverData(html: string): unknown[] {
  const script = cheerio.load(html)('script[type="framer/handover"]#__framer__handoverData');
  if (script.length === 0) throw new Error("The page has no Framer handover data.");
  let data: unknown;
  try {
    data = JSON.parse(script.text());
  } catch (error) {
    throw new Error("The Framer handover data is not valid JSON.", { cause: error });
  }
  if (!Array.isArray(data)) throw new Error("The Framer handover data is not an array.");
  return data;
}

/** Follows the index in a record field to its text, through one { type, value } wrapper. */
function textOfField(values: unknown[], record: Record<string, unknown>, field: string) {
  let value = elementAt(values, record[field]);
  // Only one wrapper is followed, so indexes that form a cycle cannot loop forever.
  if (isObject(value)) value = elementAt(values, value.value);
  return typeof value === "string" ? value : undefined;
}

function elementAt(values: unknown[], index: unknown) {
  return typeof index === "number" ? values[index] : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
