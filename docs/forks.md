# Forks and solver provenance

Cadgo forked two open-source CAD projects for the constrained sketch feature:

| Project | Fork | License | Role |
|---|---|---|---|
| [onlineCAD](https://github.com/boraiks/onlineCAD) | [bolajiev/onlineCAD](https://github.com/bolajiev/onlineCAD) | MIT | Sketch/constraint model and editor starting point |
| [planegcs](https://github.com/Salusoft89/planegcs) | [bolajiev/planegcs](https://github.com/bolajiev/planegcs) | LGPL-2.0-or-later | FreeCAD PlaneGCS numerical constraint solver, compiled to WASM |

The onlineCAD local relaxation loop was evaluated first. It converged on simple vertex drags but diverged when a skewed closed profile received multiple driving lengths, so it was not shipped as the solver. `lib/sketch/profile.ts` keeps the closed-polygon model, constraint vocabulary and length semantics; the numerical solve now runs through FreeCAD's PlaneGCS (`@salusoft89/planegcs`).

Cadgo owns the React sketch canvas, the feature-timeline integration, the B-Rep build123d extrusion and the AI feature editing. The AI can return new sketch points, constraints, driving lengths, corner arcs and circular holes, or full line/arc/spline/circle entity loops with tangent/equal/radius/angle/symmetry constraints; the server solves both sketch paths with PlaneGCS before any STEP build. Solver output is only solved sketch geometry; it never executes geometry.

The planegcs WASM binary and LGPL notice are in `public/vendor/planegcs/`.
