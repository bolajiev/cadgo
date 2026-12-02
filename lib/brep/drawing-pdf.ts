import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { DrawingLayout, DrawingLine, DrawingText } from "./drawing";

const MM = 72 / 25.4;

function color(kind: DrawingLine["kind"]) {
  if (kind === "hidden" || kind === "section") return rgb(0.4, 0.4, 0.4);
  if (kind === "dimension" || kind === "tick" || kind === "gdt" || kind === "detail") {
    return rgb(0.15, 0.15, 0.15);
  }
  return rgb(0.05, 0.05, 0.05);
}

function thickness(kind: DrawingLine["kind"]) {
  if (kind === "frame") return 0.35 * MM;
  if (kind === "visible") return 0.38 * MM;
  if (kind === "hidden") return 0.22 * MM;
  if (kind === "section") return 0.16 * MM;
  return 0.22 * MM;
}

export async function drawingPdf(layouts: DrawingLayout | DrawingLayout[]): Promise<Uint8Array> {
  const pages = Array.isArray(layouts) ? layouts : [layouts];
  if (!pages.length) throw new Error("A drawing PDF needs at least one sheet.");
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);

  const line = (pageRef: PDFPage, height: number, item: DrawingLine) => {
    const options = {
      start: { x: item.x1 * MM, y: height - item.y1 * MM },
      end: { x: item.x2 * MM, y: height - item.y2 * MM },
      thickness: thickness(item.kind),
      color: color(item.kind),
      ...(item.kind === "hidden" ? { dashArray: [1.6 * MM, 1.2 * MM] } : {}),
      ...(item.kind === "detail" ? { dashArray: [2.4 * MM, 1.4 * MM] } : {}),
    };
    pageRef.drawLine(options);
  };

  const text = (pageRef: PDFPage, height: number, item: DrawingText, font: PDFFont) => {
    const size = item.size * MM;
    const textWidth = font.widthOfTextAtSize(item.text, size);
    let x = item.x * MM;
    if (item.anchor === "middle") x -= textWidth / 2;
    if (item.anchor === "end") x -= textWidth;
    const y = height - item.y * MM;
    pageRef.drawText(item.text, {
      x,
      y,
      size,
      font,
      color: item.faint ? rgb(0.4, 0.4, 0.4) : rgb(0.05, 0.05, 0.05),
      rotate: item.rotate ? degrees(item.rotate) : undefined,
    });
  };

  for (const layout of pages) {
    const width = layout.sheet.width * MM;
    const height = layout.sheet.height * MM;
    const page = document.addPage([width, height]);
    for (const item of layout.frame) line(page, height, item);
    for (const view of layout.views) {
      for (const path of view.visible) {
        for (let index = 1; index < path.length; index += 1) {
          line(page, height, {
            x1: path[index - 1][0],
            y1: path[index - 1][1],
            x2: path[index][0],
            y2: path[index][1],
            kind: "visible",
          });
        }
      }
      for (const path of view.hidden) {
        for (let index = 1; index < path.length; index += 1) {
          line(page, height, {
            x1: path[index - 1][0],
            y1: path[index - 1][1],
            x2: path[index][0],
            y2: path[index][1],
            kind: "hidden",
          });
        }
      }
      for (const path of view.hatch) {
        for (let index = 1; index < path.length; index += 1) {
          line(page, height, {
            x1: path[index - 1][0],
            y1: path[index - 1][1],
            x2: path[index][0],
            y2: path[index][1],
            kind: "section",
          });
        }
      }
      for (const item of view.lines) line(page, height, item);
    }
    for (const item of layout.annotationLines) line(page, height, item);
    for (const item of layout.texts) text(page, height, item, item.bold ? bold : regular);
  }

  const first = pages[0];
  document.setTitle(
    pages.length > 1
      ? `${first.sheetDocument.title} — ${first.sheetDocument.number} (${pages.length} sheets)`
      : `${first.sheetDocument.title} — ${first.sheetDocument.number}`,
  );
  document.setCreator("Cadgo Real CAD");
  document.setProducer("Cadgo / build123d / OpenCascade");
  return document.save();
}
