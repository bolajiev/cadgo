export type DrawingPoint = [number, number];
export type DrawingPolyline = DrawingPoint[];

export type DrawingProjectionName = "front" | "top" | "right";
export type DrawingViewKind = "orthographic" | "section" | "auxiliary" | "detail";
export type DrawingSectionAxis = "x" | "y" | "z";
export type DrawingSectionSide = "positive" | "negative";
export type DrawingVector3 = [number, number, number];
export type DrawingGdtSymbol =
  | "flatness"
  | "position"
  | "perpendicularity"
  | "parallelism"
  | "circularity"
  | "profile"
  | "straightness"
  | "cylindricity"
  | "angularity";
export type DrawingMaterialModifier = "MMC" | "LMC" | "RFS";

export type DrawingDatumReference = {
  label: string;
  modifier?: DrawingMaterialModifier;
};

export type DrawingDimensionDriver = {
  featureId: string;
  field: string;
};

export type DrawingAnnotation = {
  id: string;
  kind: "gdt" | "datum" | "note";
  x: number;
  y: number;
  symbol?: DrawingGdtSymbol;
  tolerance?: number;
  diameter?: boolean;
  datums?: string;
  datumRefs?: DrawingDatumReference[];
  modifier?: DrawingMaterialModifier;
  label?: string;
  text?: string;
  viewId?: string;
  target?: DrawingPoint;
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
  detailOf?: string;
  detailCenter?: DrawingPoint;
  detailRadius?: number;
  detailZoom?: number;
  widthDriver?: DrawingDimensionDriver;
  heightDriver?: DrawingDimensionDriver;
};

export type DrawingSheet = {
  id: string;
  sheet: DrawingSheetId;
  title: string;
  number: string;
  scale: number;
  views: DrawingView[];
  annotations: DrawingAnnotation[];
};

export type BrepDrawing = {
  sheets: DrawingSheet[];
  activeSheetId: string;
  updatedAt?: string;
};

export type DrawingIssueLevel = "error" | "warning";

export type DrawingIssue = {
  sheetId: string;
  level: DrawingIssueLevel;
  message: string;
  viewId?: string;
  annotationId?: string;
};

export type DrawingFeatureLike = {
  id: string;
  values: Record<string, string | number>;
};

export type DrawingLineKind =
  | "frame"
  | "visible"
  | "hidden"
  | "section"
  | "dimension"
  | "tick"
  | "gdt"
  | "detail";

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
  sheetDocument: DrawingSheet;
  frame: DrawingLine[];
  annotationLines: DrawingLine[];
  texts: DrawingText[];
  views: DrawingLayoutView[];
  titleBlock: { x: number; y: number; width: number; height: number };
};

export type DrawingLayoutOptions = {
  sheetId?: string;
  driverValues?: Record<string, number>;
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

const GDT_SYMBOLS: DrawingGdtSymbol[] = [
  "flatness",
  "position",
  "perpendicularity",
  "parallelism",
  "circularity",
  "profile",
  "straightness",
  "cylindricity",
  "angularity",
];

const MATERIAL_MODIFIERS: DrawingMaterialModifier[] = ["MMC", "LMC", "RFS"];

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
  for (const sheet of drawing.sheets) {
    for (const view of sheet.views) {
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
  }
  return [...specs.values()];
}

export function activeDrawingSheet(drawing: BrepDrawing): DrawingSheet {
  return drawing.sheets.find((sheet) => sheet.id === drawing.activeSheetId) ?? drawing.sheets[0];
}

function sheetId(index: number): string {
  return `sheet-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`;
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

export function defaultDetailView(
  index = 0,
  sheet: DrawingSheetId = "A4-landscape",
  sourceProjection = "front",
  center: DrawingPoint = [0, 0],
  radius = 10,
): DrawingView {
  const letter = String.fromCharCode(65 + (index % 26));
  const size = DRAWING_SHEETS[sheet];
  const id = `detail-${Date.now().toString(36)}-${index}`;
  return {
    id,
    kind: "detail",
    projection: id,
    label: `DETAIL ${letter}`,
    x: size.width - 65,
    y: 60 + (index % 3) * 45,
    show: true,
    hidden: false,
    dimensions: false,
    dimensionOffset: 8,
    detailOf: sourceProjection,
    detailCenter: center,
    detailRadius: radius,
    detailZoom: 2.5,
  };
}

export function defaultGdtAnnotation(index = 0, _sheet: DrawingSheetId = "A4-landscape"): DrawingAnnotation {
  return {
    id: `gdt-${Date.now().toString(36)}-${index}`,
    kind: "gdt",
    x: 18,
    y: 24 + (index % 6) * 9,
    symbol: "position",
    tolerance: 0.2,
    diameter: true,
    modifier: "RFS",
    datums: "A B C",
    datumRefs: [{ label: "A" }, { label: "B" }, { label: "C" }],
  };
}

export function defaultDrawing(title = "B-Rep part", sheet: DrawingSheetId = "A4-landscape"): BrepDrawing {
  const positions = SHEET_VIEWS[sheet];
  const sheetDocument: DrawingSheet = {
    id: sheetId(0),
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
  return {
    sheets: [sheetDocument],
    activeSheetId: sheetDocument.id,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function tokenModifier(value: string | undefined): DrawingMaterialModifier | undefined {
  const code = value?.trim().toUpperCase();
  if (code === "M" || code === "MMC") return "MMC";
  if (code === "L" || code === "LMC") return "LMC";
  if (code === "R" || code === "RFS") return "RFS";
  return undefined;
}

function readDatumRefs(value: unknown, datums: string): DrawingDatumReference[] {
  const refs: DrawingDatumReference[] = [];
  if (Array.isArray(value)) {
    for (const entry of value.slice(0, 3)) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      const label = typeof record.label === "string" ? record.label.trim().toUpperCase() : "";
      if (!/^[A-Z]{1,2}$/.test(label)) continue;
      const modifier = tokenModifier(typeof record.modifier === "string" ? record.modifier : undefined);
      refs.push({ label, ...(modifier && modifier !== "RFS" ? { modifier } : {}) });
    }
  }
  if (!refs.length && datums) {
    for (const token of datums.split(/[\s,|]+/).filter(Boolean).slice(0, 3)) {
      const match = /^([A-Za-z]{1,2})(?:[-(]([A-Za-z]{1,3})[)]?)?$/.exec(token);
      if (!match) continue;
      const modifier = tokenModifier(match[2]);
      refs.push({ label: match[1].toUpperCase(), ...(modifier && modifier !== "RFS" ? { modifier } : {}) });
    }
  }
  return refs;
}

export function parseDatumReferences(input: string): DrawingDatumReference[] {
  return readDatumRefs(undefined, input);
}

export function formatDatumReferences(refs: DrawingDatumReference[] | undefined): string {
  return (refs ?? []).map((ref) => `${ref.label}${ref.modifier ? `(${ref.modifier[0]})` : ""}`).join(" ");
}

export function normalizeDrawing(raw: unknown): BrepDrawing | null {  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;

  const rawSheets: unknown[] = Array.isArray(record.sheets)
    ? record.sheets
    : typeof record.sheet === "string"
      ? [record]
      : [];
  if (rawSheets.length < 1 || rawSheets.length > 8) return null;

  const sheets: DrawingSheet[] = [];
  const seenSheetIds = new Set<string>();
  for (const entry of rawSheets) {
    if (!entry || typeof entry !== "object") return null;
    const sheetRecord = entry as Record<string, unknown>;
    const size = sheetRecord.sheet;
    if (size !== "A4-landscape" && size !== "A4-portrait" && size !== "A3-landscape") return null;
    const title =
      typeof sheetRecord.title === "string" ? sheetRecord.title.trim().slice(0, 120) : "B-Rep part";
    const number =
      typeof sheetRecord.number === "string"
        ? sheetRecord.number.trim().slice(0, 40)
        : `DWG-${String(sheets.length + 1).padStart(3, "0")}`;
    const scale = Number(sheetRecord.scale);
    if (!Number.isFinite(scale) || scale < 0.05 || scale > 20) return null;
    if (
      !Array.isArray(sheetRecord.views) ||
      sheetRecord.views.length < 1 ||
      sheetRecord.views.length > 10
    ) {
      return null;
    }
    const id =
      typeof sheetRecord.id === "string" && sheetRecord.id
        ? sheetRecord.id.slice(0, 60)
        : `sheet-${sheets.length + 1}`;
    if (seenSheetIds.has(id)) return null;
    seenSheetIds.add(id);

    const views: DrawingView[] = [];
    const seenIds = new Set<string>();
    const seenProjections = new Set<string>();
    for (const viewEntry of sheetRecord.views) {
      if (!viewEntry || typeof viewEntry !== "object") return null;
      const view = viewEntry as Record<string, unknown>;
      const kind: DrawingViewKind =
        view.kind === "section" || view.kind === "auxiliary" || view.kind === "detail"
          ? view.kind
          : "orthographic";
      const rawProjection =
        typeof view.projection === "string" ? view.projection.trim().slice(0, 60) : "";
      const viewId =
        typeof view.id === "string" && view.id
          ? view.id.slice(0, 60)
          : `${kind}-${views.length + 1}`;
      if (seenIds.has(viewId)) return null;
      seenIds.add(viewId);
      let projection = rawProjection || viewId;
      if (kind === "orthographic") {
        if (projection !== "front" && projection !== "top" && projection !== "right") return null;
      } else if (!projection) {
        projection = viewId;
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
        return Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000 ? parsed : null;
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

      let detailOf: string | undefined;
      let detailCenter: DrawingPoint | undefined;
      let detailRadius: number | undefined;
      let detailZoom: number | undefined;
      if (kind === "detail") {
        detailOf =
          typeof view.detailOf === "string" ? view.detailOf.trim().slice(0, 60) : "";
        if (!detailOf) return null;
        if (!Array.isArray(view.detailCenter) || view.detailCenter.length !== 2) return null;
        const center: DrawingPoint = [Number(view.detailCenter[0]), Number(view.detailCenter[1])];
        if (!center.every(Number.isFinite)) return null;
        detailCenter = center;
        detailRadius = Number(view.detailRadius);
        if (!Number.isFinite(detailRadius) || detailRadius <= 0 || detailRadius > 10_000) return null;
        detailZoom = Number(view.detailZoom ?? 2.5);
        if (!Number.isFinite(detailZoom) || detailZoom < 0.1 || detailZoom > 20) return null;
      }

      const readDriver = (value: unknown): DrawingDimensionDriver | undefined => {
        if (!value || typeof value !== "object") return undefined;
        const driver = value as Record<string, unknown>;
        const featureId = typeof driver.featureId === "string" ? driver.featureId.trim().slice(0, 80) : "";
        const field = typeof driver.field === "string" ? driver.field.trim().slice(0, 80) : "";
        if (!featureId || !field) return undefined;
        return { featureId, field };
      };
      const widthDriver = readDriver(view.widthDriver);
      const heightDriver = readDriver(view.heightDriver);

      views.push({
        id: viewId,
        kind,
        projection,
        label:
          typeof view.label === "string" && view.label.trim()
            ? view.label.trim().slice(0, 24)
            : kind === "section"
              ? "SECTION A-A"
              : kind === "auxiliary"
                ? "AUXILIARY"
                : kind === "detail"
                  ? "DETAIL A"
                  : PROJECTION_LABELS[projection as DrawingProjectionName],
        x,
        y,
        show: view.show !== false,
        hidden: view.hidden === true,
        dimensions: view.dimensions !== false,
        dimensionOffset,
        ...(kind === "section" ? { sectionAxis, sectionOffset, sectionSide } : {}),
        ...(kind === "auxiliary" ? { auxNormal, auxX } : {}),
        ...(kind === "detail" ? { detailOf, detailCenter, detailRadius, detailZoom } : {}),
        ...(widthValue !== undefined ? { widthValue } : {}),
        ...(heightValue !== undefined ? { heightValue } : {}),
        ...(widthDriver ? { widthDriver } : {}),
        ...(heightDriver ? { heightDriver } : {}),
      });
    }

    for (const view of views) {
      if (view.kind !== "detail") continue;
      const source = views.find((entry) => entry.projection === view.detailOf && entry.kind !== "detail");
      if (!source || source.id === view.id) return null;
    }

    const annotations: DrawingAnnotation[] = [];
    if (sheetRecord.annotations !== undefined) {
      if (!Array.isArray(sheetRecord.annotations) || sheetRecord.annotations.length > 24) return null;
      const seenAnnotations = new Set<string>();
      for (const annotationEntry of sheetRecord.annotations) {
        if (!annotationEntry || typeof annotationEntry !== "object") return null;
        const annotation = annotationEntry as Record<string, unknown>;
        const kind =
          annotation.kind === "datum" || annotation.kind === "note" ? annotation.kind : "gdt";
        const annotationId =
          typeof annotation.id === "string" && annotation.id
            ? annotation.id.slice(0, 60)
            : `${kind}-${annotations.length + 1}`;
        if (seenAnnotations.has(annotationId)) return null;
        seenAnnotations.add(annotationId);
        const x = Number(annotation.x);
        const y = Number(annotation.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const readTarget = (): DrawingPoint | undefined => {
          if (!Array.isArray(annotation.target) || annotation.target.length !== 2) return undefined;
          const target: DrawingPoint = [Number(annotation.target[0]), Number(annotation.target[1])];
          return target.every(Number.isFinite) ? target : undefined;
        };
        const target = readTarget();
        const viewId =
          typeof annotation.viewId === "string" && views.some((view) => view.id === annotation.viewId)
            ? annotation.viewId
            : undefined;
        if (kind === "gdt") {
          const symbol = GDT_SYMBOLS.includes(annotation.symbol as DrawingGdtSymbol)
            ? (annotation.symbol as DrawingGdtSymbol)
            : "position";
          const tolerance = Number(annotation.tolerance ?? 0.2);
          if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 100) return null;
          const datums =
            typeof annotation.datums === "string"
              ? annotation.datums.trim().slice(0, 24)
              : "A B C";
          const datumRefs = readDatumRefs(annotation.datumRefs, datums);
          const modifier = MATERIAL_MODIFIERS.includes(annotation.modifier as DrawingMaterialModifier)
            ? (annotation.modifier as DrawingMaterialModifier)
            : "RFS";
          annotations.push({
            id: annotationId,
            kind,
            x,
            y,
            symbol,
            tolerance,
            diameter: annotation.diameter !== false,
            datums: datumRefs.map((ref) => ref.label).join(" "),
            datumRefs,
            modifier,
            ...(target ? { target } : {}),
            ...(viewId ? { viewId } : {}),
          });
        } else if (kind === "datum") {
          const label =
            typeof annotation.label === "string"
              ? annotation.label.trim().slice(0, 2).toUpperCase()
              : "A";
          if (!label || !/^[A-Z]{1,2}$/.test(label)) return null;
          annotations.push({
            id: annotationId,
            kind,
            x,
            y,
            label,
            ...(target ? { target } : {}),
            ...(viewId ? { viewId } : {}),
          });
        } else {
          const text =
            typeof annotation.text === "string" ? annotation.text.trim().slice(0, 120) : "";
          if (!text) return null;
          annotations.push({
            id: annotationId,
            kind,
            x,
            y,
            text,
            ...(target ? { target } : {}),
            ...(viewId ? { viewId } : {}),
          });
        }
      }
    }

    sheets.push({
      id,
      sheet: size,
      title: title || "B-Rep part",
      number: number || `DWG-${String(sheets.length + 1).padStart(3, "0")}`,
      scale,
      views,
      annotations,
    });
  }

  const activeSheetId =
    typeof record.activeSheetId === "string" && sheets.some((sheet) => sheet.id === record.activeSheetId)
      ? record.activeSheetId
      : sheets[0].id;

  return {
    sheets,
    activeSheetId,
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

function formatDimension(value: number): string {
  return Number(value.toFixed(1)).toString();
}

export function formatDrawingScale(scale: number): string {
  if (scale >= 1) return `${Number(scale.toFixed(2))}:1`;
  return `1:${Number((1 / scale).toFixed(2))}`;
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
  if (symbol === "circularity" || symbol === "cylindricity") {
    const radius = 2.3;
    for (let index = 0; index < 8; index += 1) {
      const a = (index / 8) * Math.PI * 2;
      const b = ((index + 1) / 8) * Math.PI * 2;
      segment(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, cx + Math.cos(b) * radius, cy + Math.sin(b) * radius);
    }
    if (symbol === "cylindricity") {
      segment(cx - 2.8, cy + 2.8, cx + 2.8, cy + 2.8);
      segment(cx - 2.8, cy - 2.8, cx + 2.8, cy - 2.8);
    }
    return;
  }
  if (symbol === "straightness") {
    segment(cx - 3, cy, cx + 3, cy);
    return;
  }
  if (symbol === "angularity") {
    segment(cx - 2.6, cy - 2.4, cx + 2.6, cy - 2.4);
    segment(cx - 2.6, cy - 2.4, cx + 1.8, cy + 2.4);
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

function annotationLeader(
  lines: DrawingLine[],
  from: DrawingPoint,
  to: DrawingPoint,
): void {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const length = 2.2;
  lines.push({ x1: from[0], y1: from[1], x2: to[0], y2: to[1], kind: "gdt" });
  lines.push({
    x1: to[0],
    y1: to[1],
    x2: to[0] - Math.cos(angle - 0.42) * length,
    y2: to[1] - Math.sin(angle - 0.42) * length,
    kind: "gdt",
  });
  lines.push({
    x1: to[0],
    y1: to[1],
    x2: to[0] - Math.cos(angle + 0.42) * length,
    y2: to[1] - Math.sin(angle + 0.42) * length,
    kind: "gdt",
  });
}

function addAnnotation(
  annotation: DrawingAnnotation,
  layoutViews: DrawingLayoutView[],
  lines: DrawingLine[],
  texts: DrawingText[],
): void {
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    lines.push({ x1, y1, x2, y2, kind: "gdt" });
  let target = annotation.target;
  if (!target && annotation.viewId) {
    const view = layoutViews.find((entry) => entry.id === annotation.viewId);
    if (view) target = [view.x, view.y];
  }
  if (annotation.kind === "gdt") {
    const x = annotation.x;
    const y = annotation.y;
    const height = 6.5;
    const symbolWidth = 8;
    const toleranceWidth = 18;
    const refs = annotation.datumRefs ?? [];
    const datumWidth = 9;
    const width = symbolWidth + toleranceWidth + (refs.length ? refs.length * datumWidth : 14);
    line(x, y, x + width, y);
    line(x + width, y, x + width, y + height);
    line(x + width, y + height, x, y + height);
    line(x, y + height, x, y);
    line(x + symbolWidth, y, x + symbolWidth, y + height);
    line(x + symbolWidth + toleranceWidth, y, x + symbolWidth + toleranceWidth, y + height);
    gdtSymbolLines(annotation.symbol ?? "position", x + symbolWidth / 2, y + height / 2, lines);
    const modifier = annotation.modifier && annotation.modifier !== "RFS" ? ` (${annotation.modifier[0]})` : "";
    const tolerance = `${annotation.diameter === false ? "" : "Ø"}${Number((annotation.tolerance ?? 0.2).toFixed(3))}${modifier}`;
    texts.push({ x: x + symbolWidth + 1.5, y: y + 4.4, text: tolerance, size: 2.8 });
    if (refs.length) {
      refs.forEach((ref, index) => {
        const cellX = x + symbolWidth + toleranceWidth + index * datumWidth;
        if (index > 0) line(cellX, y, cellX, y + height);
        const suffix = ref.modifier ? `(${ref.modifier[0]})` : "";
        texts.push({ x: cellX + 1.5, y: y + 4.4, text: `${ref.label}${suffix}`, size: 2.8 });
      });
    } else if (annotation.datums) {
      texts.push({
        x: x + symbolWidth + toleranceWidth + 1.5,
        y: y + 4.4,
        text: annotation.datums,
        size: 2.8,
      });
    }
    if (target) annotationLeader(lines, [x + width / 2, y], target);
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
    if (target) annotationLeader(lines, [x + size / 2, y], target);
    return;
  }
  texts.push({ x: annotation.x, y: annotation.y + 3, text: annotation.text ?? "", size: 3.2 });
  if (target) annotationLeader(lines, [annotation.x, annotation.y], target);
}

function circleSegments(
  cx: number,
  cy: number,
  radius: number,
  count = 64,
): DrawingPolyline {
  const points: DrawingPoint[] = [];
  for (let index = 0; index <= count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  return points;
}

function clipPolylineToCircle(
  points: DrawingPolyline,
  center: DrawingPoint,
  radius: number,
): DrawingPolyline[] {
  const output: DrawingPolyline[] = [];
  if (points.length < 2) return output;
  const radiusSquared = radius * radius;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const fx = a[0] - center[0];
    const fy = a[1] - center[1];
    const qa = dx * dx + dy * dy;
    if (qa < 1e-12) {
      if (fx * fx + fy * fy <= radiusSquared) output.push([a, b]);
      continue;
    }
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - radiusSquared;
    const discriminant = qb * qb - 4 * qa * qc;
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant);
    let t0 = (-qb - root) / (2 * qa);
    let t1 = (-qb + root) / (2 * qa);
    if (t0 > t1) [t0, t1] = [t1, t0];
    t0 = Math.max(0, t0);
    t1 = Math.min(1, t1);
    if (t1 - t0 < 1e-9) continue;
    const pointAt = (t: number): DrawingPoint => [a[0] + dx * t, a[1] + dy * t];
    output.push([pointAt(t0), pointAt(t1)]);
  }
  return output;
}

function detailLetter(label: string): string {
  const match = /([A-Z])\s*$/.exec(label.trim().toUpperCase());
  return match?.[1] ?? "A";
}

export function drawingDimensionKey(sheetId: string, viewId: string, axis: "width" | "height"): string {
  return `${sheetId}:${viewId}:${axis}`;
}

export function drawingDriverValues(
  drawing: BrepDrawing,
  features: DrawingFeatureLike[] | undefined,
): Record<string, number> {
  const byId = new Map((features ?? []).map((feature) => [feature.id, feature]));
  const values: Record<string, number> = {};
  for (const sheet of drawing.sheets) {
    for (const view of sheet.views) {
      for (const axis of ["width", "height"] as const) {
        const driver = axis === "width" ? view.widthDriver : view.heightDriver;
        if (!driver) continue;
        const feature = byId.get(driver.featureId);
        const value = Number(feature?.values[driver.field]);
        if (Number.isFinite(value)) {
          values[drawingDimensionKey(sheet.id, view.id, axis)] = value;
        }
      }
    }
  }
  return values;
}

export function drawingValidation(drawing: BrepDrawing): DrawingIssue[] {
  const issues: DrawingIssue[] = [];
  const numbers = new Map<string, string>();
  for (const sheet of drawing.sheets) {
    const viewIds = new Set(sheet.views.map((view) => view.id));
    const projections = new Set(
      sheet.views.filter((view) => view.kind !== "detail").map((view) => view.projection),
    );
    const datumLabels = new Set(
      sheet.annotations.filter((annotation) => annotation.kind === "datum").map((annotation) => annotation.label ?? "A"),
    );
    const seenDatums = new Set<string>();
    for (const annotation of sheet.annotations) {
      if (annotation.kind === "datum") {
        const label = annotation.label ?? "A";
        if (seenDatums.has(label)) {
          issues.push({
            sheetId: sheet.id,
            level: "error",
            message: `Datum ${label} is defined more than once.`,
            annotationId: annotation.id,
          });
        }
        seenDatums.add(label);
      }
      if (annotation.viewId && !viewIds.has(annotation.viewId)) {
        issues.push({
          sheetId: sheet.id,
          level: "warning",
          message: "Annotation is linked to a view that no longer exists.",
          annotationId: annotation.id,
        });
      }
      if (annotation.kind === "gdt") {
        const refs = annotation.datumRefs ?? [];
        for (const ref of refs) {
          if (!datumLabels.has(ref.label)) {
            issues.push({
              sheetId: sheet.id,
              level: "warning",
              message: `Datum reference ${ref.label} has no datum feature on this sheet.`,
              annotationId: annotation.id,
            });
          }
        }
      }
    }
    for (const view of sheet.views) {
      if (view.kind === "detail") {
        if (!view.detailOf || !projections.has(view.detailOf)) {
          issues.push({
            sheetId: sheet.id,
            level: "error",
            message: "Detail view does not reference a visible parent view.",
            viewId: view.id,
          });
        }
        if (!view.detailCenter || !view.detailRadius || !view.detailZoom) {
          issues.push({
            sheetId: sheet.id,
            level: "error",
            message: "Detail view is missing its centre, radius or zoom.",
            viewId: view.id,
          });
        }
      }
      if (view.widthDriver && view.widthValue === undefined) {
        issues.push({
          sheetId: sheet.id,
          level: "warning",
          message: "Width driver has no target value.",
          viewId: view.id,
        });
      }
      if (view.heightDriver && view.heightValue === undefined) {
        issues.push({
          sheetId: sheet.id,
          level: "warning",
          message: "Height driver has no target value.",
          viewId: view.id,
        });
      }
    }
    const previous = numbers.get(sheet.number);
    if (previous) {
      issues.push({
        sheetId: sheet.id,
        level: "warning",
        message: `Sheet number ${sheet.number} is also used by ${previous}.`,
      });
    } else {
      numbers.set(sheet.number, sheet.id);
    }
  }
  return issues;
}

export function drawingModelIssues(
  drawing: BrepDrawing,
  features: DrawingFeatureLike[] | undefined,
): DrawingIssue[] {
  const byId = new Map((features ?? []).map((feature) => [feature.id, feature]));
  const issues: DrawingIssue[] = [];
  for (const sheet of drawing.sheets) {
    for (const view of sheet.views) {
      for (const axis of ["width", "height"] as const) {
        const driver = axis === "width" ? view.widthDriver : view.heightDriver;
        if (!driver) continue;
        const feature = byId.get(driver.featureId);
        if (!feature) {
          issues.push({
            sheetId: sheet.id,
            level: "warning",
            message: `Dimension driver references a feature that is not in the model.`,
            viewId: view.id,
          });
          continue;
        }
        const value = Number(feature.values[driver.field]);
        if (!Number.isFinite(value)) {
          issues.push({
            sheetId: sheet.id,
            level: "warning",
            message: `Dimension driver field ${driver.field} is not numeric.`,
            viewId: view.id,
          });
        }
      }
    }
  }
  return issues;
}

function layoutDrawingSheet(
  drawing: BrepDrawing,
  sheetDocument: DrawingSheet,
  projections: DrawingProjections,
  driverValues: Record<string, number>,
): DrawingLayout {
  const sheet = DRAWING_SHEETS[sheetDocument.sheet] ?? DRAWING_SHEETS["A4-landscape"];
  const scale = sheetDocument.scale;
  const frame: DrawingLine[] = [
    { x1: 8, y1: 8, x2: sheet.width - 8, y2: 8, kind: "frame" },
    { x1: sheet.width - 8, y1: 8, x2: sheet.width - 8, y2: sheet.height - 8, kind: "frame" },
    { x1: sheet.width - 8, y1: sheet.height - 8, x2: 8, y2: sheet.height - 8, kind: "frame" },
    { x1: 8, y1: sheet.height - 8, x2: 8, y2: 8, kind: "frame" },
  ];
  const titleBlock = { x: sheet.width - 105, y: sheet.height - 38, width: 95, height: 28 };
  const displayTitle = sheetDocument.title.length > 52 ? `${sheetDocument.title.slice(0, 49)}…` : sheetDocument.title;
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
      text: `${sheetDocument.number.slice(0, 28)} · ${sheet.label.toUpperCase()} · SCALE ${formatDrawingScale(scale)}`,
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
  for (const view of sheetDocument.views) {
    if (!view.show) continue;
    if (view.kind === "detail") {
      const source = projections.views[view.detailOf ?? ""];
      if (!source || !view.detailCenter || !view.detailRadius || !view.detailZoom) continue;
      const effectiveScale = scale * view.detailZoom;
      const center = view.detailCenter;
      const radius = view.detailRadius;
      const map = (point: DrawingPoint): DrawingPoint => [
        view.x + (point[0] - center[0]) * effectiveScale,
        view.y - (point[1] - center[1]) * effectiveScale,
      ];
      const clip = (paths: DrawingPolyline[]): DrawingPolyline[] =>
        paths.flatMap((path) => clipPolylineToCircle(path, center, radius)).map((path) => path.map(map));
      const visible = clip(source.visible);
      const hidden = view.hidden ? clip(source.hidden) : [];
      const hatch = clip(source.hatch ?? []);
      const half = radius * effectiveScale;
      const bounds = {
        minX: view.x - half,
        maxX: view.x + half,
        minY: view.y - half,
        maxY: view.y + half,
        width: half * 2,
        height: half * 2,
      };
      const layoutView: DrawingLayoutView = {
        id: view.id,
        kind: view.kind,
        projection: view.projection,
        label: view.label,
        x: view.x,
        y: view.y,
        scale: effectiveScale,
        showHidden: view.hidden,
        bounds,
        visible,
        hidden,
        hatch,
        dimensionSize: { width: radius * 2, height: radius * 2 },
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
          {
            x: view.x,
            y: bounds.minY - 8,
            text: `SCALE ${formatDrawingScale(effectiveScale)}`,
            size: 2.6,
            anchor: "middle",
            faint: true,
          },
        ],
      };
      const border = circleSegments(view.x, view.y, half);
      for (let index = 1; index < border.length; index += 1) {
        layoutView.lines.push({
          x1: border[index - 1][0],
          y1: border[index - 1][1],
          x2: border[index][0],
          y2: border[index][1],
          kind: "detail",
        });
      }
      views.push(layoutView);
      continue;
    }

    const projection = projections.views[view.projection];
    if (!projection) continue;
    const centerX = (projection.bounds.minX + projection.bounds.maxX) / 2;
    const centerY = (projection.bounds.minY + projection.bounds.maxY) / 2;
    const map = (point: DrawingPoint): DrawingPoint => [
      view.x + (point[0] - centerX) * scale,
      view.y - (point[1] - centerY) * scale,
    ];
    const visible = projection.visible.map((path) => path.map(map));
    const hidden = view.hidden ? projection.hidden.map((path) => path.map(map)) : [];
    const hatch = (projection.hatch ?? []).map((path) => path.map(map));
    const width = projection.bounds.width * scale;
    const height = projection.bounds.height * scale;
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
      scale,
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
      const drivenWidth = view.widthDriver
        ? driverValues[drawingDimensionKey(sheetDocument.id, view.id, "width")]
        : undefined;
      const drivenHeight = view.heightDriver
        ? driverValues[drawingDimensionKey(sheetDocument.id, view.id, "height")]
        : undefined;
      addDimensions(
        layoutView,
        projection.bounds.width,
        projection.bounds.height,
        view.dimensionOffset,
        drivenWidth ?? view.widthValue,
        drivenHeight ?? view.heightValue,
      );
    }
    views.push(layoutView);
  }

  for (const view of sheetDocument.views) {
    if (view.kind !== "detail" || !view.show) continue;
    const parent = views.find((entry) => entry.projection === view.detailOf);
    if (!parent || !view.detailCenter || !view.detailRadius) continue;
    // Map the model-space detail centre through the parent view.
    const source = projections.views[view.detailOf ?? ""];
    if (!source) continue;
    const centerX = (source.bounds.minX + source.bounds.maxX) / 2;
    const centerY = (source.bounds.minY + source.bounds.maxY) / 2;
    const center: DrawingPoint = [
      parent.x + (view.detailCenter[0] - centerX) * scale,
      parent.y - (view.detailCenter[1] - centerY) * scale,
    ];
    const marker = circleSegments(center[0], center[1], view.detailRadius * scale, 48);
    for (let index = 1; index < marker.length; index += 1) {
      parent.lines.push({
        x1: marker[index - 1][0],
        y1: marker[index - 1][1],
        x2: marker[index][0],
        y2: marker[index][1],
        kind: "detail",
      });
    }
    parent.texts.push({
      x: center[0] + view.detailRadius * scale + 2,
      y: center[1] + 1,
      text: detailLetter(view.label),
      size: 3.4,
      bold: true,
    });
  }

  for (const annotation of sheetDocument.annotations) {
    addAnnotation(annotation, views, annotationLines, texts);
  }

  return {
    sheet,
    drawing,
    sheetDocument,
    frame,
    annotationLines,
    texts: [...texts, ...views.flatMap((view) => view.texts)],
    views,
    titleBlock,
  };
}

export function layoutDrawing(
  drawing: BrepDrawing,
  projections: DrawingProjections,
  options: DrawingLayoutOptions = {},
): DrawingLayout {
  const sheetDocument =
    (options.sheetId ? drawing.sheets.find((sheet) => sheet.id === options.sheetId) : undefined) ??
    activeDrawingSheet(drawing);
  return layoutDrawingSheet(drawing, sheetDocument, projections, options.driverValues ?? {});
}

export function layoutDrawingSheets(
  drawing: BrepDrawing,
  projections: DrawingProjections,
  driverValues: Record<string, number> = {},
): DrawingLayout[] {
  return drawing.sheets.map((sheet) => layoutDrawingSheet(drawing, sheet, projections, driverValues));
}

export function drawingSvg(layout: DrawingLayout): string {
  const esc = (value: string) =>
    value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const line = (item: DrawingLine) => {
    const stroke =
      item.kind === "hidden"
        ? "#777"
        : item.kind === "dimension" || item.kind === "tick"
          ? "#333"
          : item.kind === "detail"
            ? "#555"
            : "#111";
    const width = item.kind === "frame" ? 0.35 : item.kind === "hidden" ? 0.22 : 0.22;
    const dash = item.kind === "detail" ? ' stroke-dasharray="2.4 1.4"' : "";
    return `<line x1="${item.x1}" y1="${item.y1}" x2="${item.x2}" y2="${item.y2}" fill="none" stroke="${stroke}" stroke-width="${width}"${dash} />`;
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
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.sheet.width}mm" height="${layout.sheet.height}mm" viewBox="0 0 ${layout.sheet.width} ${layout.sheet.height}" data-sheet="${esc(layout.sheetDocument.number)}" data-sheet-id="${esc(layout.sheetDocument.id)}" data-sheet-count="${layout.drawing.sheets.length}">
<title>${esc(layout.sheetDocument.title)} — ${esc(layout.sheetDocument.number)}</title>
<rect x="0" y="0" width="${layout.sheet.width}" height="${layout.sheet.height}" fill="#fff" />
${layout.frame.map(line).join("\n")}
${paths.join("\n")}
${layout.texts.map(text).join("\n")}
</svg>`;
}
