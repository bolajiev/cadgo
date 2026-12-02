"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import {
  DRAWING_SHEETS,
  defaultDrawing,
  layoutDrawing,
  type BrepDrawing,
  type DrawingProjectionName,
  type DrawingProjections,
  type DrawingSheetId,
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

function projectionLabel(projection: DrawingProjectionName): string {
  return projection === "front" ? "Front" : projection === "top" ? "Top" : "Right";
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

  function changeSheet(sheet: DrawingSheetId) {
    if (!drawing) return;
    const next = defaultDrawing(drawing.title, sheet);
    next.number = drawing.number;
    next.scale = drawing.scale;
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
          }
        : view;
    });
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
            <div className="drawing-view-list">
              {drawing.views.map((view) => (
                <div className="drawing-view-card" key={view.id}>
                  <div className="drawing-view-head">
                    <strong>{projectionLabel(view.projection)}</strong>
                    <label className="drawing-check">
                      <input
                        type="checkbox"
                        checked={view.show}
                        onChange={(event) => updateView(view.id, { show: event.target.checked })}
                      />
                      Show
                    </label>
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
                  {view.dimensions ? (
                    <label className="drawing-field compact">
                      <span>Offset</span>
                      <input
                        type="number"
                        min={0}
                        max={40}
                        step={1}
                        value={view.dimensionOffset}
                        onChange={(event) => updateView(view.id, { dimensionOffset: Number(event.target.value) })}
                      />
                    </label>
                  ) : null}
                  <span className="drawing-view-coords mono">{view.x.toFixed(0)}, {view.y.toFixed(0)} mm</span>
                </div>
              ))}
            </div>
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
                  {view.lines.map((line, index) => (
                    <line key={`dim-${index}`} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} className={`drawing-line is-${line.kind}`} />
                  ))}
                </g>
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
