export type DrawingPoint = [number, number];
export type DrawingPolyline = DrawingPoint[];

export type DrawingProjectionName = "front" | "top" | "right";
export type DrawingViewKind = "orthographic" | "section" | "auxiliary";
export type DrawingSectionAxis = "x" | "y" | "z";
export type DrawingSectionSide = "positive" | "negative";
export type DrawingVector3 = [number, number, number];
export type DrawingGdtSymbol =
  | "flatness"
  | "position"
  | "perpendicularity"
  | "parallelism"
  | "circularity"
  | "profile";

export type DrawingAnnotation = {
  id: string;
  kind: "gdt" | "datum" | "note";
  x: number;
  y: number;
  symbol?: DrawingGdtSymbol;
  tolerance?: number;
  diameter?: boolean;
  datums?: string;
  label?: string;
  text?: string;
};

export type DrawingProjectionView = {
  visible: DrawingPolyline[];
  hidden: DrawingPolyline[];
  hatch?: DrawingPolyline[];
  section?: boolean;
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
  views: Record<string, DrawingProjectionView>;
};

export type DrawingProjectionSpec = {
  key: string;
  normal: DrawingVector3;
  x: DrawingVector3;
  flipY: boolean;
  section?: {
    axis: DrawingSectionAxis;
    offset: number;
    side: DrawingSectionSide;
    hatchSpacing: number;
  };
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
  kind: DrawingViewKind;
  projection: string;
  label: string;
  x: number;
  y: number;
  show: boolean;
  hidden: boolean;
  dimensions: boolean;
  dimensionOffset: number;
  sectionAxis?: DrawingSectionAxis;
  sectionOffset?: number;
  sectionSide?: DrawingSectionSide;
  auxNormal?: DrawingVector3;
  auxX?: DrawingVector3;
  widthValue?: number;
  heightValue?: number;
};

export type BrepDrawing = {
  sheet: DrawingSheetId;
  title: string;
  number: string;
  scale: number;
  views: DrawingView[];
  annotations: DrawingAnnotation[];
  updatedAt?: string;
};

export type DrawingLineKind = "frame" | "visible" | "hidden" | "section" | "dimension" | "tick" | "gdt";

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
  kind: DrawingViewKind;
  projection: string;
  label: string;
  x: number;
  y: number;
  scale: number;
  showHidden: boolean;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number };
  visible: DrawingPolyline[];
  hidden: DrawingPolyline[];
  hatch: DrawingPolyline[];
  dimensionSize: { width: number; height: number };
  lines: DrawingLine[];
  texts: DrawingText[];
};

export type DrawingLayout = {
  sheet: DrawingSheetSize;
  drawing: BrepDrawing;
  frame: DrawingLine[];
  annotationLines: DrawingLine[];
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

const STANDARD_SPECS: Record<DrawingProjectionName, Omit<DrawingProjectionSpec, "key">> = {
  front: { normal: [0, 1, 0], x: [1, 0, 0], flipY: true },
  top: { normal: [0, 0, 1], x: [1, 0, 0], flipY: false },
  right: { normal: [1, 0, 0], x: [0, 1, 0], flipY: false },
};

export function standardProjectionSpecs(): DrawingProjectionSpec[] {
  return PROJECTIONS.map((projection) => ({ key: projection, ...STANDARD_SPECS[projection] }));
}

function normalizeVector(value: unknown): DrawingVector3 | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const vector = value.map((entry) => Number(entry));
  if (!vector.every(Number.isFinite)) return null;
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (length < 1e-9) return null;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

export function drawingProjectionSpecs(drawing: BrepDrawing): DrawingProjectionSpec[] {
  const specs = new Map<string, DrawingProjectionSpec>();
  for (const view of drawing.views) {
    if (view.kind === "orthographic") {
      const standard = STANDARD_SPECS[view.projection as DrawingProjectionName];
      if (standard) specs.set(view.projection, { key: view.projection, ...standard });
      continue;
    }
    if (view.kind === "section") {
      const axis = view.sectionAxis ?? "x";
      const side = view.sectionSide ?? "positive";
      const sign = side === "positive" ? -1 : 1;
      const normal: DrawingVector3 =
        axis === "x" ? [sign, 0, 0] : axis === "y" ? [0, sign, 0] : [0, 0, sign];
      const xDirection: DrawingVector3 =
        axis === "x" ? [0, 1, 0] : axis === "y" ? [1, 0, 0] : [1, 0, 0];
      specs.set(view.projection, {
        key: view.projection,
        normal,
        x: xDirection,
        flipY: false,
        section: {
          axis,
          offset: view.sectionOffset ?? 0,
          side,
          hatchSpacing: 2.5,
        },
      });
      continue;
    }
    if (view.kind === "auxiliary") {
      const normal = normalizeVector(view.auxNormal) ?? normalizeVector([1, 1, 0])!;
      let xDirection = normalizeVector(view.auxX) ?? normalizeVector([1, -1, 0])!;
      const dot = xDirection[0] * normal[0] + xDirection[1] * normal[1] + xDirection[2] * normal[2];
      const orthogonal: DrawingVector3 = [
        xDirection[0] - normal[0] * dot,
        xDirection[1] - normal[1] * dot,
        xDirection[2] - normal[2] * dot,
      ];
      xDirection = normalizeVector(orthogonal) ?? normalizeVector([0, 0, 1])!;
      specs.set(view.projection, { key: view.projection, normal, x: xDirection, flipY: false });
    }
  }
  return [...specs.values()];
}

export function defaultSectionView(index = 0, sheet: DrawingSheetId = "A4-landscape"): DrawingView {
  const letter = String.fromCharCode(65 + (index % 26));
  const size = DRAWING_SHEETS[sheet];
  const id = `section-${Date.now().toString(36)}-${index}`;
  return {
    id,
    kind: "section",
    projection: id,
    label: `SECTION ${letter}-${letter}`,
    x: size.width - 75,
    y: 60 + (index % 3) * 45,
    show: true,
    hidden: false,
    dimensions: true,
    dimensionOffset: 8,
    sectionAxis: "x",
    sectionOffset: 0,
    sectionSide: "positive",
  };
}

export function defaultAuxiliaryView(index = 0, sheet: DrawingSheetId = "A4-landscape"): DrawingView {
  const size = DRAWING_SHEETS[sheet];
  const id = `aux-${Date.now().toString(36)}-${index}`;
  return {
    id,
    kind: "auxiliary",
    projection: id,
    label: "AUXILIARY",
    x: size.width - 75,
    y: 60 + (index % 3) * 45,
    show: true,
    hidden: false,
    dimensions: true,
    dimensionOffset: 8,
    auxNormal: [1, 1, 0],
    auxX: [1, -1, 0],
  };
}

export function defaultGdtAnnotation(index = 0, sheet: DrawingSheetId = "A4-landscape"): DrawingAnnotation {
  const size = DRAWING_SHEETS[sheet];
  return {
    id: `gdt-${Date.now().toString(36)}-${index}`,
    kind: "gdt",
    x: 18,
    y: 24 + (index % 6) * 9,
    symbol: "position",
    tolerance: 0.2,
    diameter: true,
    datums: "A B C",
  };
}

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
      kind: "orthographic" as const,
      projection,
      label: PROJECTION_LABELS[projection],
      x: positions[projection].x,
      y: positions[projection].y,
      show: true,
      hidden: false,
      dimensions: true,
      dimensionOffset: 8,
    })),
    annotations: [],
  };
}

const GDT_SYMBOLS: DrawingGdtSymbol[] = [
  "flatness",
  "position",
  "perpendicularity",
  "parallelism",
  "circularity",
  "profile",
];

export function normalizeDrawing(raw: unknown): BrepDrawing | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const sheet = record.sheet;
  if (sheet !== "A4-landscape" && sheet !== "A4-portrait" && sheet !== "A3-landscape") return null;
  const title = typeof record.title === "string" ? record.title.trim().slice(0, 120) : "";
  const number = typeof record.number === "string" ? record.number.trim().slice(0, 40) : "DWG-001";
  const scale = Number(record.scale);
  if (!Number.isFinite(scale) || scale < 0.05 || scale > 20) return null;
  if (!Array.isArray(record.views) || record.views.length < 1 || record.views.length > 10) return null;
  const views: DrawingView[] = [];
  const seenIds = new Set<string>();
  const seenProjections = new Set<string>();
  for (const entry of record.views) {
    if (!entry || typeof entry !== "object") return null;
    const view = entry as Record<string, unknown>;
    const kind: DrawingViewKind =
      view.kind === "section" || view.kind === "auxiliary"
        ? view.kind
        : "orthographic";
    const rawProjection = typeof view.projection === "string" ? view.projection.trim().slice(0, 60) : "";
    const id =
      typeof view.id === "string" && view.id
        ? view.id.slice(0, 60)
        : `${kind}-${views.length + 1}`;
    if (seenIds.has(id)) return null;
    seenIds.add(id);
    let projection = rawProjection || id;
    if (kind === "orthographic") {
      if (projection !== "front" && projection !== "top" && projection !== "right") return null;
    } else if (!projection) {
      projection = id;
    }
    if (seenProjections.has(projection)) return null;
    seenProjections.add(projection);
    const x = Number(view.x);
    const y = Number(view.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const dimensionOffset = Number(view.dimensionOffset ?? 8);
    if (!Number.isFinite(dimensionOffset) || dimensionOffset < 0 || dimensionOffset > 40) return null;
    const readOptionalNumber = (value: unknown): number | undefined | null => {
      if (value === undefined || value === null || value === "") return undefined;
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    };
    const widthValue = readOptionalNumber(view.widthValue);
    const heightValue = readOptionalNumber(view.heightValue);
    if (widthValue === null || heightValue === null) return null;
    const sectionAxis: DrawingSectionAxis =
      view.sectionAxis === "y" || view.sectionAxis === "z" ? view.sectionAxis : "x";
    const sectionOffset = Number(view.sectionOffset ?? 0);
    if (kind === "section" && (!Number.isFinite(sectionOffset) || Math.abs(sectionOffset) > 10000)) {
      return null;
    }
    const sectionSide: DrawingSectionSide =
      view.sectionSide === "negative" ? "negative" : "positive";
    const auxNormal = normalizeVector(view.auxNormal) ?? [1, 1, 0];
    const auxX = normalizeVector(view.auxX) ?? [1, -1, 0];
    views.push({
      id,
      kind,
      projection,
      label:
        typeof view.label === "string" && view.label.trim()
          ? view.label.trim().slice(0, 24)
          : kind === "section"
            ? "SECTION A-A"
            : kind === "auxiliary"
              ? "AUXILIARY"
              : PROJECTION_LABELS[projection as DrawingProjectionName],
      x,
      y,
      show: view.show !== false,
      hidden: view.hidden === true,
      dimensions: view.dimensions !== false,
      dimensionOffset,
      ...(kind === "section"
        ? { sectionAxis, sectionOffset, sectionSide }
        : {}),
      ...(kind === "auxiliary" ? { auxNormal, auxX } : {}),
      ...(widthValue !== undefined ? { widthValue } : {}),
      ...(heightValue !== undefined ? { heightValue } : {}),
    });
  }
  const annotations: DrawingAnnotation[] = [];
  if (record.annotations !== undefined) {
    if (!Array.isArray(record.annotations) || record.annotations.length > 24) return null;
    const seenAnnotations = new Set<string>();
    for (const entry of record.annotations) {
      if (!entry || typeof entry !== "object") return null;
      const annotation = entry as Record<string, unknown>;
      const kind =
        annotation.kind === "datum" || annotation.kind === "note" ? annotation.kind : "gdt";
      const id =
        typeof annotation.id === "string" && annotation.id
          ? annotation.id.slice(0, 60)
          : `${kind}-${annotations.length + 1}`;
      if (seenAnnotations.has(id)) return null;
      seenAnnotations.add(id);
      const x = Number(annotation.x);
      const y = Number(annotation.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      if (kind === "gdt") {
        const symbol = GDT_SYMBOLS.includes(annotation.symbol as DrawingGdtSymbol)
          ? (annotation.symbol as DrawingGdtSymbol)
          : "position";
        const tolerance = Number(annotation.tolerance ?? 0.2);
        if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 100) return null;
        const datums =
          typeof annotation.datums === "string"
            ? annotation.datums.trim().slice(0, 12)
            : "A B C";
        annotations.push({
          id,
          kind,
          x,
          y,
          symbol,
          tolerance,
          diameter: annotation.diameter !== false,
          datums,
        });
      } else if (kind === "datum") {
        const label =
          typeof annotation.label === "string"
            ? annotation.label.trim().slice(0, 3).toUpperCase()
            : "A";
        if (!label) return null;
        annotations.push({ id, kind, x, y, label });
      } else {
        const text =
          typeof annotation.text === "string" ? annotation.text.trim().slice(0, 120) : "";
        if (!text) return null;
        annotations.push({ id, kind, x, y, text });
      }
    }
  }
  return {
    sheet,
    title: title || "B-Rep part",
    number: number || "DWG-001",
    scale,
    views,
    annotations,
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
  widthValue?: number,
  heightValue?: number,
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
    text: formatDimension(widthValue ?? width),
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
    text: formatDimension(heightValue ?? height),
    size: 3.2,
    anchor: "start",
  });
}

function formatDimension(value: number): string {
  return Number(value.toFixed(1)).toString();
}

function gdtSymbolLines(
  symbol: DrawingGdtSymbol,
  cx: number,
  cy: number,
  lines: DrawingLine[],
): void {
  const segment = (x1: number, y1: number, x2: number, y2: number) =>
    lines.push({ x1, y1, x2, y2, kind: "gdt" });
  if (symbol === "flatness") {
    segment(cx - 2.4, cy + 1.4, cx + 1.6, cy + 1.4);
    segment(cx + 1.6, cy + 1.4, cx + 2.4, cy - 1.4);
    segment(cx + 2.4, cy - 1.4, cx - 1.6, cy - 1.4);
    segment(cx - 1.6, cy - 1.4, cx - 2.4, cy + 1.4);
    return;
  }
  if (symbol === "position") {
    const radius = 2;
    for (let index = 0; index < 8; index += 1) {
      const a = (index / 8) * Math.PI * 2;
      const b = ((index + 1) / 8) * Math.PI * 2;
      segment(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, cx + Math.cos(b) * radius, cy + Math.sin(b) * radius);
    }
    segment(cx - 2.8, cy, cx + 2.8, cy);
    segment(cx, cy - 2.8, cx, cy + 2.8);
    return;
  }
  if (symbol === "perpendicularity") {
    segment(cx - 1.2, cy + 2.6, cx - 1.2, cy - 2.6);
    segment(cx - 3, cy + 2.6, cx + 1.4, cy + 2.6);
    return;
  }
  if (symbol === "parallelism") {
    segment(cx - 2.2, cy + 2.6, cx - 0.8, cy - 2.6);
    segment(cx + 0.5, cy + 2.6, cx + 1.9, cy - 2.6);
    return;
  }
  if (symbol === "circularity") {
    const radius = 2.3;
    for (let index = 0; index < 8; index += 1) {
      const a = (index / 8) * Math.PI * 2;
      const b = ((index + 1) / 8) * Math.PI * 2;
      segment(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, cx + Math.cos(b) * radius, cy + Math.sin(b) * radius);
    }
    return;
  }
  // profile of a surface: an open upper arc
  const points: DrawingPoint[] = [];
  for (let index = 0; index <= 10; index += 1) {
    const angle = Math.PI - (index / 10) * Math.PI;
    points.push([cx + Math.cos(angle) * 2.4, cy - Math.sin(angle) * 1.8 + 0.6]);
  }
  for (let index = 1; index < points.length; index += 1) {
    segment(points[index - 1][0], points[index - 1][1], points[index][0], points[index][1]);
  }
}

function addAnnotation(
  annotation: DrawingAnnotation,
  lines: DrawingLine[],
  texts: DrawingText[],
): void {
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    lines.push({ x1, y1, x2, y2, kind: "gdt" });
  if (annotation.kind === "gdt") {
    const x = annotation.x;
    const y = annotation.y;
    const height = 6.5;
    const symbolWidth = 8;
    const toleranceWidth = 14;
    const datumWidth = 14;
    const width = symbolWidth + toleranceWidth + datumWidth;
    line(x, y, x + width, y);
    line(x + width, y, x + width, y + height);
    line(x + width, y + height, x, y + height);
    line(x, y + height, x, y);
    line(x + symbolWidth, y, x + symbolWidth, y + height);
    line(x + symbolWidth + toleranceWidth, y, x + symbolWidth + toleranceWidth, y + height);
    gdtSymbolLines(annotation.symbol ?? "position", x + symbolWidth / 2, y + height / 2, lines);
    const tolerance = `${annotation.diameter === false ? "" : "Ø"}${Number((annotation.tolerance ?? 0.2).toFixed(3))}`;
    texts.push({ x: x + symbolWidth + 1.5, y: y + 4.4, text: tolerance, size: 2.8 });
    if (annotation.datums) {
      texts.push({
        x: x + symbolWidth + toleranceWidth + 1.5,
        y: y + 4.4,
        text: annotation.datums,
        size: 2.8,
      });
    }
    return;
  }
  if (annotation.kind === "datum") {
    const x = annotation.x;
    const y = annotation.y;
    const size = 7;
    line(x, y, x + size, y);
    line(x + size, y, x + size, y + size);
    line(x + size, y + size, x, y + size);
    line(x, y + size, x, y);
    texts.push({
      x: x + size / 2,
      y: y + 5,
      text: annotation.label ?? "A",
      size: 3.6,
      anchor: "middle",
      bold: true,
    });
    line(x + size / 2, y + size, x + size / 2, y + size + 5);
    line(x + size / 2, y + size + 5, x + size / 2 - 1.8, y + size + 8.2);
    line(x + size / 2 - 1.8, y + size + 8.2, x + size / 2 + 1.8, y + size + 8.2);
    line(x + size / 2 + 1.8, y + size + 8.2, x + size / 2, y + size + 5);
    return;
  }
  texts.push({ x: annotation.x, y: annotation.y + 3, text: annotation.text ?? "", size: 3.2 });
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

  const annotationLines: DrawingLine[] = [];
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
    const hatch = (projection.hatch ?? []).map((path) => path.map(map));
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
      kind: view.kind,
      projection: view.projection,
      label: view.label,
      x: view.x,
      y: view.y,
      scale: drawing.scale,
      showHidden: view.hidden,
      bounds,
      visible,
      hidden,
      hatch,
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
    if (view.dimensions) {
      addDimensions(
        layoutView,
        projection.bounds.width,
        projection.bounds.height,
        view.dimensionOffset,
        view.widthValue,
        view.heightValue,
      );
    }
    views.push(layoutView);
  }
  for (const annotation of drawing.annotations) {
    addAnnotation(annotation, annotationLines, texts);
  }

  return {
    sheet,
    drawing,
    frame,
    annotationLines,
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
    for (const path of view.hatch) {
      paths.push(
        `<polyline points="${path.map(([x, y]) => `${x},${y}`).join(" ")}" fill="none" stroke="#555" stroke-width="0.16" />`,
      );
    }
    paths.push(...view.lines.map(line));
  }
  paths.push(...layout.annotationLines.map(line));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.sheet.width}mm" height="${layout.sheet.height}mm" viewBox="0 0 ${layout.sheet.width} ${layout.sheet.height}">
<rect x="0" y="0" width="${layout.sheet.width}" height="${layout.sheet.height}" fill="#fff" />
${layout.frame.map(line).join("\n")}
${paths.join("\n")}
${layout.texts.map(text).join("\n")}
</svg>`;
}
