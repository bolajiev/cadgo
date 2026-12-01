# planegcs WASM

Cadgo uses the WebAssembly build of FreeCAD's PlaneGCS geometric constraint solver for constrained sketches.

- Upstream package: `@salusoft89/planegcs` 1.3.0
- Upstream repository: https://github.com/Salusoft89/planegcs
- Cadgo fork: https://github.com/bolajiev/planegcs
- License: LGPL-2.0-or-later, copied in `LICENSE`
- Runtime asset: `planegcs.wasm`

The sketch model, canvas, B-Rep extrusion, project storage and AI are Cadgo code. Cadgo calls the solver through its JavaScript wrapper and reads back the solved point coordinates. The fork exists to preserve the exact solver source and license provenance for this integration.
