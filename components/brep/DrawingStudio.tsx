"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import {
  DRAWING_SHEETS,
  defaultAuxiliaryView,
  defaultDrawing,
  defaultGdtAnnotation,
  defaultSectionView,
  layoutDrawing,
  type BrepDrawing,
  type DrawingAnnotation,
  type DrawingGdtSymbol,
  type DrawingProjections,
  type DrawingSheetId,
  type DrawingVector3,
} from "@/lib/brep/drawing";
import {
  brepDrawingExportUrl,
  fetchBrepDrawing,
  saveBrepDrawing,
} from "@/lib/brep/client";
import type { BrepProject } from "@/lib/brep/types";

type DragState = {
  id: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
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

  const layout = useMemo(
    () => (drawing && projections ? layoutDrawing(drawing, projections) : null),
    [drawing, projections],
  );

  function updateDrawing(patch: Partial<BrepDrawing>) {
    setDrawing((current) => (current ? { ...current, ...patch } : current));
  }

  function updateView(viewId: string, patch: Partial<BrepDrawing["views"][number]>) {
    setDrawing((current) =>
      current
        ? {
            ...current,
            views: current.views.map((view) => (view.id === viewId ? { ...view, ...patch } : view)),
          }
        : current,
    );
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
    if (!drawing || busy || drawing.views.length >= 10) return;
    const index = drawing.views.filter((view) => view.kind === kind).length;
    const view = kind === "section" ? defaultSectionView(index, drawing.sheet) : defaultAuxiliaryView(index, drawing.sheet);
    await persistAndRefresh({ ...drawing, views: [...drawing.views, view] }, `${kind === "section" ? "Section" : "Auxiliary"} view added.`);
  }

  function removeView(viewId: string) {
    if (!drawing) return;
    setDrawing({ ...drawing, views: drawing.views.filter((view) => view.id !== viewId) });
  }

  function addAnnotation(kind: "gdt" | "datum" | "note") {
    if (!drawing) return;
    if (kind === "gdt") {
      setDrawing({
        ...drawing,
        annotations: [...drawing.annotations, defaultGdtAnnotation(drawing.annotations.length, drawing.sheet)],
      });
      return;
    }
    const index = drawing.annotations.length;
    const annotation: DrawingAnnotation =
      kind === "datum"
        ? { id: `datum-${Date.now().toString(36)}-${index}`, kind, x: 18, y: 26 + (index % 6) * 9, label: "A" }
        : { id: `note-${Date.now().toString(36)}-${index}`, kind, x: 18, y: 26 + (index % 6) * 9, text: "NOTE" };
    setDrawing({ ...drawing, annotations: [...drawing.annotations, annotation] });
  }

  function updateAnnotation(id: string, patch: Partial<DrawingAnnotation>) {
    setDrawing((current) =>
      current
        ? { ...current, annotations: current.annotations.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)) }
        : current,
    );
  }

  function removeAnnotation(id: string) {
    setDrawing((current) => (current ? { ...current, annotations: current.annotations.filter((entry) => entry.id !== id) } : current));
  }

  function changeSheet(sheet: DrawingSheetId) {
    if (!drawing) return;
    const next = defaultDrawing(drawing.title, sheet);
    next.number = drawing.number;
    next.scale = drawing.scale;
    const size = DRAWING_SHEETS[sheet];
    next.views = next.views.map((view) => {
      const previous = drawing.views.find((entry) => entry.projection === view.projection);
      return previous
        ? {
            ...view,
            label: previous.label,
            show: previous.show,
            hidden: previous.hidden,
            dimensions: previous.dimensions,
            dimensionOffset: previous.dimensionOffset,
            widthValue: previous.widthValue,
            heightValue: previous.heightValue,
          }
        : view;
    });
    next.views.push(
      ...drawing.views
        .filter((view) => view.kind !== "orthographic")
        .map((view) => ({
          ...view,
          x: Math.max(10, Math.min(size.width - 10, view.x)),
          y: Math.max(10, Math.min(size.height - 10, view.y)),
        })),
    );
    next.annotations = drawing.annotations.map((annotation) => ({
      ...annotation,
      x: Math.max(4, Math.min(size.width - 4, annotation.x)),
      y: Math.max(4, Math.min(size.height - 4, annotation.y)),
    }));
    setDrawing(next);
  }

  function sheetPoint(event: ReactPointerEvent<SVGRectElement>): [number, number] {
    const svg = svgRef.current;
    if (!svg || !drawing) return [0, 0];
    const rect = svg.getBoundingClientRect();
    const width = DRAWING_SHEETS[drawing.sheet].width;
    const height = DRAWING_SHEETS[drawing.sheet].height;
    return [
      ((event.clientX - rect.left) / Math.max(1, rect.width)) * width,
      ((event.clientY - rect.top) / Math.max(1, rect.height)) * height,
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
    if (!drag || !drawing) return;
    const [sheetX, sheetY] = sheetPoint(event);
    setDrawing((current) =>
      current
        ? {
            ...current,
            views: current.views.map((view) =>
              view.id === drag.id
                ? {
                    ...view,
                    x: Math.max(8, Math.min(DRAWING_SHEETS[current.sheet].width - 8, drag.originX + sheetX - drag.startX)),
                    y: Math.max(8, Math.min(DRAWING_SHEETS[current.sheet].height - 8, drag.originY + sheetY - drag.startY)),
                  }
                : view,
            ),
          }
        : current,
    );
  }

  function endDrag(event: ReactPointerEvent<SVGRectElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  async function save(): Promise<BrepDrawing | null> {
    if (!drawing || busy) return null;
    setBusy(true);
    setError(null);
    try {
      const saved = await saveBrepDrawing(id, drawing);
      setDrawing(saved);
      setNotice("Drawing sheet saved.");
      return saved;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save the drawing sheet.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function download(format: "svg" | "pdf") {
    const saved = await save();
    if (!saved) return;
    const anchor = document.createElement("a");
    anchor.href = brepDrawingExportUrl(id, format);
    anchor.download = "";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setNotice(`Preparing ${format.toUpperCase()} download.`);
  }

  if (loading) {
    return (
      <div className="drawing-shell">
        <div className="drawing-loading mono">Projecting OpenCascade edges…</div>
      </div>
    );
  }

  if (!drawing || !layout || !project) {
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

  const sheet = DRAWING_SHEETS[drawing.sheet];
  return (
    <div className="drawing-shell">
      <header className="drawing-top">
        <Link className="drawing-brand" href={`/brep/${id}`}>
          <span className="brand-word">cad<span>go</span></span>
          <span className="brep-badge mono">Drawing</span>
        </Link>
        <div className="drawing-title">
          <strong>{project.name}</strong>
          <span className="mono">v{project.latest?.version} · {sheet.label}</span>
        </div>
        <div className="drawing-actions">
          <Link className="btn" href={`/brep/${id}`}>
            <Icon name="arrow" size={12} /> Back
          </Link>
          <button className="btn" onClick={() => void save()} disabled={busy}>
            <Icon name="check" size={12} /> {busy ? "Saving…" : "Save"}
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
              <span className="eyebrow">Sheet</span>
              <span className="mono">mm</span>
            </div>
            <label className="drawing-field">
              <span>Size</span>
              <select value={drawing.sheet} onChange={(event) => changeSheet(event.target.value as DrawingSheetId)}>
                {Object.values(DRAWING_SHEETS).map((item) => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
            <label className="drawing-field">
              <span>Title</span>
              <input value={drawing.title} maxLength={120} onChange={(event) => updateDrawing({ title: event.target.value })} />
            </label>
            <label className="drawing-field">
              <span>Number</span>
              <input value={drawing.number} maxLength={40} onChange={(event) => updateDrawing({ number: event.target.value })} />
            </label>
            <label className="drawing-field">
              <span>Scale</span>
              <input
                type="number"
                min={0.05}
                max={20}
                step={0.05}
                value={drawing.scale}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  updateDrawing({ scale: Number.isFinite(value) ? Math.max(0.05, Math.min(20, value)) : 1 });
                }}
              />
            </label>
            <p className="drawing-note">Drag a view on the sheet to move it. Dimensions stay at true model size.</p>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Views</span>
              <span className="mono">{layout.views.length} shown</span>
            </div>
            <div className="drawing-view-add">
              <button className="btn v2-small" onClick={() => void addView("section")} disabled={busy || drawing.views.length >= 10}>
                <Icon name="plus" size={9} /> Section
              </button>
              <button className="btn v2-small" onClick={() => void addView("auxiliary")} disabled={busy || drawing.views.length >= 10}>
                <Icon name="plus" size={9} /> Auxiliary
              </button>
              <button className="btn v2-small" onClick={() => void persistAndRefresh(drawing, "Drawing views reprojected.")} disabled={busy}>
                <Icon name="refresh" size={9} /> Refresh
              </button>
            </div>
            <div className="drawing-view-list">
              {drawing.views.map((view) => (
                <div className="drawing-view-card" key={view.id}>
                  <div className="drawing-view-head">
                    <strong>
                      {view.kind === "section"
                        ? "Section"
                        : view.kind === "auxiliary"
                          ? "Auxiliary"
                          : projectionLabel(view.projection)}
                    </strong>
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
                  {view.dimensions ? (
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
                    </>
                  ) : null}
                  <span className="drawing-view-coords mono">{view.x.toFixed(0)}, {view.y.toFixed(0)} mm</span>
                </div>
              ))}
            </div>
          </section>

          <section className="drawing-panel">
            <div className="drawing-panel-head">
              <span className="eyebrow">Dimensions & GD&amp;T</span>
              <span className="mono">{drawing.annotations.length} notes</span>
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
              {drawing.annotations.map((annotation) => (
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
                          <option value="perpendicularity">Perpendicularity</option>
                          <option value="parallelism">Parallelism</option>
                          <option value="circularity">Circularity</option>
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
                        <label className="drawing-check">
                          <input
                            type="checkbox"
                            checked={annotation.diameter !== false}
                            onChange={(event) =>
                              updateAnnotation(annotation.id, { diameter: event.target.checked })
                            }
                          />
                          Diameter
                        </label>
                      </div>
                      <label className="drawing-field compact">
                        <span>Datums</span>
                        <input
                          value={annotation.datums ?? ""}
                          maxLength={12}
                          onChange={(event) => updateAnnotation(annotation.id, { datums: event.target.value })}
                        />
                      </label>
                    </>
                  ) : annotation.kind === "datum" ? (
                    <label className="drawing-field compact">
                      <span>Label</span>
                      <input
                        value={annotation.label ?? "A"}
                        maxLength={3}
                        onChange={(event) => updateAnnotation(annotation.id, { label: event.target.value })}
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
                      ? "Feature control frame · annotation only, not a driving tolerance."
                      : annotation.kind === "datum"
                        ? "Datum feature symbol on the sheet."
                        : "Free drawing note."}
                  </p>
                </div>
              ))}
            </div>
            <p className="drawing-note">
              Dimension width/height values are annotation overrides. Edit a view's Width/Height field above to
              change the displayed value without rebuilding the model.
            </p>
          </section>
        </aside>

        <section className="drawing-stage">
          <div className="drawing-stage-head">
            <span className="eyebrow">Drawing sheet</span>
            <span className="mono">SVG · PDF · OpenCascade HLR</span>
          </div>
          <div className="drawing-paper-wrap">
            <svg
              ref={svgRef}
              className="drawing-svg"
              viewBox={`0 0 ${sheet.width} ${sheet.height}`}
              role="img"
              aria-label="Editable orthographic drawing sheet"
            >
              <rect x="0" y="0" width={sheet.width} height={sheet.height} className="drawing-paper" />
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
            <span className="mono">{layout.views.length} views · {layout.views.reduce((sum, view) => sum + view.visible.length + view.hidden.length, 0)} projected edges</span>
            <span className="mono">A4/A3 · vector SVG · PDF · millimetres</span>
          </div>
        </section>
      </main>
    </div>
  );
}
