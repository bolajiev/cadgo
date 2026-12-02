"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import {
  DRAWING_SHEETS,
  activeDrawingSheet,
  defaultAuxiliaryView,
  defaultDetailView,
  defaultDrawing,
  defaultGdtAnnotation,
  defaultSectionView,
  drawingDimensionKey,
  drawingDriverValues,
  drawingModelIssues,
  drawingValidation,
  formatDatumReferences,
  formatDrawingScale,
  layoutDrawing,
  parseDatumReferences,
  type BrepDrawing,
  type DrawingAnnotation,
  type DrawingGdtSymbol,
  type DrawingMaterialModifier,
  type DrawingProjections,
  type DrawingSheet,
  type DrawingSheetId,
  type DrawingVector3,
  type DrawingView,
} from "@/lib/brep/drawing";
import {
  brepDrawingExportUrl,
  compileBrepProject,
  fetchBrepDrawing,
  saveBrepDrawing,
} from "@/lib/brep/client";
import type { BrepFeature } from "@/lib/brep/features";
import type { BrepProject } from "@/lib/brep/types";

type DragState = {
  id: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
};

type FeatureOption = {
  key: string;
  label: string;
  featureId: string;
  field: string;
  value: number;
};

function projectionLabel(projection: string): string {
  return projection === "front"
    ? "Front"
    : projection === "top"
      ? "Top"
      : projection === "right"
        ? "Right"
        : "View";
}

function viewKindLabel(view: DrawingView): string {
  if (view.kind === "section") return "Section";
  if (view.kind === "auxiliary") return "Auxiliary";
  if (view.kind === "detail") return "Detail";
  return projectionLabel(view.projection);
}

function uniqueId(prefix: string, index: number): string {
  return `${prefix}-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function featureOptions(features: BrepFeature[] | undefined): FeatureOption[] {
  const options: FeatureOption[] = [];
  for (const feature of features ?? []) {
    for (const [field, raw] of Object.entries(feature.values)) {
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      options.push({
        key: `${feature.id}\u0000${field}`,
        label: `${feature.name} · ${field}`,
        featureId: feature.id,
        field,
        value,
      });
    }
  }
  return options;
}

function optionKey(featureId: string | undefined, field: string | undefined): string {
  return featureId && field ? `${featureId}\u0000${field}` : "";
}

export function DrawingStudio({ id }: { id: string }) {
  const [project, setProject] = useState<BrepProject | null>(null);
  const [drawing, setDrawing] = useState<BrepDrawing | null>(null);
  const [projections, setProjections] = useState<DrawingProjections | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragState | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchBrepDrawing(id)
      .then((data) => {
        if (cancelled) return;
        setProject(data.project);
        setDrawing(data.drawing);
        setProjections(data.projections);
      })
      .catch((loadError) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load the drawing sheet.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const sheet = drawing ? activeDrawingSheet(drawing) : null;
  const driverValues = useMemo(
    () => (drawing ? drawingDriverValues(drawing, project?.features) : {}),
    [drawing, project?.features],
  );
  const layout = useMemo(
    () =>
      drawing && projections
        ? layoutDrawing(drawing, projections, { sheetId: sheet?.id, driverValues })
        : null,
    [drawing, projections, sheet?.id, driverValues],
  );
  const features = useMemo(() => featureOptions(project?.features), [project?.features]);
  const issues = useMemo(
    () => (drawing ? [...drawingValidation(drawing), ...drawingModelIssues(drawing, project?.features)] : []),
    [drawing, project?.features],
  );
  const activeIssues = useMemo(
    () => issues.filter((issue) => issue.sheetId === sheet?.id),
    [issues, sheet?.id],
  );
  const driverCount = useMemo(
    () =>
      drawing
        ? drawing.sheets.reduce(
            (total, entry) =>
              total +
              entry.views.reduce(
                (count, view) => count + (view.widthDriver ? 1 : 0) + (view.heightDriver ? 1 : 0),
                0,
              ),
            0,
          )
        : 0,
    [drawing],
  );

  function updateDrawing(patch: Partial<BrepDrawing>) {
    setDrawing((current) => (current ? { ...current, ...patch } : current));
  }

  function patchSheet(sheetId: string, patch: Partial<DrawingSheet>) {
    setDrawing((current) =>
      current
        ? {
            ...current,
            sheets: current.sheets.map((entry) => (entry.id === sheetId ? { ...entry, ...patch } : entry)),
          }
        : current,
    );
  }

  function updateSheet(patch: Partial<DrawingSheet>) {
    if (sheet) patchSheet(sheet.id, patch);
  }

  function updateView(viewId: string, patch: Partial<DrawingView>) {
    if (!sheet) return;
    patchSheet(sheet.id, {
      views: sheet.views.map((view) => (view.id === viewId ? { ...view, ...patch } : view)),
    });
  }

  function updateAnnotation(annotationId: string, patch: Partial<DrawingAnnotation>) {
    if (!sheet) return;
    patchSheet(sheet.id, {
      annotations: sheet.annotations.map((entry) =>
        entry.id === annotationId ? { ...entry, ...patch } : entry,
      ),
    });
  }

  async function persistAndRefresh(next: BrepDrawing, message: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveBrepDrawing(id, next);
      const data = await fetchBrepDrawing(id);
      setProject(data.project);
      setDrawing(data.drawing);
      setProjections(data.projections);
      setNotice(message);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : "Could not reproject the drawing views.");
    } finally {
      setBusy(false);
    }
  }

  async function addView(kind: "section" | "auxiliary") {
    if (!drawing || !sheet || busy || sheet.views.length >= 10) return;
    const index = sheet.views.filter((view) => view.kind === kind).length;
    const view = kind === "section" ? defaultSectionView(index, sheet.sheet) : defaultAuxiliaryView(index, sheet.sheet);
    await persistAndRefresh(
      { ...drawing, sheets: drawing.sheets.map((entry) => (entry.id === sheet.id ? { ...entry, views: [...entry.views, view] } : entry)) },
      `${kind === "section" ? "Section" : "Auxiliary"} view added.`,
    );
  }

  async function addDetailView() {
    if (!drawing || !sheet || busy || !projections || sheet.views.length >= 10) return;
    const source =
      sheet.views.find((view) => view.show && view.kind === "orthographic") ??
      sheet.views.find((view) => view.show && view.kind !== "detail");
    if (!source) {
      setError("Add a visible parent view before creating a detail view.");
      return;
    }
    const projection = projections.views[source.projection];
    if (!projection) {
      setError("The parent view has not been projected yet. Refresh the drawing first.");
      return;
    }
    const center: [number, number] = [
      (projection.bounds.minX + projection.bounds.maxX) / 2,
      (projection.bounds.minY + projection.bounds.maxY) / 2,
    ];
    const radius = Math.max(0.2, Math.min(projection.bounds.width, projection.bounds.height) * 0.32);
    const index = sheet.views.filter((view) => view.kind === "detail").length;
    const view = defaultDetailView(index, sheet.sheet, source.projection, center, radius);
    await persistAndRefresh(
      { ...drawing, sheets: drawing.sheets.map((entry) => (entry.id === sheet.id ? { ...entry, views: [...entry.views, view] } : entry)) },
      "Detail view added. Drag it and edit its crop in the view card.",
    );
  }

  function removeView(viewId: string) {
    if (!sheet) return;
    const target = sheet.views.find((view) => view.id === viewId);
    if (!target || target.kind === "orthographic") return;
    const removed = new Set([
      viewId,
      ...sheet.views
        .filter((view) => view.kind === "detail" && view.detailOf === target.projection)
        .map((view) => view.id),
    ]);
    patchSheet(sheet.id, {
      views: sheet.views.filter((view) => !removed.has(view.id)),
      annotations: sheet.annotations.map((annotation) =>
        annotation.viewId && removed.has(annotation.viewId)
          ? { ...annotation, viewId: undefined, target: undefined }
          : annotation,
      ),
    });
  }

  function addAnnotation(kind: "gdt" | "datum" | "note") {
    if (!sheet) return;
    const index = sheet.annotations.length;
    const annotation: DrawingAnnotation =
      kind === "gdt"
        ? defaultGdtAnnotation(index)
        : kind === "datum"
          ? { id: uniqueId("datum", index), kind, x: 18, y: 26 + (index % 6) * 9, label: "A" }
          : { id: uniqueId("note", index), kind, x: 18, y: 26 + (index % 6) * 9, text: "NOTE" };
    patchSheet(sheet.id, { annotations: [...sheet.annotations, annotation] });
  }

  function removeAnnotation(annotationId: string) {
    if (!sheet) return;
    patchSheet(sheet.id, { annotations: sheet.annotations.filter((entry) => entry.id !== annotationId) });
  }

  function setActiveSheet(sheetId: string) {
    updateDrawing({ activeSheetId: sheetId });
  }

  async function addSheet() {
    if (!drawing || !sheet || busy || drawing.sheets.length >= 8) return;
    const template = defaultDrawing(sheet.title, sheet.sheet).sheets[0];
    const next: DrawingSheet = {
      ...template,
      id: uniqueId("sheet", drawing.sheets.length),
      title: `${sheet.title} · sheet ${drawing.sheets.length + 1}`.slice(0, 120),
      number: `DWG-${String(drawing.sheets.length + 1).padStart(3, "0")}`,
    };
    const nextDrawing: BrepDrawing = {
      ...drawing,
      sheets: [...drawing.sheets, next],
      activeSheetId: next.id,
    };
    await persistAndRefresh(nextDrawing, `Sheet ${next.number} added.`);
  }

  async function duplicateSheet() {
    if (!drawing || !sheet || busy || drawing.sheets.length >= 8) return;
    const idMap = new Map<string, string>();
    const views = sheet.views.map((view, index) => {
      const viewId = uniqueId(view.kind, index);
      idMap.set(view.id, viewId);
      return { ...view, id: viewId };
    });
    const annotations = sheet.annotations.map((annotation, index) => ({
      ...annotation,
      id: uniqueId(annotation.kind, index),
      ...(annotation.viewId && idMap.has(annotation.viewId) ? { viewId: idMap.get(annotation.viewId) } : {}),
    }));
    const copy: DrawingSheet = {
      ...sheet,
      id: uniqueId("sheet", drawing.sheets.length),
      title: `${sheet.title} copy`.slice(0, 120),
      number: `${sheet.number}-COPY`.slice(0, 40),
      views,
      annotations,
    };
    await persistAndRefresh(
      { ...drawing, sheets: [...drawing.sheets, copy], activeSheetId: copy.id },
      "Sheet duplicated.",
    );
  }

  async function removeSheet() {
    if (!drawing || !sheet || busy || drawing.sheets.length <= 1) return;
    const remaining = drawing.sheets.filter((entry) => entry.id !== sheet.id);
    const next: BrepDrawing = {
      ...drawing,
      sheets: remaining,
      activeSheetId: remaining[0].id,
    };
    await persistAndRefresh(next, "Sheet removed.");
  }

  function changeSheetSize(nextSheetId: DrawingSheetId) {
    if (!sheet) return;
    const template = defaultDrawing(sheet.title, nextSheetId).sheets[0];
    const size = DRAWING_SHEETS[nextSheetId];
    patchSheet(sheet.id, {
      sheet: nextSheetId,
      views: sheet.views.map((view) => {
        const standard = template.views.find((entry) => entry.projection === view.projection);
        return {
          ...view,
          x: standard ? standard.x : clamp(view.x, 10, size.width - 10),
          y: standard ? standard.y : clamp(view.y, 10, size.height - 10),
        };
      }),
      annotations: sheet.annotations.map((annotation) => ({
        ...annotation,
        x: clamp(annotation.x, 4, size.width - 4),
        y: clamp(annotation.y, 4, size.height - 4),
      })),
    });
  }

  function sheetPoint(event: ReactPointerEvent<SVGRectElement>): [number, number] {
    const svg = svgRef.current;
    if (!svg || !sheet) return [0, 0];
    const rect = svg.getBoundingClientRect();
    const size = DRAWING_SHEETS[sheet.sheet];
    return [
      ((event.clientX - rect.left) / Math.max(1, rect.width)) * size.width,
      ((event.clientY - rect.top) / Math.max(1, rect.height)) * size.height,
    ];
  }

  function startDrag(event: ReactPointerEvent<SVGRectElement>, viewId: string, x: number, y: number) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const [sheetX, sheetY] = sheetPoint(event);
    dragRef.current = { id: viewId, startX: sheetX, startY: sheetY, originX: x, originY: y };
  }

  function moveDrag(event: ReactPointerEvent<SVGRectElement>) {
    const drag = dragRef.current;
    if (!drag || !sheet) return;
    const [sheetX, sheetY] = sheetPoint(event);
    const size = DRAWING_SHEETS[sheet.sheet];
    patchSheet(sheet.id, {
      views: sheet.views.map((view) =>
        view.id === drag.id
          ? {
              ...view,
              x: clamp(drag.originX + sheetX - drag.startX, 8, size.width - 8),
              y: clamp(drag.originY + sheetY - drag.startY, 8, size.height - 8),
            }
          : view,
      ),
    });
  }

  function endDrag(event: ReactPointerEvent<SVGRectElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  function setDriver(view: DrawingView, axis: "width" | "height", key: string) {
    const option = features.find((entry) => entry.key === key);
    if (axis === "width") {
      updateView(view.id, {
        widthDriver: option ? { featureId: option.featureId, field: option.field } : undefined,
        ...(option && view.widthValue === undefined ? { widthValue: option.value } : {}),
      });
    } else {
      updateView(view.id, {
        heightDriver: option ? { featureId: option.featureId, field: option.field } : undefined,
        ...(option && view.heightValue === undefined ? { heightValue: option.value } : {}),
      });
    }
  }

  async function applyDrivers() {
    if (!drawing || !project?.features?.length || busy) return;
    const nextFeatures = project.features.map((feature) => ({
      ...feature,
      values: { ...feature.values },
    }));
    const byId = new Map(nextFeatures.map((feature) => [feature.id, feature]));
    let applied = 0;
    for (const entry of drawing.sheets) {
      for (const view of entry.views) {
        for (const axis of ["width", "height"] as const) {
          const driver = axis === "width" ? view.widthDriver : view.heightDriver;
          if (!driver) continue;
          const value = axis === "width" ? view.widthValue : view.heightValue;
          if (!Number.isFinite(value)) continue;
          const feature = byId.get(driver.featureId);
          if (!feature) continue;
          feature.values[driver.field] = value as number;
          applied += 1;
        }
      }
    }
    if (!applied) {
      setNotice("No driving dimensions have a value to apply.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveBrepDrawing(id, drawing);
      const updated = await compileBrepProject(id, { features: nextFeatures });
      setProject(updated);
      const data = await fetchBrepDrawing(id);
      setProject(data.project);
      setDrawing(data.drawing);
      setProjections(data.projections);
      setNotice(`${applied} driving dimension${applied === 1 ? "" : "s"} applied and the B-Rep rebuilt.`);
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "Could not apply the driving dimensions.");
    } finally {
      setBusy(false);
    }
  }

  async function save(): Promise<BrepDrawing | null> {
    if (!drawing || busy) return null;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveBrepDrawing(id, drawing);
      setDrawing(saved);
      setNotice("Drawing sheet set saved.");
      return saved;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the drawing sheet set.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function download(format: "svg" | "pdf") {
    const saved = await save();
    if (!saved || !sheet) return;
    const anchor = document.createElement("a");
    anchor.href = brepDrawingExportUrl(id, format, format === "svg" ? sheet.id : undefined);
    anchor.download = "";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setNotice(
      format === "pdf"
        ? `Preparing PDF with ${saved.sheets.length} sheet${saved.sheets.length === 1 ? "" : "s"}.`
        : `Preparing SVG for ${sheet.number}.`,
    );
  }

  if (loading) {
    return (
      <div className="drawing-shell">
        <div className="drawing-loading mono">Projecting OpenCascade edges…</div>
      </div>
    );
  }

  if (!drawing || !layout || !project || !sheet) {
    return (
      <div className="drawing-shell">
        <header className="drawing-top">
          <Link className="btn" href={`/brep/${id}`}>
            <Icon name="arrow" size={12} /> Back to model
          </Link>
        </header>
        <div className="drawing-error">
          <Icon name="warning" size={16} />
          <span>{error ?? "The drawing sheet could not load. Build the B-Rep first."}</span>
        </div>
      </div>
    );
  }

  const size = DRAWING_SHEETS[sheet.sheet];
  return (
    <div className="drawing-shell">
      <header className="drawing-top">
        <Link className="drawing-brand" href={`/brep/${id}`}>
          <span className="brand-word">cad<span>go</span></span>
          <span className="brep-badge mono">Drawing</span>
        </Link>
        <div className="drawing-title">
          <strong>{project.name}</strong>
          <span className="mono">
            v{project.latest?.version} · {drawing.sheets.length} sheet{drawing.sheets.length === 1 ? "" : "s"} ·{" "}
            {size.label}
          </span>
        </div>
        <div className="drawing-actions">
          <Link className="btn" href={`/brep/${id}`}>
            <Icon name="arrow" size={12} /> Back
          </Link>
          <button className="btn" onClick={() => void save()} disabled={busy}>
            <Icon name="check" size={12} /> {busy ? "Working…" : "Save"}
          </button>
          <button className="btn" onClick={() => void download("svg")} disabled={busy}>
            <Icon name="download" size={12} /> SVG
          </button>
          <button className="btn btn-primary" onClick={() => void download("pdf")} disabled={busy}>
            <Icon name="download" size={12} /> PDF
          </button>
        </div>
      </header>

      {error ? (
        <div className="drawing-banner is-error">
          <Icon name="warning" size={12} /> {error}
          <button onClick={() => setError(null)}>Dismiss</button>
        </div>
      ) : null}
      {notice ? (
        <button className="drawing-banner" onClick={() => setNotice(null)}>
          <Icon name="check" size={12} /> {notice}
        </button>
      ) : null}

      <main className="drawing-main">
        <aside className="drawing-side">
          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Sheet set</span>
              <span className="mono">{drawing.sheets.length}/8</span>
            </div>
            <div className="drawing-view-add">
              <button className="btn v2-small" onClick={() => void addSheet()} disabled={busy || drawing.sheets.length >= 8}>
                <Icon name="plus" size={9} /> Sheet
              </button>
              <button className="btn v2-small" onClick={() => void duplicateSheet()} disabled={busy || drawing.sheets.length >= 8}>
                <Icon name="copy" size={9} /> Duplicate
              </button>
              <button
                className="btn v2-small"
                onClick={() => void removeSheet()}
                disabled={busy || drawing.sheets.length <= 1}
              >
                <Icon name="close" size={9} /> Delete
              </button>
            </div>
            <p className="drawing-note">
              Each sheet keeps its own size, scale, views, GD&amp;T and driving dimensions. PDF exports every sheet.
            </p>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Sheet</span>
              <span className="mono">mm</span>
            </div>
            <label className="drawing-field">
              <span>Size</span>
              <select value={sheet.sheet} onChange={(event) => changeSheetSize(event.target.value as DrawingSheetId)}>
                {Object.values(DRAWING_SHEETS).map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
            <label className="drawing-field">
              <span>Title</span>
              <input value={sheet.title} maxLength={120} onChange={(event) => updateSheet({ title: event.target.value })} />
            </label>
            <label className="drawing-field">
              <span>Number</span>
              <input value={sheet.number} maxLength={40} onChange={(event) => updateSheet({ number: event.target.value })} />
            </label>
            <label className="drawing-field">
              <span>Scale</span>
              <input
                type="number"
                min={0.05}
                max={20}
                step={0.05}
                value={sheet.scale}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  updateSheet({ scale: Number.isFinite(value) ? clamp(value, 0.05, 20) : 1 });
                }}
              />
            </label>
            <p className="drawing-note">
              {formatDrawingScale(sheet.scale)} · drag a view to move it. Dimensions stay at true model size.
            </p>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Views</span>
              <span className="mono">{layout.views.length} shown</span>
            </div>
            <div className="drawing-view-add">
              <button className="btn v2-small" onClick={() => void addView("section")} disabled={busy || sheet.views.length >= 10}>
                <Icon name="plus" size={9} /> Section
              </button>
              <button className="btn v2-small" onClick={() => void addView("auxiliary")} disabled={busy || sheet.views.length >= 10}>
                <Icon name="plus" size={9} /> Auxiliary
              </button>
              <button className="btn v2-small" onClick={() => void addDetailView()} disabled={busy || sheet.views.length >= 10}>
                <Icon name="plus" size={9} /> Detail
              </button>
              <button className="btn v2-small" onClick={() => void persistAndRefresh(drawing, "Drawing views reprojected.")} disabled={busy}>
                <Icon name="refresh" size={9} /> Refresh
              </button>
            </div>
            <div className="drawing-view-list">
              {sheet.views.map((view) => (
                <div className="drawing-view-card" key={view.id}>
                  <div className="drawing-view-head">
                    <strong>{viewKindLabel(view)}</strong>
                    <div className="drawing-view-head-actions">
                      <label className="drawing-check">
                        <input
                          type="checkbox"
                          checked={view.show}
                          onChange={(event) => updateView(view.id, { show: event.target.checked })}
                        />
                        Show
                      </label>
                      {view.kind !== "orthographic" ? (
                        <button
                          type="button"
                          className="drawing-remove"
                          aria-label={`Remove ${view.label}`}
                          onClick={() => removeView(view.id)}
                        >
                          <Icon name="close" size={8} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <label className="drawing-field compact">
                    <span>Label</span>
                    <input
                      value={view.label}
                      maxLength={24}
                      onChange={(event) => updateView(view.id, { label: event.target.value })}
                    />
                  </label>
                  <div className="drawing-checks">
                    <label className="drawing-check">
                      <input
                        type="checkbox"
                        checked={view.hidden}
                        onChange={(event) => updateView(view.id, { hidden: event.target.checked })}
                      />
                      Hidden lines
                    </label>
                    <label className="drawing-check">
                      <input
                        type="checkbox"
                        checked={view.dimensions}
                        onChange={(event) => updateView(view.id, { dimensions: event.target.checked })}
                      />
                      Dimensions
                    </label>
                  </div>
                  {view.kind === "section" ? (
                    <>
                      <div className="drawing-vector-row">
                        <label className="drawing-field compact">
                          <span>Axis</span>
                          <select
                            value={view.sectionAxis ?? "x"}
                            onChange={(event) =>
                              updateView(view.id, { sectionAxis: event.target.value as "x" | "y" | "z" })
                            }
                          >
                            <option value="x">X</option>
                            <option value="y">Y</option>
                            <option value="z">Z</option>
                          </select>
                        </label>
                        <label className="drawing-field compact">
                          <span>Side</span>
                          <select
                            value={view.sectionSide ?? "positive"}
                            onChange={(event) =>
                              updateView(view.id, { sectionSide: event.target.value as "positive" | "negative" })
                            }
                          >
                            <option value="positive">+</option>
                            <option value="negative">−</option>
                          </select>
                        </label>
                      </div>
                      <label className="drawing-field compact">
                        <span>Cut at</span>
                        <input
                          type="number"
                          step={1}
                          value={view.sectionOffset ?? 0}
                          onChange={(event) => updateView(view.id, { sectionOffset: Number(event.target.value) })}
                        />
                      </label>
                    </>
                  ) : null}
                  {view.kind === "auxiliary" ? (
                    <>
                      <span className="drawing-vector-label mono">View normal</span>
                      <div className="drawing-vector-row is-three">
                        {(["x", "y", "z"] as const).map((axis, index) => (
                          <label className="drawing-field compact" key={`normal-${axis}`}>
                            <span>{axis.toUpperCase()}</span>
                            <input
                              type="number"
                              step={0.1}
                              value={view.auxNormal?.[index] ?? (index === 0 || index === 1 ? 1 : 0)}
                              onChange={(event) => {
                                const next = [...(view.auxNormal ?? [1, 1, 0])] as DrawingVector3;
                                next[index] = Number(event.target.value);
                                updateView(view.id, { auxNormal: next });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                      <span className="drawing-vector-label mono">In-plane X</span>
                      <div className="drawing-vector-row is-three">
                        {(["x", "y", "z"] as const).map((axis, index) => (
                          <label className="drawing-field compact" key={`aux-${axis}`}>
                            <span>{axis.toUpperCase()}</span>
                            <input
                              type="number"
                              step={0.1}
                              value={view.auxX?.[index] ?? (index === 0 ? 1 : index === 1 ? -1 : 0)}
                              onChange={(event) => {
                                const next = [...(view.auxX ?? [1, -1, 0])] as DrawingVector3;
                                next[index] = Number(event.target.value);
                                updateView(view.id, { auxX: next });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    </>
                  ) : null}
                  {view.kind === "detail" ? (
                    <>
                      <label className="drawing-field compact">
                        <span>Parent view</span>
                        <select
                          value={view.detailOf ?? ""}
                          onChange={(event) => updateView(view.id, { detailOf: event.target.value })}
                        >
                          {sheet.views
                            .filter((entry) => entry.kind !== "detail" && entry.id !== view.id)
                            .map((entry) => (
                              <option key={entry.id} value={entry.projection}>
                                {entry.label}
                              </option>
                            ))}
                        </select>
                      </label>
                      <div className="drawing-vector-row">
                        <label className="drawing-field compact">
                          <span>Centre X</span>
                          <input
                            type="number"
                            step={0.5}
                            value={view.detailCenter?.[0] ?? 0}
                            onChange={(event) =>
                              updateView(view.id, {
                                detailCenter: [Number(event.target.value), view.detailCenter?.[1] ?? 0],
                              })
                            }
                          />
                        </label>
                        <label className="drawing-field compact">
                          <span>Centre Y</span>
                          <input
                            type="number"
                            step={0.5}
                            value={view.detailCenter?.[1] ?? 0}
                            onChange={(event) =>
                              updateView(view.id, {
                                detailCenter: [view.detailCenter?.[0] ?? 0, Number(event.target.value)],
                              })
                            }
                          />
                        </label>
                      </div>
                      <div className="drawing-vector-row">
                        <label className="drawing-field compact">
                          <span>Radius</span>
                          <input
                            type="number"
                            min={0.2}
                            step={0.5}
                            value={view.detailRadius ?? 1}
                            onChange={(event) =>
                              updateView(view.id, { detailRadius: Math.max(0.2, Number(event.target.value) || 1) })
                            }
                          />
                        </label>
                        <label className="drawing-field compact">
                          <span>Zoom</span>
                          <input
                            type="number"
                            min={0.5}
                            max={20}
                            step={0.5}
                            value={view.detailZoom ?? 2.5}
                            onChange={(event) =>
                              updateView(view.id, {
                                detailZoom: clamp(Number(event.target.value) || 2.5, 0.5, 20),
                              })
                            }
                          />
                        </label>
                      </div>
                      <p className="drawing-note">The dashed circle on the parent view marks this crop.</p>
                    </>
                  ) : null}
                  {view.dimensions && view.kind !== "detail" ? (
                    <>
                      <label className="drawing-field compact">
                        <span>Dim offset</span>
                        <input
                          type="number"
                          min={0}
                          max={40}
                          step={1}
                          value={view.dimensionOffset}
                          onChange={(event) => updateView(view.id, { dimensionOffset: Number(event.target.value) })}
                        />
                      </label>
                      <div className="drawing-vector-row">
                        <label className="drawing-field compact">
                          <span>Width</span>
                          <input
                            type="number"
                            step={0.1}
                            placeholder="auto"
                            value={view.widthValue ?? ""}
                            onChange={(event) =>
                              updateView(view.id, {
                                widthValue: event.target.value === "" ? undefined : Number(event.target.value),
                              })
                            }
                          />
                        </label>
                        <label className="drawing-field compact">
                          <span>Height</span>
                          <input
                            type="number"
                            step={0.1}
                            placeholder="auto"
                            value={view.heightValue ?? ""}
                            onChange={(event) =>
                              updateView(view.id, {
                                heightValue: event.target.value === "" ? undefined : Number(event.target.value),
                              })
                            }
                          />
                        </label>
                      </div>
                      <label className="drawing-field compact">
                        <span>Width driver</span>
                        <select
                          value={optionKey(view.widthDriver?.featureId, view.widthDriver?.field)}
                          onChange={(event) => setDriver(view, "width", event.target.value)}
                        >
                          <option value="">Annotation only</option>
                          {features.map((feature) => (
                            <option key={feature.key} value={feature.key}>{feature.label}</option>
                          ))}
                        </select>
                      </label>
                      <label className="drawing-field compact">
                        <span>Height driver</span>
                        <select
                          value={optionKey(view.heightDriver?.featureId, view.heightDriver?.field)}
                          onChange={(event) => setDriver(view, "height", event.target.value)}
                        >
                          <option value="">Annotation only</option>
                          {features.map((feature) => (
                            <option key={feature.key} value={feature.key}>{feature.label}</option>
                          ))}
                        </select>
                      </label>
                      {view.widthDriver || view.heightDriver ? (
                        <span className="drawing-view-coords mono">
                          model W {driverValues[drawingDimensionKey(sheet.id, view.id, "width")] ?? "—"} · H{" "}
                          {driverValues[drawingDimensionKey(sheet.id, view.id, "height")] ?? "—"}
                        </span>
                      ) : null}
                    </>
                  ) : null}
                  <span className="drawing-view-coords mono">{view.x.toFixed(0)}, {view.y.toFixed(0)} mm</span>
                </div>
              ))}
            </div>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Driving dimensions</span>
              <span className="mono">{driverCount} bound</span>
            </div>
            <p className="drawing-note">
              Bind a view dimension to a feature field, type the value, then rebuild. The drawing value and the B-Rep
              geometry share one source of truth.
            </p>
            <button className="btn v2-small" onClick={() => void applyDrivers()} disabled={busy || driverCount === 0}>
              <Icon name="refresh" size={9} /> {busy ? "Rebuilding…" : "Apply & rebuild"}
            </button>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Dimensions &amp; GD&amp;T</span>
              <span className="mono">{sheet.annotations.length} notes</span>
            </div>
            <div className="drawing-view-add">
              <button className="btn v2-small" onClick={() => addAnnotation("gdt")}>
                <Icon name="plus" size={9} /> GD&amp;T
              </button>
              <button className="btn v2-small" onClick={() => addAnnotation("datum")}>
                <Icon name="plus" size={9} /> Datum
              </button>
              <button className="btn v2-small" onClick={() => addAnnotation("note")}>
                <Icon name="plus" size={9} /> Note
              </button>
            </div>
            <div className="drawing-view-list">
              {sheet.annotations.map((annotation) => (
                <div className="drawing-view-card" key={annotation.id}>
                  <div className="drawing-view-head">
                    <strong>
                      {annotation.kind === "gdt"
                        ? "Feature control frame"
                        : annotation.kind === "datum"
                          ? "Datum feature"
                          : "Note"}
                    </strong>
                    <button
                      type="button"
                      className="drawing-remove"
                      aria-label={`Remove ${annotation.kind} annotation`}
                      onClick={() => removeAnnotation(annotation.id)}
                    >
                      <Icon name="close" size={8} />
                    </button>
                  </div>
                  {annotation.kind === "gdt" ? (
                    <>
                      <label className="drawing-field compact">
                        <span>Symbol</span>
                        <select
                          value={annotation.symbol ?? "position"}
                          onChange={(event) =>
                            updateAnnotation(annotation.id, {
                              symbol: event.target.value as DrawingGdtSymbol,
                            })
                          }
                        >
                          <option value="position">Position ⌖</option>
                          <option value="flatness">Flatness</option>
                          <option value="straightness">Straightness</option>
                          <option value="perpendicularity">Perpendicularity</option>
                          <option value="parallelism">Parallelism</option>
                          <option value="angularity">Angularity</option>
                          <option value="circularity">Circularity</option>
                          <option value="cylindricity">Cylindricity</option>
                          <option value="profile">Profile</option>
                        </select>
                      </label>
                      <div className="drawing-vector-row">
                        <label className="drawing-field compact">
                          <span>Tol.</span>
                          <input
                            type="number"
                            min={0.001}
                            step={0.05}
                            value={annotation.tolerance ?? 0.2}
                            onChange={(event) =>
                              updateAnnotation(annotation.id, {
                                tolerance: Math.max(0.001, Number(event.target.value) || 0.2),
                              })
                            }
                          />
                        </label>
                        <label className="drawing-field compact">
                          <span>Condition</span>
                          <select
                            value={annotation.modifier ?? "RFS"}
                            onChange={(event) =>
                              updateAnnotation(annotation.id, {
                                modifier: event.target.value as DrawingMaterialModifier,
                              })
                            }
                          >
                            <option value="RFS">RFS</option>
                            <option value="MMC">MMC</option>
                            <option value="LMC">LMC</option>
                          </select>
                        </label>
                      </div>
                      <label className="drawing-check">
                        <input
                          type="checkbox"
                          checked={annotation.diameter !== false}
                          onChange={(event) =>
                            updateAnnotation(annotation.id, { diameter: event.target.checked })
                          }
                        />
                        Diameter symbol
                      </label>
                      <label className="drawing-field compact">
                        <span>Datum refs</span>
                        <input
                          value={formatDatumReferences(annotation.datumRefs) || annotation.datums || ""}
                          maxLength={24}
                          placeholder="A(M) B C"
                          onChange={(event) => {
                            const datumRefs = parseDatumReferences(event.target.value);
                            updateAnnotation(annotation.id, {
                              datumRefs,
                              datums: datumRefs.map((ref) => ref.label).join(" "),
                            });
                          }}
                        />
                      </label>
                    </>
                  ) : annotation.kind === "datum" ? (
                    <label className="drawing-field compact">
                      <span>Label</span>
                      <input
                        value={annotation.label ?? "A"}
                        maxLength={2}
                        onChange={(event) => updateAnnotation(annotation.id, { label: event.target.value.toUpperCase() })}
                      />
                    </label>
                  ) : (
                    <label className="drawing-field compact">
                      <span>Text</span>
                      <input
                        value={annotation.text ?? ""}
                        maxLength={120}
                        onChange={(event) => updateAnnotation(annotation.id, { text: event.target.value })}
                      />
                    </label>
                  )}
                  <label className="drawing-field compact">
                    <span>Leader to view</span>
                    <select
                      value={annotation.viewId ?? ""}
                      onChange={(event) =>
                        updateAnnotation(annotation.id, {
                          viewId: event.target.value || undefined,
                          target: undefined,
                        })
                      }
                    >
                      <option value="">No leader</option>
                      {sheet.views.map((view) => (
                        <option key={view.id} value={view.id}>{view.label}</option>
                      ))}
                    </select>
                  </label>
                  <div className="drawing-vector-row">
                    <label className="drawing-field compact">
                      <span>X</span>
                      <input
                        type="number"
                        step={1}
                        value={annotation.x}
                        onChange={(event) => updateAnnotation(annotation.id, { x: Number(event.target.value) })}
                      />
                    </label>
                    <label className="drawing-field compact">
                      <span>Y</span>
                      <input
                        type="number"
                        step={1}
                        value={annotation.y}
                        onChange={(event) => updateAnnotation(annotation.id, { y: Number(event.target.value) })}
                      />
                    </label>
                  </div>
                  <p className="drawing-note">
                    {annotation.kind === "gdt"
                      ? "Semantic frame: datum references resolve against datum features on this sheet."
                      : annotation.kind === "datum"
                        ? "Datum feature symbol on the sheet."
                        : "Free drawing note."}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Checks</span>
              <span className="mono">
                {activeIssues.length ? `${activeIssues.length} issue${activeIssues.length === 1 ? "" : "s"}` : "clean"}
              </span>
            </div>
            {activeIssues.length ? (
              <ul className="drawing-issue-list">
                {activeIssues.slice(0, 6).map((issue, index) => (
                  <li key={`${issue.message}-${index}`} className={`drawing-issue is-${issue.level}`}>
                    <Icon name="warning" size={9} />
                    <span>{issue.message}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="drawing-note">Datum references, detail parents and dimension drivers resolve on this sheet.</p>
            )}
          </section>
        </aside>

        <section className="drawing-stage">
          <div className="drawing-stage-head">
            <span className="eyebrow">Drawing sheet</span>
            <span className="mono">SVG · PDF · OpenCascade HLR</span>
          </div>
          <div className="drawing-sheet-tabs" role="tablist" aria-label="Drawing sheets">
            {drawing.sheets.map((entry) => (
              <button
                key={entry.id}
                role="tab"
                aria-selected={entry.id === sheet.id}
                className={`drawing-sheet-tab ${entry.id === sheet.id ? "is-active" : ""}`}
                onClick={() => setActiveSheet(entry.id)}
              >
                <span className="mono">{entry.number}</span>
                <strong>{entry.title}</strong>
                <em>{DRAWING_SHEETS[entry.sheet].label}</em>
              </button>
            ))}
            <button
              className="drawing-sheet-tab is-add"
              onClick={() => void addSheet()}
              disabled={busy || drawing.sheets.length >= 8}
              aria-label="Add sheet"
            >
              <Icon name="plus" size={11} />
            </button>
          </div>
          <div className="drawing-paper-wrap">
            <svg
              ref={svgRef}
              className="drawing-svg"
              viewBox={`0 0 ${size.width} ${size.height}`}
              role="img"
              aria-label="Editable orthographic drawing sheet"
            >
              <rect x="0" y="0" width={size.width} height={size.height} className="drawing-paper" />
              {layout.frame.map((line, index) => (
                <line key={`frame-${index}`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} className={`drawing-line is-${line.kind}`} />
              ))}
              {layout.views.map((view) => (
                <g key={view.id}>
                  {view.visible.map((path, index) => (
                    <polyline key={`visible-${index}`} points={path.map(([x, y]) => `${x},${y}`).join(" ")} className="drawing-path is-visible" />
                  ))}
                  {view.hidden.map((path, index) => (
                    <polyline key={`hidden-${index}`} points={path.map(([x, y]) => `${x},${y}`).join(" ")} className="drawing-path is-hidden" />
                  ))}
                  {view.hatch.map((path, index) => (
                    <polyline key={`hatch-${index}`} points={path.map(([x, y]) => `${x},${y}`).join(" ")} className="drawing-path is-section" />
                  ))}
                  {view.lines.map((line, index) => (
                    <line key={`dim-${index}`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} className={`drawing-line is-${line.kind}`} />
                  ))}
                </g>
              ))}
              {layout.annotationLines.map((line, index) => (
                <line key={`annotation-${index}`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} className={`drawing-line is-${line.kind}`} />
              ))}
              {layout.texts.map((text, index) => (
                <text
                  key={`text-${index}`}
                  x={text.x}
                  y={text.y}
                  textAnchor={text.anchor ?? "start"}
                  fontSize={text.size}
                  className={`drawing-text ${text.bold ? "is-bold" : ""} ${text.faint ? "is-faint" : ""}`}
                  transform={text.rotate ? `rotate(${text.rotate} ${text.x} ${text.y})` : undefined}
                >
                  {text.text}
                </text>
              ))}
              {layout.views.map((view) => (
                <rect
                  key={`hit-${view.id}`}
                  x={view.bounds.minX - 4}
                  y={view.bounds.minY - 7}
                  width={view.bounds.width + 8}
                  height={view.bounds.height + 10}
                  fill="transparent"
                  className="drawing-view-hit"
                  onPointerDown={(event) => startDrag(event, view.id, view.x, view.y)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              ))}
            </svg>
          </div>
          <div className="drawing-caption">
            <span className="mono">
              {drawing.sheets.length} sheet{drawing.sheets.length === 1 ? "" : "s"} · {layout.views.length} views ·{" "}
              {layout.views.reduce((sum, view) => sum + view.visible.length + view.hidden.length, 0)} projected edges
            </span>
            <span className="mono">A4/A3 · vector SVG · multi-page PDF · millimetres</span>
          </div>
        </section>
      </main>
    </div>
  );
}
