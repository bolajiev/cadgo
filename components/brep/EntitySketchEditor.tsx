"use client";

import { useMemo, useState } from "react";
import { EntitySketchPreview } from "./EntitySketchPreview";
import { parseEntitySketch, type EntitySketch } from "@/lib/sketch/entities";
import type { BrepFeature } from "@/lib/brep/features";

function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function EntitySketchEditor({
  feature,
  busy,
  onClose,
  onApply,
}: {
  feature: BrepFeature;
  busy: boolean;
  onClose: () => void;
  onApply: (values: Record<string, string | number>) => void;
}) {
  const initial = parseEntitySketch(feature.values);
  const [loops, setLoops] = useState(() => {
    try {
      return pretty(initial ? initial.loops : JSON.parse(String(feature.values.loops ?? "[]")));
    } catch {
      return String(feature.values.loops ?? "[]");
    }
  });
  const [constraints, setConstraints] = useState(() => {
    try {
      return pretty(initial ? initial.constraints : JSON.parse(String(feature.values.constraints ?? "[]")));
    } catch {
      return String(feature.values.constraints ?? "[]");
    }
  });
  const [height, setHeight] = useState(String(feature.values.height ?? 6));
  const [operation, setOperation] = useState(String(feature.values.operation ?? "add"));
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo<EntitySketch | null>(
    () => parseEntitySketch({ loops, constraints }),
    [loops, constraints],
  );

  function formatJson() {
    try {
      setLoops(pretty(JSON.parse(loops)));
      setConstraints(pretty(JSON.parse(constraints)));
      setError(null);
    } catch {
      setError("One of the JSON fields is not valid JSON.");
    }
  }

  function apply() {
    if (!parsed) {
      setError("The loops or constraints are invalid. Keep one closed outer loop and valid segment objects.");
      return;
    }
    const heightValue = Number(height);
    if (!Number.isFinite(heightValue) || heightValue <= 0) {
      setError("Extrude height must be greater than zero.");
      return;
    }
    onApply({
      loops: JSON.stringify(parsed.loops),
      constraints: JSON.stringify(parsed.constraints),
      height: Math.min(heightValue, 500),
      operation,
    });
  }

  return (
    <div className="sketch-modal" role="dialog" aria-modal="true" aria-label="Line and arc sketch editor">
      <div className="sketch-panel entity-sketch-panel">
        <header className="sketch-head">
          <div>
            <span className="eyebrow">Line / arc / circle sketch</span>
            <h2>{feature.name}</h2>
          </div>
          <div className="sketch-head-actions">
            <span className={`sketch-solver-state ${error ? "is-error" : parsed ? "is-ready" : ""}`}>
              <span className="status-dot" /> {error ? "Needs attention" : parsed ? "Structure valid" : "Invalid structure"}
            </span>
            <button className="btn v2-small" onClick={onClose} aria-label="Close line and arc sketch editor">
              Close
            </button>
          </div>
        </header>

        <div className="entity-sketch-body">
          <div className="entity-sketch-preview-panel">
            {parsed ? <EntitySketchPreview sketch={parsed} /> : <p className="brep-muted">Fix the JSON to render the profile.</p>}
            <p className="mono entity-sketch-note">
              True line, three-point arc and circle entities. Coincident endpoints, tangents, equal radii/lengths and radius/length
              dimensions are solved by FreeCAD PlaneGCS on the VPS before the STEP build.
            </p>
          </div>

          <div className="entity-sketch-fields">
            <label className="entity-json-field">
              <span className="eyebrow">Loops JSON</span>
              <textarea
                value={loops}
                onChange={(event) => {
                  setLoops(event.target.value);
                  setError(null);
                }}
                spellCheck={false}
              />
            </label>
            <label className="entity-json-field">
              <span className="eyebrow">Constraints JSON</span>
              <textarea
                value={constraints}
                onChange={(event) => {
                  setConstraints(event.target.value);
                  setError(null);
                }}
                spellCheck={false}
              />
            </label>
            <div className="entity-sketch-row">
              <label className="sketch-dimension">
                <span className="mono">Extrude</span>
                <div>
                  <input
                    type="number"
                    min="0.5"
                    max="500"
                    step="0.1"
                    value={height}
                    onChange={(event) => setHeight(event.target.value)}
                  />
                  <span className="mono">mm</span>
                </div>
              </label>
              <label className="sketch-dimension">
                <span className="mono">Operation</span>
                <select value={operation} onChange={(event) => setOperation(event.target.value)}>
                  <option value="add">Add material</option>
                  <option value="cut">Cut material</option>
                </select>
              </label>
            </div>
            {error ? <p className="sketch-error">{error}</p> : null}
            <div className="entity-sketch-actions">
              <button className="btn v2-small" onClick={formatJson}>
                Format JSON
              </button>
              <button className="btn btn-primary v2-small" onClick={apply} disabled={busy || !parsed}>
                {busy ? "Building…" : "Apply & rebuild"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
