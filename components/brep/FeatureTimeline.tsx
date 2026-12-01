"use client";

import { Icon } from "@/components/ui/Icon";
import {
  FEATURE_ICONS,
  FEATURE_LABELS,
  featureSummary,
  featuresToSource,
  fieldsFor,
  type BrepFeature,
  type BrepFeatureKind,
} from "@/lib/brep/features";
import { profileBounds, readSketchProfile } from "@/lib/sketch/profile";
import { parseEntitySketch } from "@/lib/sketch/entities";
import { EntitySketchPreview } from "./EntitySketchPreview";

const ADDABLE: BrepFeatureKind[] = ["sketch", "constrained_sketch", "sketch_entities", "box", "cylinder", "shell", "revolve", "pattern", "assembly", "hole_pattern", "fillet", "chamfer"];

function ConstrainedPreview({ feature }: { feature: BrepFeature }) {
  const profile = readSketchProfile(feature.values);
  if (!profile) return <p className="brep-muted">The constrained profile is invalid. Open the editor to repair it.</p>;
  const bounds = profileBounds(profile);
  const scale = 130 / Math.max(1, bounds.width, bounds.depth);
  const w = bounds.width * scale;
  const d = bounds.depth * scale;
  const ox = (160 - w) / 2 - bounds.minX * scale;
  const oy = (86 - d) / 2 + bounds.maxY * scale;
  const points = profile.points
    .map(([x, y]) => `${(ox + x * scale).toFixed(2)},${(oy - y * scale).toFixed(2)}`)
    .join(" ");
  return (
    <div className="brep-sketch-preview">
      <svg viewBox="0 0 160 86" aria-label="Constrained sketch preview">
        <defs>
          <pattern id="sketch-constrained-grid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M10 0H0V10" fill="none" stroke="rgba(139,144,132,.22)" strokeWidth=".4" />
          </pattern>
        </defs>
        <rect width="160" height="86" fill="url(#sketch-constrained-grid)" />
        <polygon points={points} className="brep-sketch-profile" />
        {profile.holes.map((hole, index) => (
          <circle
            key={`preview-hole-${index}`}
            cx={(ox + hole.x * scale).toFixed(2)}
            cy={(oy - hole.y * scale).toFixed(2)}
            r={Math.max(0.8, hole.radius * scale).toFixed(2)}
            className="brep-sketch-hole"
          />
        ))}
      </svg>
      <span className="mono">{profile.points.length} vertices · {profile.holes.length} holes</span>
    </div>
  );
}

function SketchPreview({ feature }: { feature: BrepFeature }) {
  const width = Math.max(1, Number(feature.values.width ?? 60));
  const depth = Math.max(1, Number(feature.values.depth ?? 40));
  const radius = Math.max(0, Number(feature.values.corner_radius ?? 0));
  const mode = String(feature.values.mode ?? "rectangle");
  const scale = 120 / Math.max(width, depth);
  const w = width * scale;
  const d = depth * scale;
  const x = (160 - w) / 2;
  const y = (86 - d) / 2;
  return (
    <div className="brep-sketch-preview">
      <svg viewBox="0 0 160 86" aria-label="Sketch preview">
        <defs>
          <pattern id="sketch-grid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M10 0H0V10" fill="none" stroke="rgba(139,144,132,.22)" strokeWidth=".4" />
          </pattern>
        </defs>
        <rect width="160" height="86" fill="url(#sketch-grid)" />
        {mode === "circle" ? (
          <circle cx="80" cy="43" r={Math.min(w, d) / 2} className="brep-sketch-profile" />
        ) : (
          <rect x={x} y={y} width={w} height={d} rx={Math.min(radius * scale, Math.min(w, d) / 3)} className="brep-sketch-profile" />
        )}
        <path d={`M${x} 79H${x + w}M${x} 75v8M${x + w} 75v8`} className="brep-sketch-dim" />
        <text x={x + w / 2} y="83" textAnchor="middle" className="brep-sketch-text">
          {width}
        </text>
        <path d={`M${x - 4} ${y}V${y + d}M${x - 8} ${y}h8M${x - 8} ${y + d}h8`} className="brep-sketch-dim" />
        <text x="7" y={y + d / 2 + 2} textAnchor="middle" className="brep-sketch-text" transform={`rotate(-90 7 ${y + d / 2})`}>
          {depth}
        </text>
      </svg>
      <span className="mono">{mode === "circle" ? `⌀${feature.values.diameter}` : `R${radius}`}</span>
    </div>
  );
}

export function FeatureTimeline({
  features,
  selectedId,
  newKind,
  dirty,
  busy,
  onSelect,
  onNewKind,
  onAdd,
  onUpdate,
  onRemove,
  onMove,
  onBuild,
  onSwitchScript,
  onEditSketch,
  onEditEntity,
}: {
  features: BrepFeature[];
  selectedId: string | null;
  newKind: BrepFeatureKind;
  dirty: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onNewKind: (kind: BrepFeatureKind) => void;
  onAdd: () => void;
  onUpdate: (id: string, key: string, value: string | number) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onBuild: () => void;
  onSwitchScript: () => void;
  onEditSketch: (id: string) => void;
  onEditEntity: (id: string) => void;
}) {
  const selected = features.find((feature) => feature.id === selectedId) ?? null;
  let generated = "";
  try {
    generated = featuresToSource(features);
  } catch {
    generated = "Timeline is incomplete.";
  }

  return (
    <section className="brep-panel brep-feature-panel">
      <div className="brep-panel-head">
        <span className="eyebrow">Feature timeline</span>
        <span className={`brep-mode-badge mono ${dirty ? "is-dirty" : ""}`}>{dirty ? "edited" : "live"}</span>
      </div>

      <div className="brep-feature-list">
        {features.map((feature, index) => (
          <div className={`brep-feature-row ${selectedId === feature.id ? "is-selected" : ""}`} key={feature.id}>
            <button className="brep-feature-main" onClick={() => onSelect(feature.id)}>
              <span className="brep-feature-number mono">{index + 1}</span>
              <span className="brep-feature-icon"><Icon name={FEATURE_ICONS[feature.kind]} size={12} /></span>
              <span className="brep-feature-copy">
                <strong>{feature.name}</strong>
                <small>{featureSummary(feature)}</small>
              </span>
            </button>
            <div className="brep-feature-actions">
              <button onClick={() => onMove(feature.id, -1)} aria-label={`Move ${feature.name} up`} disabled={index === 0}>
                <span className="mono">↑</span>
              </button>
              <button onClick={() => onMove(feature.id, 1)} aria-label={`Move ${feature.name} down`} disabled={index === features.length - 1}>
                <span className="mono">↓</span>
              </button>
              <button onClick={() => onRemove(feature.id)} aria-label={`Delete ${feature.name}`} disabled={features.length <= 1}>
                <Icon name="close" size={10} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="brep-feature-add">
        <select value={newKind} onChange={(event) => onNewKind(event.target.value as BrepFeatureKind)} aria-label="Feature type">
          {ADDABLE.map((kind) => (
            <option key={kind} value={kind}>{FEATURE_LABELS[kind]}</option>
          ))}
        </select>
        <button className="btn v2-small" onClick={onAdd}>
          <Icon name="plus" size={11} /> Add feature
        </button>
      </div>

      {selected ? (
        <div className="brep-feature-editor">
          <div className="brep-feature-editor-head">
            <span className="eyebrow">{FEATURE_LABELS[selected.kind]}</span>
            <span className="mono">#{features.indexOf(selected) + 1}</span>
          </div>
          {selected.kind === "import_base" ? (
            <p className="brep-muted">Imported STEP is the base feature. Add holes, fillets or chamfers, then rebuild.</p>
          ) : null}
          {selected.kind === "sketch" ? <SketchPreview feature={selected} /> : null}
          {selected.kind === "constrained_sketch" ? (
            <>
              <ConstrainedPreview feature={selected} />
              <button className="btn v2-small brep-edit-sketch" onClick={() => onEditSketch(selected.id)}>
                <Icon name="cursor" size={11} /> Edit constrained profile
              </button>
            </>
          ) : null}
          {selected.kind === "sketch_entities" ? (
            <>
              {(() => {
                const sketch = parseEntitySketch(selected.values);
                return sketch ? <EntitySketchPreview sketch={sketch} /> : <p className="brep-muted">The line/arc sketch is invalid.</p>;
              })()}
              <button className="btn v2-small brep-edit-sketch" onClick={() => onEditEntity(selected.id)}>
                <Icon name="grid" size={11} /> Edit line / arc sketch
              </button>
            </>
          ) : null}
          <div className="brep-feature-fields">
            {fieldsFor(selected).map((field) => (
              <label className="brep-feature-field" key={field.key}>
                <span className="mono">{field.label}</span>
                {field.type === "select" ? (
                  <select
                    value={String(selected.values[field.key] ?? "")}
                    onChange={(event) => onUpdate(selected.id, field.key, event.target.value)}
                  >
                    {field.options?.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={field.type === "number" ? "number" : "text"}
                    value={String(selected.values[field.key] ?? "")}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    readOnly={field.type === "text"}
                    onChange={(event) =>
                      onUpdate(
                        selected.id,
                        field.key,
                        field.type === "number" ? Number(event.target.value) : event.target.value,
                      )
                    }
                  />
                )}
              </label>
            ))}
          </div>
          <button className="btn btn-primary v2-small brep-feature-build" onClick={onBuild} disabled={busy || !features.length}>
            <Icon name="refresh" size={11} /> {busy ? "Building…" : "Apply & rebuild"}
          </button>
        </div>
      ) : null}

      <details className="brep-generated">
        <summary className="mono">Generated build123d source</summary>
        <pre>{generated}</pre>
      </details>
      <button className="brep-switch-script" onClick={onSwitchScript} disabled={busy}>
        Edit as script instead
      </button>
    </section>
  );
}
