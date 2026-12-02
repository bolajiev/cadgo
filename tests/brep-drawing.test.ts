import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  defaultAuxiliaryView,
  defaultDrawing,
  defaultGdtAnnotation,
  defaultSectionView,
  drawingProjectionSpecs,
  drawingSvg,
  layoutDrawing,
  normalizeDrawing,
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

describe("B-Rep drawing sheets", () => {
  it("lays out editable views with dimensions and hidden lines", () => {
    const drawing = defaultDrawing("Bracket drawing");
    drawing.views = drawing.views.map((view) => ({ ...view, hidden: true }));
    const layout = layoutDrawing(drawing, projections);
    expect(layout.views).toHaveLength(3);
    expect(layout.views.map((view) => view.label)).toEqual(["FRONT", "TOP", "RIGHT"]);
    expect(layout.views[0].hidden).toHaveLength(1);
    expect(layout.views[1].dimensionSize).toEqual({ width: 60, height: 40 });
    expect(layout.views[0].texts.some((text) => text.text === "60")).toBe(true);
    expect(layout.views[0].texts.some((text) => text.text === "10")).toBe(true);
    const svg = drawingSvg(layout);
    expect(svg).toContain("<polyline");
    expect(svg).toContain("FRONT");
    expect(svg).toContain("60");
    expect(svg).toContain('fill="none"');
    expect(svg).toContain("Bracket drawing");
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

  it("validates and clamps drawing documents", () => {
    const drawing = defaultDrawing("Valid part", "A3-landscape");
    drawing.scale = 0.5;
    const normalized = normalizeDrawing(drawing);
    expect(normalized?.sheet).toBe("A3-landscape");
    expect(normalized?.scale).toBe(0.5);
    expect(normalizeDrawing({ ...drawing, scale: 999 })).toBeNull();
    expect(normalizeDrawing({ ...drawing, sheet: "letter" })).toBeNull();
    expect(normalizeDrawing({ ...drawing, views: [] })).toBeNull();
  });

  it("hides disabled views and dimensions", () => {
    const drawing = defaultDrawing("Minimal sheet");
    drawing.views = drawing.views.map((view) =>
      view.projection === "front" ? { ...view, show: false } : view.projection === "top" ? { ...view, dimensions: false } : view,
    );
    const layout = layoutDrawing(drawing, projections);
    expect(layout.views.map((view) => view.projection)).toEqual(["top", "right"]);
    expect(layout.views[0].lines).toHaveLength(0);
  });
  it("adds section and auxiliary projection specs", () => {
    const drawing = defaultDrawing("Sectioned part");
    const section = defaultSectionView(0);
    section.projection = "section-1";
    section.sectionAxis = "x";
    section.sectionOffset = 4;
    section.sectionSide = "positive";
    const auxiliary = defaultAuxiliaryView(0);
    auxiliary.projection = "aux-1";
    auxiliary.auxNormal = [0.707, 0.707, 0];
    auxiliary.auxX = [0.707, -0.707, 0];
    drawing.views.push(section, auxiliary);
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
    const section = defaultSectionView(0);
    section.projection = "section-1";
    section.label = "SECTION A-A";
    section.widthValue = 99.9;
    section.heightValue = 88.8;
    drawing.views.push(section);
    const datum = {
      id: "datum-A",
      kind: "datum" as const,
      x: 16,
      y: 28,
      label: "A",
    };
    drawing.annotations = [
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
    expect(svg).toContain("A B C");
    expect(svg).toContain("REMOVE ALL BURRS");
    expect(svg).toContain("#555");
    const pdf = await drawingPdf(layout);
    expect(Buffer.from(pdf.slice(0, 5)).toString("latin1")).toBe("%PDF-");
    const document = await PDFDocument.load(pdf);
    expect(document.getPageCount()).toBe(1);
  });

});
