export type DrawingPoint = [number, number];
export type DrawingPolyline = DrawingPoint[];

export type DrawingProjectionName = "front" | "top" | "right";

export type DrawingProjectionView = {
  visible: DrawingPolyline[];
  hidden: DrawingPolyline[];
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    width: number;
    height: number;
  };
};

export type DrawingProjections = {
  format: string;
  views: Record<DrawingProjectionName, DrawingProjectionView>;
};

export type DrawingSheetId = "A4-landscape" | "A4-portrait" | "A3-landscape";

export type DrawingSheetSize = {
  id: DrawingSheetId;
  label: string;
  width: number;
  height: number;
};

export type DrawingView = {
  id: string;
  projection: DrawingProjectionName;
  label: string;
  x: number;
  y: number;
  show: boolean;
  hidden: boolean;
  dimensions: boolean;
  dimensionOffset: number;
};

export type BrepDrawing = {
  sheet: DrawingSheetId;
  title: string;
  number: string;
  scale: number;
  views: DrawingView[];
  updatedAt?: string;
};

export type DrawingLineKind = "frame" | "visible" | "hidden" | "dimension" | "tick";

export type DrawingLine = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: DrawingLineKind;
};

export type DrawingText = {
  x: number;
  y: number;
  text: string;
  size: number;
  anchor?: "start" | "middle" | "end";
  rotate?: number;
  bold?: boolean;
  faint?: boolean;
};

export type DrawingLayoutView = {
  id: string;
  projection: DrawingProjectionName;
  label: string;
  x: number;
  y: number;
  scale: number;
  showHidden: boolean;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number };
  visible: DrawingPolyline[];
  hidden: DrawingPolyline[];
  dimensionSize: { width: number; height: number };
  lines: DrawingLine[];
  texts: DrawingText[];
};

export type DrawingLayout = {
  sheet: DrawingSheetSize;
  drawing: BrepDrawing;
  frame: DrawingLine[];
  texts: DrawingText[];
  views: DrawingLayoutView[];
  titleBlock: { x: number; y: number; width: number; height: number };
};

export const DRAWING_SHEETS: Record<DrawingSheetId, DrawingSheetSize> = {
  "A4-landscape": { id: "A4-landscape", label: "A4 landscape", width: 297, height: 210 },
  "A4-portrait": { id: "A4-portrait", label: "A4 portrait", width: 210, height: 297 },
  "A3-landscape": { id: "A3-landscape", label: "A3 landscape", width: 420, height: 297 },
};

const SHEET_VIEWS: Record<DrawingSheetId, Record<DrawingProjectionName, { x: number; y: number }>> = {
  "A4-landscape": {
    front: { x: 62, y: 122 },
    top: { x: 62, y: 62 },
    right: { x: 170, y: 122 },
  },
  "A4-portrait": {
    front: { x: 65, y: 190 },
    top: { x: 65, y: 104 },
    right: { x: 150, y: 190 },
  },
  "A3-landscape": {
    front: { x: 90, y: 180 },
    top: { x: 90, y: 94 },
    right: { x: 240, y: 180 },
  },
};

const PROJECTION_LABELS: Record<DrawingProjectionName, string> = {
  front: "FRONT",
  top: "TOP",
  right: "RIGHT",
};

const PROJECTIONS: DrawingProjectionName[] = ["front", "top", "right"];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function defaultDrawing(title = "B-Rep part", sheet: DrawingSheetId = "A4-landscape"): BrepDrawing {
  const positions = SHEET_VIEWS[sheet];
  return {
    sheet,
    title: title.trim().slice(0, 120) || "B-Rep part",
    number: "DWG-001",
    scale: 1,
    views: PROJECTIONS.map((projection) => ({
      id: `view-${projection}`,
      projection,
      label: PROJECTION_LABELS[projection],
      x: positions[projection].x,
      y: positions[projection].y,
      show: true,
      hidden: false,
      dimensions: true,
      dimensionOffset: 8,
    })),
  };
}

export function normalizeDrawing(raw: unknown): BrepDrawing | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const sheet = record.sheet;
  if (sheet !== "A4-landscape" && sheet !== "A4-portrait" && sheet !== "A3-landscape") return null;
  const title = typeof record.title === "string" ? record.title.trim().slice(0, 120) : "";
  const number = typeof record.number === "string" ? record.number.trim().slice(0, 40) : "DWG-001";
  const scale = Number(record.scale);
  if (!Number.isFinite(scale) || scale < 0.05 || scale > 20) return null;
  if (!Array.isArray(record.views) || record.views.length < 1 || record.views.length > 6) return null;
  const views: DrawingView[] = [];
  const seen = new Set<string>();
  for (const entry of record.views) {
    if (!entry || typeof entry !== "object") return null;
    const view = entry as Record<string, unknown>;
    const projection = view.projection;
    if (projection !== "front" && projection !== "top" && projection !== "right") return null;
    if (seen.has(projection)) return null;
    seen.add(projection);
    const x = Number(view.x);
    const y = Number(view.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const dimensionOffset = Number(view.dimensionOffset ?? 8);
    if (!Number.isFinite(dimensionOffset) || dimensionOffset < 0 || dimensionOffset > 40) return null;
    views.push({
      id: typeof view.id === "string" && view.id ? view.id.slice(0, 60) : `view-${projection}`,
      projection,
      label:
        typeof view.label === "string" && view.label.trim()
          ? view.label.trim().slice(0, 24)
          : PROJECTION_LABELS[projection],
      x,
      y,
      show: view.show !== false,
      hidden: view.hidden === true,
      dimensions: view.dimensions !== false,
      dimensionOffset,
    });
  }
  return {
    sheet,
    title: title || "B-Rep part",
    number: number || "DWG-001",
    scale,
    views,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : undefined,
  };
}

function dimLine(
  lines: DrawingLine[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: DrawingLineKind = "dimension",
) {
  lines.push({ x1, y1, x2, y2, kind });
}

function addDimensions(
  view: DrawingLayoutView,
  width: number,
  height: number,
  offset: number,
): void {
  const b = view.bounds;
  const horizontalY = b.maxY + offset;
  const verticalX = b.minX - offset;
  dimLine(view.lines, b.minX, b.maxY, b.minX, horizontalY + 2);
  dimLine(view.lines, b.maxX, b.maxY, b.maxX, horizontalY + 2);
  dimLine(view.lines, b.minX, horizontalY, b.maxX, horizontalY);
  dimLine(view.lines, b.minX - 1.2, horizontalY + 1.2, b.minX + 1.2, horizontalY - 1.2, "tick");
  dimLine(view.lines, b.maxX - 1.2, horizontalY + 1.2, b.maxX + 1.2, horizontalY - 1.2, "tick");
  view.texts.push({
    x: (b.minX + b.maxX) / 2,
    y: horizontalY - 1.4,
    text: formatDimension(width),
    size: 3.2,
    anchor: "middle",
  });

  dimLine(view.lines, b.minX, b.minY, verticalX - 2, b.minY);
  dimLine(view.lines, b.minX, b.maxY, verticalX - 2, b.maxY);
  dimLine(view.lines, verticalX, b.minY, verticalX, b.maxY);
  dimLine(view.lines, verticalX - 1.2, b.minY + 1.2, verticalX + 1.2, b.minY - 1.2, "tick");
  dimLine(view.lines, verticalX - 1.2, b.maxY + 1.2, verticalX + 1.2, b.maxY - 1.2, "tick");
  view.texts.push({
    x: verticalX + 1.6,
    y: (b.minY + b.maxY) / 2,
    text: formatDimension(height),
    size: 3.2,
    anchor: "start",
  });
}

function formatDimension(value: number): string {
  return Number(value.toFixed(1)).toString();
}

export function layoutDrawing(drawing: BrepDrawing, projections: DrawingProjections): DrawingLayout {
  const sheet = DRAWING_SHEETS[drawing.sheet] ?? DRAWING_SHEETS["A4-landscape"];
  const frame: DrawingLine[] = [
    { x1: 8, y1: 8, x2: sheet.width - 8, y2: 8, kind: "frame" },
    { x1: sheet.width - 8, y1: 8, x2: sheet.width - 8, y2: sheet.height - 8, kind: "frame" },
    { x1: sheet.width - 8, y1: sheet.height - 8, x2: 8, y2: sheet.height - 8, kind: "frame" },
    { x1: 8, y1: sheet.height - 8, x2: 8, y2: 8, kind: "frame" },
  ];
  const titleBlock = { x: sheet.width - 105, y: sheet.height - 38, width: 95, height: 28 };
  const displayTitle = drawing.title.length > 52 ? `${drawing.title.slice(0, 49)}…` : drawing.title;
  const titleSize = Math.max(2.8, Math.min(5, 84 / Math.max(1, displayTitle.length * 0.56)));
  const texts: DrawingText[] = [
    {
      x: 12,
      y: sheet.height - 12,
      text: "UNLESS OTHERWISE SPECIFIED · DIMENSIONS IN MM · OPEN CASCADE B-REP",
      size: 2.5,
      faint: true,
    },
    {
      x: titleBlock.x + 3,
      y: titleBlock.y + 6,
      text: "CADGO · REAL CAD",
      size: 3,
      bold: true,
    },
    {
      x: titleBlock.x + 3,
      y: titleBlock.y + 14,
      text: displayTitle,
      size: titleSize,
      bold: true,
    },
    {
      x: titleBlock.x + 3,
      y: titleBlock.y + 21,
      text: `${drawing.number.slice(0, 28)} · ${sheet.label.toUpperCase()} · SCALE ${drawing.scale}:1`,
      size: 2.6,
      faint: true,
    },
  ];
  const blockLines: DrawingLine[] = [
    { x1: titleBlock.x, y1: titleBlock.y, x2: titleBlock.x + titleBlock.width, y2: titleBlock.y, kind: "frame" },
    {
      x1: titleBlock.x + titleBlock.width,
      y1: titleBlock.y,
      x2: titleBlock.x + titleBlock.width,
      y2: titleBlock.y + titleBlock.height,
      kind: "frame",
    },
    {
      x1: titleBlock.x + titleBlock.width,
      y1: titleBlock.y + titleBlock.height,
      x2: titleBlock.x,
      y2: titleBlock.y + titleBlock.height,
      kind: "frame",
    },
    { x1: titleBlock.x, y1: titleBlock.y + titleBlock.height, x2: titleBlock.x, y2: titleBlock.y, kind: "frame" },
    {
      x1: titleBlock.x,
      y1: titleBlock.y + 9,
      x2: titleBlock.x + titleBlock.width,
      y2: titleBlock.y + 9,
      kind: "frame",
    },
    {
      x1: titleBlock.x,
      y1: titleBlock.y + 17,
      x2: titleBlock.x + titleBlock.width,
      y2: titleBlock.y + 17,
      kind: "frame",
    },
  ];
  frame.push(...blockLines);

  const views: DrawingLayoutView[] = [];
  for (const view of drawing.views) {
    if (!view.show) continue;
    const projection = projections.views[view.projection];
    if (!projection) continue;
    const centerX = (projection.bounds.minX + projection.bounds.maxX) / 2;
    const centerY = (projection.bounds.minY + projection.bounds.maxY) / 2;
    const map = (point: DrawingPoint): DrawingPoint => [
      view.x + (point[0] - centerX) * drawing.scale,
      view.y - (point[1] - centerY) * drawing.scale,
    ];
    const visible = projection.visible.map((path) => path.map(map));
    const hidden = view.hidden ? projection.hidden.map((path) => path.map(map)) : [];
    const width = projection.bounds.width * drawing.scale;
    const height = projection.bounds.height * drawing.scale;
    const bounds = {
      minX: view.x - width / 2,
      maxX: view.x + width / 2,
      minY: view.y - height / 2,
      maxY: view.y + height / 2,
      width,
      height,
    };
    const layoutView: DrawingLayoutView = {
      id: view.id,
      projection: view.projection,
      label: view.label,
      x: view.x,
      y: view.y,
      scale: drawing.scale,
      showHidden: view.hidden,
      bounds,
      visible,
      hidden,
      dimensionSize: { width: projection.bounds.width, height: projection.bounds.height },
      lines: [],
      texts: [
        {
          x: view.x,
          y: bounds.minY - 4,
          text: view.label,
          size: 3.5,
          anchor: "middle",
          bold: true,
        },
      ],
    };
    if (view.dimensions) addDimensions(layoutView, projection.bounds.width, projection.bounds.height, view.dimensionOffset);
    views.push(layoutView);
  }

  return {
    sheet,
    drawing,
    frame,
    texts: [...texts, ...views.flatMap((view) => view.texts)],
    views,
    titleBlock,
  };
}

export function drawingSvg(layout: DrawingLayout): string {
  const esc = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const line = (item: DrawingLine) => {
    const stroke =
      item.kind === "hidden" ? "#777" : item.kind === "dimension" || item.kind === "tick" ? "#333" : "#111";
    const width = item.kind === "frame" ? 0.35 : item.kind === "hidden" ? 0.22 : 0.22;
    return `<line x1="${item.x1}" y1="${item.y1}" x2="${item.x2}" y2="${item.y2}" fill="none" stroke="${stroke}" stroke-width="${width}" />`;
  };
  const text = (item: DrawingText) => {
    const anchor = item.anchor ?? "start";
    const rotate = item.rotate ? ` transform="rotate(${item.rotate} ${item.x} ${item.y})"` : "";
    return `<text x="${item.x}" y="${item.y}" text-anchor="${anchor}" font-family="Helvetica, Arial, sans-serif" font-size="${item.size}" font-weight="${item.bold ? 700 : 400}" fill="${item.faint ? "#666" : "#111"}"${rotate}>${esc(item.text)}</text>`;
  };
  const paths: string[] = [];
  for (const view of layout.views) {
    for (const path of view.visible) {
      paths.push(
        `<polyline points="${path.map(([x, y]) => `${x},${y}`).join(" ")}" fill="none" stroke="#111" stroke-width="0.38" />`,
      );
    }
    for (const path of view.hidden) {
      paths.push(
        `<polyline points="${path.map(([x, y]) => `${x},${y}`).join(" ")}" fill="none" stroke="#777" stroke-width="0.22" stroke-dasharray="1.6 1.2" />`,
      );
    }
    paths.push(...view.lines.map(line));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.sheet.width}mm" height="${layout.sheet.height}mm" viewBox="0 0 ${layout.sheet.width} ${layout.sheet.height}">
<rect x="0" y="0" width="${layout.sheet.width}" height="${layout.sheet.height}" fill="#fff" />
${layout.frame.map(line).join("\n")}
${paths.join("\n")}
${layout.texts.map(text).join("\n")}
</svg>`;
}
