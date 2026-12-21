export type PdfText = { text: string; x: number; y: number; fontSize: number };

/** Builds a PDF with Helvetica text. Each page is a list of text pieces, placed in points. */
export function buildPdf(pages: PdfText[][]): Uint8Array {
  const escapeText = (text: string) => text.replace(/[\\()]/g, "\\$&");
  // Objects: 1 catalog, 2 page tree, 3 and 4 fonts, then a page and its content stream for each page.
  const bodies: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${5 + 2 * index} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  pages.forEach((pieces, index) => {
    // Pieces alternate between two fonts, because pdf.js joins touching pieces of one font.
    const stream = pieces
      .map(
        ({ text, x, y, fontSize }, pieceIndex) =>
          `BT /F${(pieceIndex % 2) + 1} ${fontSize} Tf ${x} ${y} Td (${escapeText(text)}) Tj ET`,
      )
      .join("\n");
    bodies.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + 2 * index} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });

  let file = "%PDF-1.4\n";
  const offsets = bodies.map((body, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xrefOffset = file.length;
  file += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) file += `${String(offset).padStart(10, "0")} 00000 n \n`;
  file += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(file);
}
