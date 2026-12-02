"use client";

import { arcGeometry, entitySketchBounds, type EntitySketch } from "@/lib/sketch/entities";

export function EntitySketchPreview({ sketch }: { sketch: EntitySketch }) {
  const bounds = entitySketchBounds(sketch);
  const margin = Math.max(8, Math.max(bounds.width, bounds.depth) * 0.12);
  const view = {
    x: bounds.minX - margin,
    y: bounds.minY - margin,
    width: Math.max(40, bounds.width + margin * 2),
    height: Math.max(30, bounds.depth + margin * 2),
  };
  const project = ([x, y]: [number, number]): [number, number] => [x, -y];

  const catmullRom = (points: [number, number][]): string => {
    const projected = points.map(project);
    if (projected.length < 2) return "";
    if (projected.length === 2) return `M${projected[0][0]} ${projected[0][1]}L${projected[1][0]} ${projected[1][1]}`;
    let path = `M${projected[0][0]} ${projected[0][1]}`;
    for (let index = 0; index < projected.length - 1; index += 1) {
      const p0 = projected[Math.max(0, index - 1)];
      const p1 = projected[index];
      const p2 = projected[index + 1];
      const p3 = projected[Math.min(projected.length - 1, index + 2)];
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      path += `C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p2[0]} ${p2[1]}`;
    }
    return path;
  };

  return (
    <div className="entity-preview">
      <svg viewBox={`${view.x} ${-view.y - view.height} ${view.width} ${view.height}`} role="img" aria-label="Line, arc, spline and circle sketch preview">
        <defs>
          <pattern id="entity-preview-grid" width={view.width / 12} height={view.width / 12} patternUnits="userSpaceOnUse">
            <path
              d={`M ${view.width / 12} 0 H 0 V ${view.width / 12}`}
              fill="none"
              stroke="rgba(139,144,132,.2)"
              strokeWidth={view.width / 900}
            />
          </pattern>
        </defs>
        <rect
          x={view.x}
          y={-view.y - view.height}
          width={view.width}
          height={view.height}
          fill="url(#entity-preview-grid)"
        />
        {sketch.loops.map((loop, loopIndex) => {
          if (loop.segments.length === 1 && loop.segments[0].type === "circle") {
            const circle = loop.segments[0];
            const [cx, cy] = project(circle.center);
            return (
              <circle
                key={`loop-${loopIndex}`}
                cx={cx}
                cy={cy}
                r={circle.radius}
                className={
                  loop.role === "outer"
                    ? "entity-preview-outer"
                    : loop.role === "hole"
                      ? "entity-preview-hole"
                      : "entity-preview-construction"
                }
              />
            );
          }
          let path = "";
          for (const segment of loop.segments) {
            if (segment.type === "line") {
              const [x1, y1] = project(segment.start);
              const [x2, y2] = project(segment.end);
              path += `${path ? " L" : "M"}${x1} ${y1} L${x2} ${y2}`;
              continue;
            }
            if (segment.type === "spline") {
              path += `${path ? " " : ""}${catmullRom(segment.points)}`;
              continue;
            }
            if (segment.type === "arc") {
              const geometry = arcGeometry(segment);
              const [x1, y1] = project(segment.start);
              const [x2, y2] = project(segment.end);
              if (!geometry) {
                path += `${path ? " L" : "M"}${x1} ${y1} L${x2} ${y2}`;
                continue;
              }
              const largeArc = geometry.sweep > Math.PI ? 1 : 0;
              const sweep = geometry.clockwise ? 1 : 0;
              path += `${path ? " L" : "M"}${x1} ${y1} A${geometry.radius} ${geometry.radius} 0 ${largeArc} ${sweep} ${x2} ${y2}`;
            }
          }
          return (
            <path
              key={`loop-${loopIndex}`}
              d={loop.role === "construction" ? path : `${path} Z`}
              className={
                loop.role === "outer"
                  ? "entity-preview-outer"
                  : loop.role === "hole"
                    ? "entity-preview-hole"
                    : "entity-preview-construction"
              }
            />
          );
        })}
      </svg>
      <span className="mono">
        {sketch.loops.filter((loop) => loop.role === "outer").length} outer ·{" "}
        {sketch.loops.filter((loop) => loop.role === "hole").length} holes ·{" "}
        {sketch.loops.filter((loop) => loop.role === "construction").length} construction
      </span>
    </div>
  );
}
