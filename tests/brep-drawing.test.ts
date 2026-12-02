import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  activeDrawingSheet,
  defaultAuxiliaryView,
  defaultDetailView,
  defaultDrawing,
  defaultGdtAnnotation,
  defaultSectionView,
  drawingDriverValues,
  drawingModelIssues,
  drawingProjectionSpecs,
  drawingSvg,
  drawingValidation,
  layoutDrawing,
  layoutDrawingSheets,
  normalizeDrawing,
  parseDatumReferences,
  type BrepDrawing,
  type DrawingProjections,
} from "../lib/brep/drawing";
import { drawingPdf } from "../lib/brep/drawing-pdf";

const projections: DrawingProjections = {
  format: "cadgo-hlr-v1",
  views: {
    front: {
      visible: [[[0, 0], [60, 0], [60, 10], [0, 10], [0, 0]]],
      hidden: [[[20, 0], [20, 10]]],
      bounds: { minX: 0, maxX: 60, minY: 0, maxY: 10, width: 60, height: 10 },
    },
    top: {
      visible: [[[0, 0], [60, 0], [60, 40], [0, 40], [0, 0]]],
      hidden: [],
      bounds: { minX: 0, maxX: 60, minY: 0, maxY: 40, width: 60, height: 40 },
    },
    right: {
      visible: [[[0, 0], [40, 0], [40, 10], [0, 10], [0, 0]]],
      hidden: [],
      bounds: { minX: 0, maxX: 40, minY: 0, maxY: 10, width: 40, height: 10 },
    },
  },
};

function firstSheet(drawing: BrepDrawing) {
  return drawing.sheets[0];
}

describe("B-Rep drawing sheets", () => {
  it("lays out editable views with dimensions and hidden lines", () => {
    const drawing = defaultDrawing("Bracket drawing");
    const sheet = firstSheet(drawing);
    sheet.views = sheet.views.map((view) => ({ ...view, hidden: true }));
    const layout = layoutDrawing(drawing, projections);
    expect(layout.views).toHaveLength(3);
    expect(layout.views.map((view) => view.label)).toEqual(["FRONT", "TOP", "RIGHT"]);
    expect(layout.views[0].hidden).toHaveLength(1);
    expect(layout.views[1].dimensionSize).toEqual({ width: 60, height: 40 });
    expect(layout.views[0].texts.some((text) => text.text === "60")).toBe(true);
    expect(layout.views[0].texts.some((text) => text.text === "10")).toBe(true);
    expect(layout.sheetDocument.number).toBe("DWG-001");
    const svg = drawingSvg(layout);
    expect(svg).toContain("<polyline");
    expect(svg).toContain("FRONT");
    expect(svg).toContain("60");
    expect(svg).toContain('fill="none"');
    expect(svg).toContain("Bracket drawing");
    expect(svg).toContain('data-sheet-count="1"');
  });

  it("exports a one-page vector PDF", async () => {
    const drawing = defaultDrawing("Bracket drawing");
    const layout = layoutDrawing(drawing, projections);
    const bytes = await drawingPdf(layout);
    expect(Buffer.from(bytes.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
    const page = document.getPage(0);
    expect(page.getWidth()).toBeCloseTo(297 * 72 / 25.4, 1);
    expect(page.getHeight()).toBeCloseTo(210 * 72 / 25.4, 1);
  });

  it("validates and clamps drawing documents, including legacy single sheets", () => {
    const drawing = defaultDrawing("Valid part", "A3-landscape");
    firstSheet(drawing).scale = 0.5;
    const normalized = normalizeDrawing(drawing);
    expect(normalized?.sheets[0].sheet).toBe("A3-landscape");
    expect(normalized?.sheets[0].scale).toBe(0.5);
    expect(normalized?.activeSheetId).toBe(drawing.activeSheetId);
    expect(normalizeDrawing({ ...drawing, sheets: [{ ...firstSheet(drawing), scale: 999 }] })).toBeNull();
    expect(normalizeDrawing({ ...drawing, sheets: [{ ...firstSheet(drawing), sheet: "letter" }] })).toBeNull();
    expect(normalizeDrawing({ ...drawing, sheets: [{ ...firstSheet(drawing), views: [] }] })).toBeNull();

    const legacy = {
      sheet: "A4-landscape",
      title: "Legacy sheet",
      number: "DWG-009",
      scale: 1,
      views: firstSheet(drawing).views,
      annotations: [],
    };
    const migrated = normalizeDrawing(legacy);
    expect(migrated?.sheets).toHaveLength(1);
    expect(migrated?.sheets[0].title).toBe("Legacy sheet");
    expect(activeDrawingSheet(migrated!).number).toBe("DWG-009");
  });

  it("hides disabled views and dimensions", () => {
    const drawing = defaultDrawing("Minimal sheet");
    const sheet = firstSheet(drawing);
    sheet.views = sheet.views.map((view) =>
      view.projection === "front" ? { ...view, show: false } : view.projection === "top" ? { ...view, dimensions: false } : view,
    );
    const layout = layoutDrawing(drawing, projections);
    expect(layout.views.map((view) => view.projection)).toEqual(["top", "right"]);
    expect(layout.views[0].lines).toHaveLength(0);
  });

  it("adds section and auxiliary projection specs", () => {
    const drawing = defaultDrawing("Sectioned part");
    const sheet = firstSheet(drawing);
    const section = defaultSectionView(0);
    section.projection = "section-1";
    section.sectionAxis = "x";
    section.sectionOffset = 4;
    section.sectionSide = "positive";
    const auxiliary = defaultAuxiliaryView(0);
    auxiliary.projection = "aux-1";
    auxiliary.auxNormal = [0.707, 0.707, 0];
    auxiliary.auxX = [0.707, -0.707, 0];
    sheet.views.push(section, auxiliary);
    const specs = drawingProjectionSpecs(drawing);
    const sectionSpec = specs.find((spec) => spec.key === "section-1");
    expect(sectionSpec?.section).toEqual({
      axis: "x",
      offset: 4,
      side: "positive",
      hatchSpacing: 2.5,
    });
    expect(sectionSpec?.normal[0]).toBeCloseTo(-1, 6);
    const auxiliarySpec = specs.find((spec) => spec.key === "aux-1");
    expect(auxiliarySpec?.normal[0]).toBeCloseTo(0.707, 3);
    expect(auxiliarySpec?.normal[1]).toBeCloseTo(0.707, 3);
  });

  it("renders section hatch, editable dimensions and GD&T annotations", async () => {
    const drawing = defaultDrawing("Annotated part");
    const sheet = firstSheet(drawing);
    const section = defaultSectionView(0);
    section.projection = "section-1";
    section.label = "SECTION A-A";
    section.widthValue = 99.9;
    section.heightValue = 88.8;
    sheet.views.push(section);
    const datum = {
      id: "datum-A",
      kind: "datum" as const,
      x: 16,
      y: 28,
      label: "A",
    };
    sheet.annotations = [
      { ...defaultGdtAnnotation(0), x: 20, y: 18, symbol: "position", tolerance: 0.2, diameter: true, datums: "A B C" },
      datum,
      { id: "note-1", kind: "note", x: 20, y: 40, text: "REMOVE ALL BURRS" },
    ];
    const sectionView: DrawingProjections["views"][string] = {
      visible: [[[0, 0], [60, 0], [60, 10], [0, 10], [0, 0]]],
      hidden: [],
      hatch: [[[5, 2], [55, 2]], [[5, 5], [55, 5]]],
      section: true,
      bounds: { minX: 0, maxX: 60, minY: 0, maxY: 10, width: 60, height: 10 },
    };
    const extended: DrawingProjections = {
      ...projections,
      views: { ...projections.views, "section-1": sectionView },
    };
    const layout = layoutDrawing(drawing, extended);
    expect(layout.views).toHaveLength(4);
    const renderedSection = layout.views.find((view) => view.projection === "section-1");
    expect(renderedSection?.hatch).toHaveLength(2);
    expect(renderedSection?.texts.some((text) => text.text === "99.9")).toBe(true);
    expect(renderedSection?.texts.some((text) => text.text === "88.8")).toBe(true);
    expect(layout.annotationLines.length).toBeGreaterThan(10);
    const svg = drawingSvg(layout);
    expect(svg).toContain("SECTION A-A");
    expect(svg).toContain("Ø0.2");
    expect(svg).toContain(">A</text>");
    expect(svg).toContain(">B</text>");
    expect(svg).toContain(">C</text>");
    expect(svg).toContain("REMOVE ALL BURRS");
    expect(svg).toContain("#555");
    const pdf = await drawingPdf(layout);
    expect(Buffer.from(pdf.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    const document = await PDFDocument.load(pdf);
    expect(document.getPageCount()).toBe(1);
  });

  it("exports a multi-sheet set as one page per sheet with independent sizes", async () => {
    const drawing = defaultDrawing("Sheet set");
    const second = defaultDrawing("Detail sheet", "A3-landscape").sheets[0];
    second.id = "sheet-two";
    second.number = "DWG-002";
    second.title = "Detail sheet";
    drawing.sheets.push(second);
    drawing.activeSheetId = second.id;
    const normalized = normalizeDrawing(drawing);
    expect(normalized?.sheets).toHaveLength(2);
    expect(normalized?.activeSheetId).toBe("sheet-two");

    const layouts = layoutDrawingSheets(normalized!, projections);
    expect(layouts).toHaveLength(2);
    expect(layouts[0].sheet.id).toBe("A4-landscape");
    expect(layouts[1].sheet.id).toBe("A3-landscape");
    const activeSvg = drawingSvg(layoutDrawing(normalized!, projections));
    expect(activeSvg).toContain('data-sheet="DWG-002"');
    expect(activeSvg).toContain('data-sheet-count="2"');
    const pdf = await drawingPdf(layouts);
    const document = await PDFDocument.load(pdf);
    expect(document.getPageCount()).toBe(2);
    expect(document.getPage(0).getWidth()).toBeCloseTo(297 * 72 / 25.4, 1);
    expect(document.getPage(1).getWidth()).toBeCloseTo(420 * 72 / 25.4, 1);
  });

  it("clips a detail view to its circle and marks the parent view", () => {
    const drawing = defaultDrawing("Detail part");
    const sheet = firstSheet(drawing);
    const detail = defaultDetailView(0, "A4-landscape", "front", [30, 5], 20);
    detail.label = "DETAIL A";
    sheet.views.push(detail);
    const layout = layoutDrawing(drawing, projections);
    const rendered = layout.views.find((view) => view.id === detail.id);
    expect(rendered).toBeDefined();
    expect(rendered?.kind).toBe("detail");
    expect(rendered?.visible.length).toBeGreaterThan(0);
    for (const path of rendered?.visible ?? []) {
      for (const [x, y] of path) {
        expect(Math.hypot(x - rendered!.x, y - rendered!.y)).toBeLessThanOrEqual(rendered!.bounds.width / 2 + 1e-6);
      }
    }
    expect(rendered?.texts.some((text) => text.text === "DETAIL A")).toBe(true);
    expect(rendered?.texts.some((text) => text.text === "SCALE 2.5:1")).toBe(true);
    expect(rendered?.lines.some((line) => line.kind === "detail")).toBe(true);
    const parent = layout.views.find((view) => view.projection === "front");
    expect(parent?.lines.some((line) => line.kind === "detail")).toBe(true);
    expect(parent?.texts.some((text) => text.text === "A")).toBe(true);
    const svg = drawingSvg(layout);
    expect(svg).toContain("DETAIL A");
    expect(svg).toContain("SCALE 2.5:1");
    expect(svg).toContain("stroke-dasharray=\"2.4 1.4\"");
    expect(drawingValidation(normalizedOrThrow(drawing))).toHaveLength(0);
  });

  it("keeps GD&T datum references semantic and validates them", () => {
    const drawing = defaultDrawing("Semantic GD&T");
    const sheet = firstSheet(drawing);
    const front = sheet.views.find((view) => view.projection === "front")!;
    const frame = {
      ...defaultGdtAnnotation(0),
      x: 18,
      y: 18,
      symbol: "position" as const,
      tolerance: 0.25,
      diameter: true,
      modifier: "MMC" as const,
      datumRefs: parseDatumReferences("A(M) B C"),
      datums: "A B C",
      viewId: front.id,
    };
    sheet.annotations = [
      frame,
      { id: "datum-A", kind: "datum", x: 18, y: 34, label: "A" },
      { id: "datum-B", kind: "datum", x: 30, y: 34, label: "B" },
    ];
    const layout = layoutDrawing(drawing, projections);
    expect(layout.annotationLines.some((line) => line.kind === "gdt")).toBe(true);
    const svg = drawingSvg(layout);
    expect(svg).toContain("Ø0.25 (M)");
    expect(svg).toContain("A(M)");
    expect(svg).toContain("B");
    const issues = drawingValidation(drawing);
    expect(issues.filter((issue) => issue.level === "warning")).toHaveLength(1);
    expect(issues[0].message).toContain("Datum reference C");

    sheet.annotations.push({ id: "datum-A2", kind: "datum", x: 42, y: 34, label: "A" });
    expect(drawingValidation(drawing).some((issue) => issue.level === "error")).toBe(true);
  });

  it("resolves driving dimensions from feature fields and reports stale drivers", () => {
    const drawing = defaultDrawing("Driven part");
    const sheet = firstSheet(drawing);
    const front = sheet.views.find((view) => view.projection === "front")!;
    front.widthDriver = { featureId: "feat-box", field: "width" };
    front.widthValue = 72;
    front.heightDriver = { featureId: "feat-box", field: "height" };
    front.heightValue = 12;
    const features = [{ id: "feat-box", values: { width: 72, height: 12 } }];
    const values = drawingDriverValues(drawing, features);
    expect(values[`${sheet.id}:${front.id}:width`]).toBe(72);
    const layout = layoutDrawing(drawing, projections, { driverValues: values });
    expect(layout.views[0].texts.some((text) => text.text === "72")).toBe(true);
    expect(layout.views[0].texts.some((text) => text.text === "12")).toBe(true);
    expect(drawingModelIssues(drawing, features)).toHaveLength(0);
    expect(drawingModelIssues(drawing, []).filter((issue) => issue.level === "warning")).toHaveLength(2);

    front.widthValue = 88;
    const staleValues = drawingDriverValues(drawing, features);
    const drivenLayout = layoutDrawing(drawing, projections, { driverValues: staleValues });
    expect(drivenLayout.views[0].texts.some((text) => text.text === "72")).toBe(true);
    const normalized = normalizeDrawing(drawing);
    expect(normalized?.sheets[0].views.find((view) => view.id === front.id)?.widthDriver).toEqual({
      featureId: "feat-box",
      field: "width",
    });
  });
});

function normalizedOrThrow(drawing: BrepDrawing): BrepDrawing {
  const normalized = normalizeDrawing(drawing);
  if (!normalized) throw new Error("drawing did not validate");
  return normalized;
}
