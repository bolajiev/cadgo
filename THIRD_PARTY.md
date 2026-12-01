# Third-party notices

Cadgo is distributed under **GPL-3.0** because it includes the OpenSCAD WebAssembly build.

| Project | License | Use |
|---|---|---|
| [OpenSCAD](https://github.com/openscad/openscad) / [openscad-wasm](https://github.com/openscad/openscad-wasm) | GPL-2.0-or-later | local CAD kernel (WASM); distributed here as part of the GPL-3.0 combined work |
| [CADAM](https://github.com/Adam-CAD/CADAM) | GPL-3.0 | source of the vendored OpenSCAD WASM distribution/source offer |
| [manifold-3d](https://github.com/elalish/manifold) | Apache-2.0 | mesh CSG kernel for the mechanism lab |
| [onlineCAD](https://github.com/boraiks/onlineCAD) | MIT | constrained sketch editor starting point; fork at `bolajiev/onlineCAD` |
| [planegcs](https://github.com/Salusoft89/planegcs) / FreeCAD PlaneGCS | LGPL-2.0-or-later | 2D geometric constraint solver WASM; fork at `bolajiev/planegcs` |
| [three.js](https://threejs.org) | MIT | 3D rendering |
| [@react-three/fiber](https://github.com/pmndrs/react-three-fiber) | MIT | React renderer for three.js |
| [@react-three/drei](https://github.com/pmndrs/drei) | MIT | R3F helpers |
| [Next.js](https://nextjs.org) | MIT | application framework |
| [Zustand](https://github.com/pmndrs/zustand) | MIT | state |
| [Zod](https://zod.dev) | MIT | schema validation |
| [jsonrepair](https://github.com/josdejong/jsonrepair) | ISC | tolerant JSON parsing |
| [clsx](https://github.com/lukeed/clsx) | MIT | class-name utility |
| [react-markdown](https://github.com/remarkjs/react-markdown) | MIT | Markdown rendering in chat |
| [lz-string](https://github.com/pieroxy/lz-string) | MIT | share-link compression |
| [idb-keyval](https://github.com/jakearchibald/idb-keyval) | Apache-2.0 | local recent projects |
| [fflate](https://github.com/101arrowz/fflate) | MIT | SCAD ZIP bundle |
| [@vercel/blob](https://github.com/vercel/storage) | Apache-2.0 | optional large-share storage |
| [Vitest](https://vitest.dev) | MIT | unit/integration tests |
| [@playwright/test](https://playwright.dev) | Apache-2.0 | browser E2E tests |
| [Anatomy](https://github.com/wheresryan22/anatomy) | MIT | drafting/plate design language |
| [edge-tts](https://github.com/rany2/edge-tts) | LGPL-3.0 | guide-voice generation for the demo video; not part of the app |

The OpenSCAD WASM source offer is at `public/openscad/SOURCE-OFFER.txt`. The Manifold WASM binary is at `public/manifold.wasm`; its license is at https://github.com/elalish/manifold/blob/master/LICENSE. The planegcs WASM binary is at `public/vendor/planegcs/planegcs.wasm`; its LGPL license and fork provenance are in `public/vendor/planegcs/` and `docs/forks.md`.

The design compiler uses an OpenAI-compatible endpoint (OpenCode Go). Model availability and terms are governed by that provider. No model weights are redistributed.

All images in `public/examples`, `public/hero-lamp.png` and `docs/` are renders of Cadgo's own models.

**Demo media.** The FlexStand demo is a screen recording of Cadgo. Its background music was synthesized locally (no third-party track). Its guide voice was generated with `edge-tts` against Microsoft Edge's online neural TTS; voice output is subject to Microsoft's applicable service terms. No third-party footage, 3D models, textures or datasets are used.

## Licensing compliance note

Cadgo is distributed under GPL-3.0 because it includes the OpenSCAD WebAssembly build, which is GPL-2.0-or-later. The corresponding source offer is included at `public/openscad/SOURCE-OFFER.txt`.

Section 7.2.3 of the Victoria VR AI Builder Hackathon 2026 terms prohibits components with copyleft or share-alike obligations that could restrict the Organizer's proprietary software. This is a material submission risk, not a proven disqualification. The options are to keep the GPL-3.0 distribution, disclose it and ask the organizers for written confirmation, or isolate or replace the kernel with a permissively licensed geometry path. This note records the facts and options; it is not legal advice. See [docs/compliance.md](docs/compliance.md).
