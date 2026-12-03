# Real CAD — B-Rep workbench

Cadgo now has two modelling tracks:

1. **Assembly studio** — local OpenSCAD WASM for fast parametric parts, joints, scenes and URDF/GLB export.
2. **Real CAD workbench** — OpenCascade B-Rep via Python **build123d 0.10**, producing real **STEP** parts, with a constrained sketch editor, editable feature timeline, STEP import, named parameters, an AI feature/script assistant and a browser GLB viewer.

The B-Rep workbench is Cadgo’s own UI and pipeline on top of OpenCascade. The constrained sketch solver is forked from FreeCAD’s PlaneGCS through [planegcs](https://github.com/Salusoft89/planegcs); the sketch editor started from [onlineCAD](https://github.com/boraiks/onlineCAD). Both forks and licenses are recorded in [Forks and solver provenance](forks.md).

![Constrained sketch editor](ui/brep-sketch.jpg)

![Line and arc entity sketch](ui/brep-entities.jpg)

## Open it

`/projects` → **Real CAD** → **New B-Rep project**, or go directly to `/brep`.

A new project starts with an editable timeline:

```text
1. Constrained sketch  80 × 50 mm rectangle, H/V constraints, 80/50 mm driving lengths, extrude 6 mm
2. Chamfer             outer edges, 2 mm
3. Hole pattern        2 × 2 through-holes, ⌀4.5 mm, 8 mm inset
```

Select a feature, change its dimensions in the left panel and press **Apply & rebuild**. Reorder or delete features, add a constrained sketch, box, cylinder, holes, fillet or chamfer, and rebuild. Every numeric field becomes a named top-level build123d parameter; the generated Python is visible under **Generated build123d source**. **Edit as script instead** converts the project to the full script editor.

## Constrained sketch editor

Open the base sketch and press **Edit constrained profile**.

- Drag vertices on the sketch canvas with 0.5 mm snapping.
- Select an edge and apply **horizontal** or **vertical**, or leave it free.
- Enter a **driving length** for the selected edge. The solver re-solves the closed profile.
- Set a **corner arc radius** applied to every polygon vertex (0 for sharp corners).
- Add, edit and remove **circular hole loops** with X, Y and radius fields; holes are cut through the extrusion.
- **Split edge** adds a vertex; **Delete vertex** removes one (minimum three).
- Presets: rectangle, L-bracket, hexagon and rounded flange.
- Set the extrusion height and add/cut operation, then **Apply profile & rebuild**.

The outer profile is one closed polygon of straight segments, 3–64 vertices. The browser sends the solved points, uniform corner radius and circular hole loops to the VPS. build123d creates `Polyline` → `make_face`, applies `fillet` for the corner arcs, subtracts `Circle` loops and extrudes the faces; OpenCascade validates the solid. The solver is FreeCAD’s PlaneGCS compiled to WebAssembly (`@salusoft89/planegcs`), not a hand-rolled relaxation loop. Conflicting constraints (for example, two different lengths on opposite sides of a rectangle), oversized corner radii, holes outside the profile and overlapping holes are rejected before a build.

![Mobile constrained sketch](ui/brep-sketch-mobile.jpg)

## STEP import

![Imported STEP with an added hole feature](ui/brep-imported.jpg)

**Import STEP** on `/brep` accepts `.step`, `.stp` and `.brep` (up to 50 MB). The file is copied into the project as `baseline.step` and becomes an `import_base` feature. Add holes, pockets (box/cylinder cuts), fillets or chamfers after it and rebuild. The original STEP is preserved and remains the first feature. This is the path for an existing supplier/exported part that needs new mounting holes or edge treatment.

## Construction geometry and feature-level patterns

**Construction geometry** is a loop role in the line/arc/spline sketch:

- Choose **Construction** in the canvas tool bar, then draw a line, arc, spline or circle.
- Construction loops are solved by PlaneGCS with the profile and can carry the same constraints as outer/hole loops.
- Open construction lines/polylines and closed reference loops are allowed.
- They render dashed amber in the editor and preview, count in the sketch summary, and are excluded from extrusion, union and STEP output.
- They are 2D sketch references, not 3D datum planes or projected external edges.

![Construction circle solved with the sketch but excluded from the solid](ui/brep-construction.jpg)

**Feature-level patterns** are a separate `feature_pattern` timeline node:

- Choose an earlier box, cylinder, sketch/extrude, revolve or hole pattern as the **target feature**.
- The pattern repeats only that operation's geometry, not the current whole body.
- Linear copies use `spacing_x`/`spacing_y`; circular copies rotate about global Z by `angle`.
- `count` is the total including the original seed.
- The target's add/cut operation is inherited: a patterned cut makes repeated cuts, and a patterned add makes repeated material.
- The timeline target picker lists only compatible earlier operations. Body-level `Pattern` remains available when the whole accumulated body should repeat.

![Feature pattern targeting a seed hole operation](ui/brep-feature-pattern.jpg)

Browser verification used an 80 × 40 × 6 mm plate with an R15 construction circle and one ⌀6 seed cut. The feature pattern started at 3 total holes and was changed in the editor to 4 holes at 15 mm spacing:

```text
v3 · 80 × 40 × 6 mm
volume 18,521.416 mm³
10 faces · 1 solid · valid
4 × ⌀6 holes at x = -20, -5, 10, 25
```

The AI tool loop then changed the same pattern to 5 holes at 12 mm spacing while preserving the construction loop and seed cut:

```text
v4 · 80 × 40 × 6 mm
volume 18,351.770 mm³
11 faces · 1 solid · valid
5 × ⌀6 holes at x = -20, -8, 4, 16, 28
4 model turns · 3 tools · 39.6s · $0.002893
```

![Four feature-patterned holes built from one seed cut](ui/brep-feature-pattern-built.jpg)

## Mate limits, joint motion and kinematics export

- **Limits:** `distance`, `slider` and `revolute` mates accept optional `min`/`max` limits. Distance/slider limits are millimetres; revolute limits are degrees. The solver rejects a static value outside those bounds.
- **Slider mate:** locks two picked axes and sets the moving body's axial offset.
- **Revolute mate:** locks two picked axes, makes their anchor points coincident and sets the moving body's angle about the parent axis. The solver measures a body-fixed reference direction, so the angle is absolute and repeated projection passes converge instead of accumulating.
- **Drivers:** the mates feature stores `{"drivers":[{"mateIndex":0,"from":-45,"to":45,"period":8},{"mateIndex":1,"from":-60,"to":15,"period":5}],"playing":true}`. The legacy single `{mateIndex,from,to,period}` shape is still read. A viewer preview clamps each range to its mate limits.
- **Named body nodes:** pure body+mates timelines emit `show_object(placed_body, name="body-id")` for every body. Agentcad writes one GLB node per body while the STEP remains one compound of independent solids.
- **Viewer playback:** the React Three Fiber viewer solves all driven mates at each frame and applies the delta from the built pose to every named body node. Sliders translate and revolutes rotate; a chained child inherits its parent's motion through the mate graph. The transform is converted from CAD Z-up to the GLB's Y-up frame.
- **Joints export:** `GET /api/brep/<id>/asset/kinematics` returns `cadgo-kinematics/1` JSON with bodies, joint type, parent/child, parent-local origin, axis, value, limits, drivers, playback mode, built pose and the static-STEP contract.
- **URDF export:** `GET /api/brep/<id>/asset/urdf?effort=10&velocity=1` renders the same joint metadata as a ROS URDF tree in SI units (metres, radians). Moving child link frames sit at their joint hinges, visual/collision origins carry the body-centre offset, and bodies without a driving joint are connected with fixed joints. Every driving joint must have both min and max limits. `effort` and `velocity` default to 10 and 1 and can be overridden per download.
- **STEP:** motion is a viewer preview. The STEP is exported at the mate's static pose. To export another pose, change the mate offset/angle and rebuild.

### Slider verification

A 60 × 40 × 10 base with a ⌀12 bore and a ⌀10 × 40 pin. The AI tool loop changed the slider limits and motion:

```text
slider min/max:     -10 / 20 mm
static offset:       5 mm
motion:             -10 → 20 mm · period 6 s · playing
rebuild:            v4 · 60 × 40 × 40 mm · 10 faces · valid
AI run:             4 turns · 3 tools · 52.9 s · $0.001278
```

The browser showed the pin at different heights in successive frames; ImageMagick reported a **7,952-pixel** difference between the first two motion frames and **5,436 pixels** in the AI-updated v4 run. The static STEP download measured:

```text
ISO-10303-21
2 solids · 10 faces · 1 shell each · shell pass
volume 26,010.6193 mm³
pin bbox z [-15, 25] from offset 5 mm
```

![Slider limits and kinematic driver](ui/brep-kinematic.jpg)

![Pin at two positions in the B-Rep viewer](ui/brep-kinematic-motion.jpg)

### Revolute chain verification

A three-body chain used a 80 × 50 × 8 base, a 40 × 10 × 6 crank link and a 24 × 8 × 6 follower lever. Two revolute mates used the base's vertical corner edge, the link's root and tip edges and the lever's root edge as hinge axes. The AI tool loop changed both angles, limits and drivers and rebuilt v3:

```text
joint 1:  base → link   · 15°  · limits -45 … 45°
joint 2:  link → lever  · -30° · limits -60 … 60°
drivers:  joint 1 -45 → 45° / 8 s · joint 2 -60 → 15° / 5 s · playing
rebuild:  v3 · 141.3016 × 77.7394 × 20 mm · 18 faces · 3 solids · valid
AI run:   4 turns · 3 tools · 42.1 s · $0.001662
```

The browser auto-played both joints. ImageMagick measured **6,045 pixels** between the first two frames and **11,264 pixels** between the next pair. The Joints download reported both revolute joints, their parent/child links, `[0,0,1]` axes, degree limits and both drivers. The static STEP download measured:

```text
ISO-10303-21
3 solids · 18 faces · volume 35,552 mm³
shell pass · valid
54,638 bytes
```

![Two revolute joints with angular limits and two drivers](ui/brep-revolute.jpg)

![Crank link and follower lever at two animated poses](ui/brep-revolute-motion.jpg)

### URDF validation

The same revolute-chain project exports a 1,772-byte URDF tree. The joint frames are expressed in metres and radians, the child link frames sit on the hinges, and the visual origins place each body centre back at its solved position. Actuator effort/velocity default to `10` / `1`.

```xml
<robot name="Revolute chain demo">
  <link name="base"> … <box size="0.08 0.05 0.008"/> … </link>
  <link name="link"> … <box size="0.04 0.01 0.006"/> … </link>
  <link name="lever"> … <box size="0.024 0.008 0.006"/> … </link>
  <joint name="joint-1-revolute" type="revolute">
    <parent link="base"/>
    <child link="link"/>
    <origin xyz="0.04 0.025 0.004" rpy="0 0 0"/>
    <axis xyz="0 0 1"/>
    <limit lower="-0.785398" upper="0.785398" effort="10" velocity="1"/>
  </joint>
  <joint name="joint-2-revolute" type="revolute">
    <parent link="link"/>
    <child link="lever"/>
    <origin xyz="0.04 0.01 0.006" rpy="0 0 0"/>
    <axis xyz="0 0 1"/>
    <limit lower="-1.047198" upper="1.047198" effort="10" velocity="1"/>
  </joint>
</robot>
```

The canonical `urdfdom` validator accepts the live download:

```text
$ check_urdf revolute-live.urdf
robot name is: Revolute chain demo
---------- Successfully Parsed XML ---------------
root Link: base has 1 child(ren)
    child(1):  link
        child(1):  lever
```

The URDF forward kinematics at the saved `15°` / `-30°` joint values reproduce the solver's built body centres exactly (to test tolerance): link `58.024, 35.006, 7 mm` and lever `88.675, 45.770, 13 mm`. The unit tests also check the prismatic path, metre conversion, required limits and the `check_urdf` result.

![URDF and Joints exports in the B-Rep workbench](ui/brep-urdf.jpg)

## Keyframed motion and collision rejection

- **Keyframe config:** the mates feature's `motion` value can store `duration`, `loop`, `collisionPolicy` and up to 16 keyframes: `{"keyframes":[{"time":0,"values":[{"mateIndex":0,"value":90}]}],"duration":8,"loop":false,"collisionPolicy":"reject","playing":true}`.
- **Interpolation:** keyframe times must be strictly increasing. Values are clamped to each mate's limits, interpolated with smoothstep between the neighbouring frames, clamped at the ends, and wrapped when `loop` is true.
- **Playback clock:** each play start resets the keyframe clock to zero, so a non-looping timeline can be replayed. Pause unmounts the motion node; play remounts it.
- **Collision rejection:** every solved frame is checked with the oriented-bounding-box proxy against non-mated body pairs. Between display frames, a conservative swept AABB envelope unions the OBB corners at the interval endpoints and midpoint, so a fast body crossing a thin wall is caught even when both sampled poses are clear. `reject` holds and latches the last clear pose, `stop` freezes the run at the first collision, `ignore` previews through, and `replan` runs a joint-space waypoint search before playback. The viewer distinguishes `MOTION REJECTED · collision at …` from `… · swept collision at …`.
- **Rigid-body physics:** the motion config has two preview modes. `unmated` gives loose bodies box/cylinder mass, diagonal inertia, gravity, damping and OBB contacts while keyed bodies stay kinematic. `constrained` uses Rapier with body-local STEP triangle meshes, fixed internal-edge/merge-duplicate flags, solid mass properties, hard CCD for dynamic bodies, voxel convex decomposition for jointed bodies, collision-group mate exclusion where the 16-bit budget allows, joint-local collider trimming for larger assemblies, gravity, restitution and friction. It maps coincident, concentric, distance, frame, slider and revolute mates, applies slider/revolute limits, and motorizes revolute/prismatic joints with keyframe targets, stiffness, damping, a viscous friction term and a backlash deadband. The first body is fixed by default and mated bodies remain constrained while swinging and contacting.
- **Waypoint planner:** `planMotion` samples each blocked segment and inserts a midpoint whose animated joint values come from the mate limits and a two-joint candidate grid. Candidates are rejected if the new keyframe or either half-segment still collides. Up to four waypoints are inserted; on failure the original keyframes are kept and the viewer falls back to reject behaviour. This is joint-space rerouting, not mesh-accurate continuous path optimization.
- **Limits:** the swept check is a conservative AABB envelope around sampled OBBs. The constrained physics layer uses Rapier body-local triangle meshes, hard CCD for dynamic bodies, voxel convex decomposition, collision-group mate exclusion where the bit budget allows, and joint-local trimming for larger assemblies; jointed bodies without a collider mesh still use predictive soft CCD. It is not a manufacturing-exact continuous solver; coincident/frame mates are fixed joints, concentric is a generic axis joint, distance is a stiff spring, and joint bearing friction is approximated as motor damping, and soft bodies are not modelled. The exact OpenCascade interference report remains a static built-pose check.

### Keyframed collision verification

The demo uses a 40 × 40 × 8 mm base, a 60 × 10 × 6 mm arm and a 10 × 20 × 6 mm wall at x = 83 mm. The arm hinge is driven through three keyframes over 8 s:

```text
t = 0 s: 90°
t = 4 s: 45°
t = 8 s:  0°
policy: reject · loop: false
```

Swept verification uses a fast prismatic pin and a 0.05 mm wall at z = 50 mm. The pin travels 0 → 100 mm over 2 s; every sampled pose is clear, but the interval crossing the wall is not:

```text
duration:        2 s · loop: false · policy: reject
wall:            30 × 30 × 0.05 mm at z = 50
pin:             2 × 2 × 2 mm · slider 0 → 100 mm
discrete poses:  no collision at the sampled frames
swept check:     pin ↔ wall collision
viewer:          MOTION REJECTED · swept collision at 1.2 s
static B-Rep:    No body interference · 3 solids checked
```

Replanning verification uses a two-axis gantry: X travel 0 → 100 mm with the tool held at y = 20 mm, and a 6 × 8 mm post at (50, 20). The direct path collides; the planner inserts one midpoint at y = 8.9 mm:

```text
raw swept pairs:       tool ↔ post
planner:               1 waypoint · 15 candidates attempted
after:                 0 swept pairs
viewer badge:          KINEMATIC · 3 keyframes · 4 s · replanned 1 waypoint
viewer rejection:      none
static B-Rep:          No body interference · 4 solids checked
```

Physics verification adds an unmated 8 mm box above a keyframed arm/base assembly:

```text
dynamic bodies:       1 (ball)
mass:                 ~0.61 g from 512 mm³ × 1.2e-6 kg/mm³
gravity:              -9810 mm/s²
restitution/friction: 0.35 / 0.45
viewer badge:         KINEMATIC · 2 keyframes · 8 s · physics 1
behaviour:            ball falls, contacts the base, settles/bounces
static B-Rep:         No body interference · 3 solids checked
page errors:          0
```

![Unmated ball falls under gravity onto the keyframed assembly](ui/brep-physics.jpg)

Constrained physics verification uses a fixed base, a 60 × 10 × 6 mm link on a revolute Y-axis hinge, and a fixed 20 × 20 × 10 mm stop. The link starts horizontal, gravity swings it down, and the STEP-mesh triangle colliders make contact with the stop:

```text
mode:                 constrained
engine:               Rapier · CCD · 120 Hz substeps
colliders:            body-local STEP-derived GLB trimeshes
joint:                revolute · anchor error < 1 mm after 1 s
contact:              link rests on stop without sinking through
viewer badge:         KINEMATIC · 2 keyframes · 4 s · constrained physics
static B-Rep:         No body interference · 3 solids checked
page errors:          0
```

Tests also verify a faster-than-CCD-step body is stopped by a thin wall, a 14 mm bored STEP ring at 2 m/s is stopped by a 4 mm plate, and a heavy/light pair receives mass-weighted contact response.

![Mated link swings about its revolute joint and rests on the static stop](ui/brep-constrained-physics.jpg)

The non-convex check uses a fixed 30 × 30 × 10 mm STEP plate with a 14 mm through-bore and an unmated 6 mm ball above it. The ball falls through the bore rather than resting on a convex hull:

```text
mode:                 constrained · physics-only
plate collider:       STEP triangle mesh with through-bore
ball:                 dynamic · solid mass properties · hard CCD
viewer badge:         KINEMATIC · physics-only · constrained
static B-Rep:         No body interference · 3 solids checked
page errors:          0
```

All mate mapping and limits are unit-tested: coincident, concentric, distance, frame, slider and revolute. A −20°/+20° revolute limit holds after 2 s of gravity.

![Ball falls through the STEP-derived bore instead of a convex hull](ui/brep-nonconvex-contact.jpg)

Dynamic non-convex contact uses a 30 × 30 × 10 mm bored STEP ring (14 mm through-bore) above a fixed 50 × 50 × 4 mm plate. The STEP GLB bakes each body's built placement into its vertices, so collider extraction subtracts that placement and rotates the triangles into body-local space before creating the Rapier trimesh. Without that step the ring's collider was offset by +30 mm, which made the rendered body slide below the plate while the collider was still near it.

```text
fixture:               STEP-derived bored ring · 134 vertices · 124 triangles
ring:                  dynamic · 14 mm through-bore · body-local trimesh
plate:                 fixed · 4 mm thick · body-local trimesh
drop:                  193 mm · 2 m/s downward
substep:               1/120 s · 16.7 mm at 2 m/s · about 24.6 mm at impact
CCD:                   hard CCD on the unjointed ring
settled centre:        z = 7.001 mm · plate top 2 mm + half-height 5 mm
lateral drift:         < 0.2 mm
viewer badge:          KINEMATIC · physics-only · constrained
static B-Rep:          No body interference · 3 solids checked
page errors:           0
```

![Bored STEP ring settles on the plate after a fast drop](ui/brep-bored-ring-contact.jpg)

Rapier hard CCD on a jointed body freezes when the parts overlap at the hinge: CCD still sweeps into the mate even though joint contacts are disabled. The constrained world first gives every body a collision group. With up to 16 bodies it uses one bit per body and clears each body's mate bits from its filter; with more bodies it uses one bit per unique mate pair. Mated pairs are therefore invisible to both contacts and CCD, while non-mated bodies still collide.

When the 16-bit group budget is exhausted, jointed dynamic bodies are voxel-decomposed into convex boxes at `colliderVoxelMm` (default 2 mm), and boxes overlapping a mate are trimmed from the joint region. The resulting compound collider runs with hard CCD without pairwise group bits. An 18-body, 17-revolute-mate chain test tracks a 45° motor with hard CCD and no collision-group plan. Jointed bodies without a collider mesh still use predictive soft CCD.

Motorized tracking verification:

```text
revolute motor:       0° → 90° target · settled >65° · ≤90.5° · hard CCD
prismatic motor:      0 → 20 mm target · settled >14 mm
limits:               ±30° joint holds while target is 90°
backlash:             10° deadband · motor command ≤81° for a 90° target
friction:             configurable motor damping term
non-convex motor:     bored STEP ring link tracks >65° with hard CCD
mate exclusion:       base and ring overlap at the hinge without CCD freeze
large assembly:       18 bodies · 17 revolute mates · no collision-group plan
                      convex boxes 12 → 8 after joint trimming · hard CCD · 45° tracked
browser badge:        KINEMATIC · 3 keyframes · 4 s · constrained physics
static B-Rep:         No body interference · 3 solids checked
page errors:          0
```

![Motorized revolute link tracks keyframes and contacts the static stop](ui/brep-physics-motor.jpg)

The static built pose at 90° is valid and collision-free. During playback:

```text
built:            108 × 80 × 8 mm · 18 faces · valid
static clearance:  arm ↔ wall 53 mm
browser motion:    arm visibly moves between early and mid frames
collision:         blocked at 6.9–7.0 s · arm ↔ wall
early ↔ mid:       15,700 pixels different
blocked ↔ held:    0 pixels different
page errors:       0
```

The zero frame difference after the block shows the rejected pose is not applied; the viewer keeps the last clear arm pose while the badge reports the colliding pair.

![Keyframes, collision policy and blocked badge](ui/brep-keyframes.jpg)

![Arm moving toward the wall, then holding the last clear pose](ui/brep-keyframe-collision.jpg)

## Hierarchical subassemblies

- **Group features:** a `subassembly` feature declares `group_id` and `parent_id`. Ids must be unique, start with a letter and contain only letters, digits, `_` or `-`; parents must exist and the graph must be acyclic.
- **Body membership:** each `body` has an optional `group`, stored on the assembly body and written into generated source as a `group` value.
- **Nested mates:** each mate has an optional `group` scope. A scoped mate must contain at least one body in that group's subtree, so the incoming joint and internal joints of a subassembly can be scoped while a top-level loop-closing mate stays global.
- **Solver:** group scope does not split the physics. The whole body/mate graph is still solved together, so a mate can connect a child subassembly to a parent body without creating a separate coordinate system.
- **Nested STEP:** `scripts/brep_nested_step.py` rebuilds the flat solved solids inside an XCAF document. It writes a named root assembly, nested group labels and named body components with `STEPCAFControl_Writer`; `Assembly STEP` downloads that AP214 file.
- **Nested URDF:** the URDF export adds a group link for every subassembly, a fixed mount joint from the parent group link (or the root body for top-level groups), and hierarchical prefixes such as `arm__hand__palm`. Body joints keep their original kinematic transforms, so adding group markers does not change the robot tree. XML comments record the group path on links and joints.

### Two-level nested assembly verification

The demo is a four-body, three-revolute chain:

```text
root
  Arm          upper_arm (revolute from base)
    Hand       palm (revolute from upper_arm), finger (revolute from palm)
```

```text
build:            v2 · 141.7229 × 59.8481 × 8 mm · 24 faces · 4 solids
volume:           20,680 mm³ · valid
exact checks:     4 solids · 0 collisions
nested STEP:      70,403 bytes · 6 NEXT_ASSEMBLY_USAGE_OCCURRENCE
nested hierarchy: Nested robot arm demo → Arm → Hand → Palm, Finger
                  → Upper arm → Base
URDF:             3,265 bytes · check_urdf passes
URDF tree:        base
                    arm__upper_arm
                      arm__hand__palm
                        arm__hand__finger
                    group_arm
                      group_arm__hand
browser status:   "Nested assembly STEP · 2 subassemblies"
motion:           18,708-pixel maximum difference between sampled frames
```

The nested STEP is re-read with `STEPCAFControl_Reader` in the engine and by the test suite:

```text
Nested robot arm demo
  Arm
    Hand
      Palm
      Finger
    Upper arm
  Base
```

![Two-level Arm/Hand subassembly in the B-Rep workbench](ui/brep-subassembly.jpg)

![Mates scoped to the Arm and Hand subassemblies](ui/brep-subassembly-groups.jpg)

## Loop closure and exact interference

- **Cycle detection:** the mate graph is checked with union-find. Tree graphs keep the fast sequential projection; a cycle switches on the nonlinear refinement.
- **Global pose solve:** every non-fixed body contributes six variables (translation plus a local rotation vector). A Levenberg–Marquardt iteration minimises residuals for plane alignment and distance, concentric/slider/revolute axis alignment, revolute angle, and full 6-DoF frame orientation. Angular residuals are scaled to millimetres so one tolerance covers the whole system.
- **Free loop joints:** during playback, all non-driven revolute joints in a closed loop are treated as free. Their angle residual is dropped and their real solved angle is checked against the mate limits. This lets one driver move a one-DoF mechanism while the loop stays closed.
- **Continuity:** each animation frame is seeded from the previous solved pose, so the mechanism stays on the same assembly branch through the stroke.
- **Exact interference:** after a body+mates build, `scripts/brep_collisions.py` reads the solved STEP solids, computes `BRepExtrema_DistShapeShape` for every non-mated body pair, and uses `BRepAlgoAPI_Common` volume when the pair is within 0.01 mm. Mated pairs are excluded because hinge contact is intentional. The report is stored on the build and shown in the workbench.
- **Motion proxy:** the test suite and preview path also provide an oriented-bounding-box SAT check (`lib/brep/collision.ts`). It is conservative for cylinders and imported STEP bodies.
- **Source evidence:** generated scripts include a comment such as `# Assembly solve: global mode · 1 iteration(s) · max residual 0.0000222734 mm`.

### Four-bar verification

The demo uses a 100 × 4 × 6 mm ground link, a 30 × 8 × 6 mm crank, an 80 × 8 × 6 mm coupler and a 30 × 8 × 6 mm rocker. Four revolute joints use vertical edge anchors; the built angles are `60°`, `-57.431°`, `-82.819°` and `-80.25°`.

```text
solver:          global mode · 1 iteration · max residual 0.0000222734 mm
build:           v2 · 107.4064 × 35.5626 × 6 mm · 24 faces · 4 solids
volume:          9,120 mm³ · valid
exact pairs:     base↔coupler 19.9848 mm · crank↔rocker 72.6792 mm
interference:    0 collisions · 0 touching · 4 mated pairs ignored
proxy stroke:    20° → 100° · 0 collisions · worst clearance 4.377 mm
browser:         "No body interference · 4 solids checked"
                 "KINEMATIC · base→crank 20–100° · loop closure"
pixel diff:      31,510 between animation frames
```

A deliberate engine test places an unmated collider inside another body; the exact report returns a collision pair instead of a clear result.

![Four-bar loop with global closure and exact interference status](ui/brep-loop-closure.jpg)

![Four-bar linkage at two points in its 20–100° stroke](ui/brep-loop-motion.jpg)

## Drawing sheets

`/brep/<id>/drawing` is a multi-sheet vector drawing workspace for the latest built STEP:

- **Sheet sets:** up to eight A4 landscape, A4 portrait or A3 landscape sheets. Each sheet owns its title, number, scale, views and annotations; the stage tabs switch sheets without losing unsaved edits, and the PDF export writes one page per sheet at that sheet's own paper size.
- **True hidden-line projection:** a Python/OCP HLR pass extracts visible and hidden edges for **front**, **top**, **right**, section and auxiliary views. Detail views reuse the parent projection instead of running another kernel projection.
- **Section views:** choose an axis (X/Y/Z), offset and kept side. The kernel cuts each body with a tight half-space box, projects the cut assembly, and extracts the planar cut faces to generate scanline hatch segments. Section lines are not yet projected back onto the parent view.
- **Auxiliary views:** choose a custom view normal and in-plane X direction; the service orthogonalises the axes and runs the same HLR pipeline.
- **Detail views:** choose a parent view, crop centre, model-space radius and zoom. Polylines and hatch are clipped against the circle, scaled about the detail centre, and drawn inside a dashed detail border. The parent view receives a dashed crop circle and letter label; the detail carries `DETAIL A` and `SCALE 3:1` callouts.
- **Driving dimensions:** bind a view's width or height dimension to a named feature field. The drawing resolves that field live from `project.features`, and **Apply & rebuild** writes the edited value back into the feature timeline, runs OpenCascade, and reprojects the sheet. A stale binding is reported in the checks panel; an unbound view remains an annotation-only override.
- **Semantic GD&T:** feature control frames support position, flatness, straightness, perpendicularity, parallelism, angularity, circularity, cylindricity and profile. Tolerance cells carry RFS/MMC/LMC material-condition modifiers; datum references are separate structured cells with optional modifiers and resolve against datum feature symbols on the same sheet. The checks panel reports missing datum features, duplicate datum labels, broken detail parents, duplicate sheet numbers and stale dimension drivers.
- **Editable sheet:** title, drawing number, scale, view labels, visibility, hidden-line toggles, dimension visibility and offset. Views drag within the sheet frame.
- **SVG and PDF:** per-sheet self-contained vector SVG; multi-page PDF (`pdf-lib`) with each page sized to its sheet. Vector linework is used for GD&T symbols, so neither export depends on a symbol font.
- **API:** `GET/PUT /api/brep/<id>/drawing` loads/saves the sheet set and computes projections for every projection view across all sheets. `GET /api/brep/<id>/drawing/export?format=svg|pdf&sheet=<id>` downloads the active sheet as SVG or the complete set as PDF.

### Multi-sheet, detail and driving-dimension verification

The unit suite covers the sheet-set schema, legacy single-sheet migration, independent A4/A3 PDF page sizes, detail clipping and parent markers, semantic datum-resolution warnings, and driver resolution:

```text
tests/brep-drawing.test.ts: 10 passed
  legacy single sheet -> sheet set
  two sheets -> two PDF pages (A4 297x210, A3 420x297)
  detail crop -> all clipped points inside the circle
  datum reference C unresolved -> warning
  feature width 72 -> drawing dimension 72, not the stale 88 override
```

Browser verification used an 80 × 50 × 12 mm box project. The editor added a second sheet, switched it to A3, created a detail view of the front view at model centre `(40, 6)` with radius `8` and zoom `3`, added a position frame `Ø0.2 (M) | A(M)` linked to the detail, and added datum `A`. Saving and exporting produced:

```text
sheets:           2 (A4 landscape + A3 landscape)
detail:           DETAIL A · SCALE 3:1
SVG:              35,572 bytes · 26 projected edges · data-sheet-count="2"
PDF:              2 pages · 297 × 210 mm and 420 × 297 mm
page errors:      0
```

![Two sheets with an A3 detail view, datum and semantic feature control frame](ui/brep-drawing-sheets.jpg)

The front width dimension was then bound to `Drawing box · width`, changed from `80` to `95`, and applied:

```text
feature width:    80 -> 95
model metrics:    95 × 50 × 12 mm
drawing width:    95 (resolved from features)
driver:           feat-box / width
checks:           clean
```

![Driving width dimension after the OpenCascade rebuild](ui/brep-drawing-driver.jpg)

The earlier section and auxiliary verification remains:

```text
views:            front, top, right, SECTION A-A, AUXILIARY B
top dimensions:   150 × 60 (model bounds 141.7229 × 59.8481)
section:          Z = 0, kept positive side
section hatch:    44 scanline segments
section bounds:   141.7229 × 59.8481 mm
annotations:      position Ø0.2 | A B C, flatness 0.05,
                  datum A, datum B, note
```

![Swept collision rejection after a fast pin crossed a thin wall](ui/brep-swept-collision.jpg)

![Planned gantry detour with one inserted waypoint](ui/brep-motion-replan.jpg)

![Hat section, auxiliary view, dimensions and GD&T on an A4 sheet](ui/brep-drawing-section.jpg)

![Editable dimensions and GD&T annotation cards](ui/brep-drawing-gdt.jpg)

![Editable drawing sheet](ui/brep-drawing.jpg)

![Moved view with hidden lines enabled](ui/brep-drawing-edited.jpg)

The OpenCascade engine test also projects a 60 × 40 × 10 box and verifies the front/top/right bounds, SVG linework and a one-page PDF. The drawing layer is covered by `tests/brep-drawing.test.ts`; the OpenCascade HLR path by `tests/brep-engine.test.ts`.

## Assembly mates

![Multi-body assembly with four simultaneous coincident, concentric and distance mates](ui/brep-assembly-editor.jpg)

A multi-body assembly is a normal part of the feature timeline:

1. Add one **Assembly body** feature per part. A body can be a **Box**, a **Cylinder**, or an **imported STEP** part. Give it a short unique body id, dimensions and an initial X/Y/Z. For a cylinder, width is the diameter. For an imported part, choose **Imported STEP**, then **Upload** a `.step`, `.stp` or `.brep` file or pick an existing project asset. Uploaded files stay with the project. Width, depth and height are the declared anchor dimensions for the imported body.
2. Add one **Assembly mates** feature after all bodies. Add each mate and choose its two bodies and anchors:
   - **Concentric** aligns two axes. You can keep the named Z axis or press **Pick** and choose a measured cylindrical face or edge.
   - **Coincident faces** aligns two planar faces; choose the named faces or press **Pick** on each anchor.
   - **Face distance** is the same planar pair with a positive gap in millimetres.
   - **Coordinate frame · 6-DoF** aligns the full frame of two picked planar faces: origin, outward normal and in-plane secondary direction. Non-parallel faces are rotated into place, so this mate fixes all six degrees of freedom.
3. **Pick** opens real topology in the viewer. The server measures faces and edges from the actual STEP with `agentcad measure --features` and positions a marker at each face centroid or edge midpoint. Green markers are faces, orange markers are edges. The pick list is an accessible alternative to clicking the marker in the 3D view.
4. Press **Apply & rebuild**. The picked face/edge ID, local point, normal/axis and in-plane secondary direction are stored in the mates JSON. Every body placement carries a quaternion. Plane and axis mates rotate bodies until the picked normals/axes align, then translate them; 6-DoF frame mates align both frame directions and the origin. The server rejects a missing body, self-mate, oversized bore, bad anchor geometry or over-constrained combination. OpenCascade then validates every solid and writes one STEP compound with each body preserved as an independent solid. The generated source uses explicit `rotate(Axis.X/Y/Z, …)` calls followed by `translate(...)`, so the STEP keeps exact geometry and volume.

The first body is fixed. Every other body is moved by the solved mates; a body's initial X/Y/Z is its start position and its initial rotation is identity. A picked planar face stores a body-local point, outward normal and in-plane secondary direction; a cylindrical face stores an axis point, direction and radius; an edge stores a point and direction. The solver consumes those anchors directly, so a picked side face can drive an X-distance, a picked vertical edge can centre a boss, and a frame mate can stand a block on a face whose normal was perpendicular. Picked anchors are tied to the current body geometry; re-pick after changing a body's shape, dimensions or STEP file. The editor shows the generated build123d source, and the AI contract preserves picked anchors when it rewrites a timeline. For a quick base-and-pin pair, the older **Two-body assembly** preset remains available; it is not required for general assemblies.

![Real face and edge markers from OpenCascade topology](ui/brep-topology-picker.jpg)

![Picked-face assembly with a picked edge axis](ui/brep-picked-assembly.jpg)

![6-DoF frame picking with non-parallel planar faces](ui/brep-frame-picker.jpg)

![Block stood vertically and boss rotated horizontally by 6-DoF frame mates](ui/brep-frame-assembly.jpg)

![Per-body STEP upload and asset picker](ui/brep-upload-picker.jpg)

![Two uploaded STEP bodies placed on a base by four mates](ui/brep-uploaded-assembly.jpg)

![Three-body assembly with an imported STEP cap](ui/brep-assembly.jpg)

## Line / arc / spline / circle entity sketch

The **Line / arc / spline sketch** feature is a direct-manipulation entity canvas, not a polygon with a fillet parameter:

- **Line** tools: click points to draw and drag endpoint handles.
- **Three-point arcs**: click start, mid and end; drag any of the three handles.
- **Splines**: click 2–16 points and press **Finish spline**. Spline endpoints are wired into the loop; interior points are editable handles.
- **Circles**: click centre and edge; drag the centre or radius handle.
- Multiple **outer** loops are unioned; multiple **hole** loops are subtracted.
- Loop endpoints are wired with coincident constraints.
- **Tangent** constraints support line/arc, line/circle, arc/arc, circle/circle and circle/arc.
- **Equal** constraints support line lengths and arc/circle radii.
- **Per-corner radii** at selected segment starts, including different radii on different corners.
- **Angle** constraints between two lines and **point symmetry** about the sketch origin.
- **Horizontal**, **vertical**, **length** and **radius** dimensions are added from the selection panel.
- FreeCAD PlaneGCS solves the whole graph on the VPS before build123d emits STEP.

Open **Edit line / arc sketch** for the canvas, tool bar, per-corner radius field and constraint panel. The AI can author or rewrite the same loops and constraints; for example, a dog-bone request returns a capsule outer loop with two explicit semicircular arcs, a second circular outer lug and a circular hole. The browser test draws a capsule from scratch with line and three-point-arc tools, adds a circular hole, drags its centre, sets its radius and adds horizontal constraints before rebuilding. A second browser test creates a curved spline lever with two per-corner radii, a 90° angle and point symmetry, changes a corner radius from 8 to 10 mm and rebuilds a valid STEP.

## What is real

- **B-Rep kernel:** OpenCascade through build123d / OCP. Fillets, chamfers, booleans, exact cylindrical faces and STEP topology.
- **STEP output:** `ISO-10303-21` file per build, downloadable from the workbench.
- **Validation:** agentcad checks kernel validity, closed shells, manifold mesh, solid structure and advised face tolerances. The UI only says “valid B-Rep” when those checks pass.
- **Editable feature timeline:** constrained sketch, sketch/extrude (rectangle or circle), box, cylinder, shell, revolve, body pattern, feature-level pattern, through-hole pattern, fillet, chamfer and imported STEP base, with add/remove/reorder.
- **Constrained sketching:** FreeCAD PlaneGCS solver, draggable vertices, horizontal/vertical constraints, driving edge lengths, split/delete vertex, conflict detection and a solved polygon extruded to B-Rep.
- **Entity sketching:** line, three-point arc, spline and circle primitives; multiple outer/hole/**construction** loops; open construction lines or closed reference loops; per-corner radii; coincident, tangent, equal, radius, length, angle and point-symmetry constraints solved by PlaneGCS before STEP generation. Construction geometry is displayed dashed and excluded from the solid.
- **Named parameters:** the timeline generator emits top-level numeric assignments; script-mode projects still show a parameter panel that writes values back into the script.
- **Shell:** hollow the current body with a wall thickness and open top, bottom, both or a closed cavity.
- **Revolve:** revolve a rectangular XZ profile around Z with a configurable axis offset and angle.
- **Pattern:** repeat the current body linearly or circularly, then union the copies.
- **Multi-body assembly:** add named `body` features for boxes, cylinders or uploaded STEP parts, then one `mates` feature with any number of coincident, distance, concentric, slider, revolute and 6-DoF frame mates. The first body is fixed; the solver rotates and translates the others, rejects impossible or over-constrained combinations, and exports every body as an independent solid in one STEP compound. Distance/slider/revolute mates have optional min/max limits. Slider and revolute mates can be driven individually or together for a client-side kinematic preview; cyclic mate graphs are closed with a nonlinear pose solve, and non-driven loop joints are freed during playback. Bodies and mates can be scoped to nested subassembly groups; the build reports exact OpenCascade interference for non-mated bodies, writes a nested XCAF assembly STEP when groups exist, and exports the joint graph as `cadgo-kinematics/1` JSON or nested URDF. Pick planar faces, cylindrical faces or edges through the viewer; anchors store exact body-local topology and planar frames. Imported STEP bodies use declared width/depth/height as their anchor dimensions; the STEP file is uploaded per body and stored with the project.
- **Build history:** every successful build is stored with version, dimensions, volume, face/edge counts and timestamp.
- **Tool-using AI agent:** the model can call `read_state`, `inspect_assembly`, `inspect_body_topology`, `edit_features`, `edit_mates`, `edit_script` and `rebuild` in any order. It sees the current timeline and uses real OpenCascade measurements, not guessed numbers. It can iterate after invalid edits or failed builds. Every run has visible time, turn and cost budgets and a Stop control.

## Tool-using B-Rep agent

The `/api/brep/<id>/agent` route is a server-side model tool loop:

```text
read_state             current timeline, source, parameters, latest build, assets
inspect_assembly       measure latest STEP: validity, solids, shells, faces, edges, bboxes
inspect_body_topology  real local faces/edges, normals/axes, secondary frame directions
edit_features          complete new feature timeline, PlaneGCS solve + safety check, no build
edit_mates             complete mates array, body/anchor validation, no build
edit_script            complete build123d source, safety check, no build
rebuild                exact OpenCascade build with metrics/validation
```

The model chooses whether to inspect, edit, rebuild, ask the user or finish. There is no fixed inspect/build sequence. The server validates every edit and returns tool errors to the model, so it can revise its own attempt. It must call `rebuild` before claiming a model is valid.

**Budgets and interruption.** The panel exposes `maxSeconds`, `maxTurns` and `maxCostUsd`; `0` disables that budget. Defaults are 180 seconds, 12 model turns and $0.25, shown in the UI before the run. Usage is stored with the assistant message: elapsed time, turns, tool calls, prompt/completion tokens and provider list cost. **Stop** aborts the run, the model fetch and running `agentcad` subprocesses; the server persists the partial project and a `cancelled` assistant message.

### PostgreSQL project library

Project documents are canonical in PostgreSQL. Artifact bundles (STEP/GLB/STL, uploaded STEP assets, version directories) are stored as zip bundles in the same schema. The local `CADGO_BREP_DIR` is a node-local cache:

- `loadBrepProject` reads the DB document, materializes a newer artifact bundle when needed, and writes the current document into the local project directory.
- `saveBrepProject` writes the DB document and local cache; it does not upload the whole artifact bundle on every chat or drawing edit.
- Builds, asset uploads and forks call `persistProjectArtifacts` to upload the updated bundle and advance the local bundle revision marker.
- `listBrepProjects` reads summary metadata from `cadgo_brep_projects`, so browsing does not download every bundle.
- `forkBrepProject` loads/materializes the source, copies it, saves the fork document and uploads its bundle.
- `npm run migrate:brep` imports existing local projects into PostgreSQL.

```text
cadgo_brep_projects           project document jsonb + summary metadata
cadgo_brep_project_bundles    project id, revision, artifact zip
```

A second web host with an empty `CADGO_BREP_DIR` can list, load, edit, fork and rebuild projects from the database. The local directory is only a cache, not a shared source of truth.

```text
migration:            35 local projects imported into PostgreSQL
second-host process:  empty CADGO_BREP_DIR
  list:               35 projects
  load:               Constrained pendulum demo · v3
  STEP:               materialized under the second host cache
  fork:               created and deleted without touching the source
  rebuild:            v-next built on the second host · STEP synced back
```

The regression test `brep-project-store` performs the same browse, edit, fork and rebuild flow across two isolated roots against one PostgreSQL schema.

### PostgreSQL-backed multi-worker agent queue

The web process inserts each run into PostgreSQL and workers claim it with `FOR UPDATE SKIP LOCKED`; execution no longer starts in the Next request process. The same PostgreSQL database stores run records, append-only events, checkpoints, cancellation flags, worker locks and project bundles. Without `CADGO_QUEUE_DATABASE_URL`, the file queue and file run state under `CADGO_BREP_DIR` remain local fallbacks:

```text
POST /api/brep/<id>/agent/runs              create run, enqueue job; 202 with runId
GET  /api/brep/<id>/agent/runs              recent runs; stale workers are recovered
GET  /api/brep/<id>/agent/runs/<runId>      run state, worker lease, usage and summary
GET  /api/brep/<id>/agent/runs/<runId>/events?cursor=N
                                            SSE with token/model/tool replay
POST /api/brep/<id>/agent/runs/<runId>/cancel
                                            cross-process cancel flag + SIGTERM
```

Two bundles are built:

```text
.worker/brep-agent-queue-worker.mjs   long-lived queue daemon; claims jobs and spawns executors
.worker/brep-agent-worker.mjs         per-run executor; owns the run lease/events/checkpoint
```

The DB queue defaults to the `public` schema and can be isolated with `CADGO_QUEUE_SCHEMA`:

```text
cadgo_agent_jobs            run id, project id, status, host, attempt,
                           enqueued_at, claimed_at, lease_expires_at
cadgo_agent_hosts           host, pid, heartbeat_at
cadgo_agent_runs            run record jsonb, status, event count
cadgo_agent_events          run id, sequence, event jsonb
cadgo_agent_checkpoints     run id, checkpoint jsonb
cadgo_agent_cancels         run id, created_at
cadgo_agent_worker_locks    run id, lock jsonb, heartbeat_at
cadgo_brep_project_bundles  project id, revision, zip bundle
```

The schema is created on first use. Run state falls back to `CADGO_QUEUE_DATABASE_URL` when `CADGO_AGENT_STATE_DATABASE_URL` is unset. The file fallback still uses:

```text
<queue>/pending/<runId>.json        enqueued job
<queue>/processing/<runId>.json     claimed job with worker host
<queue>/hosts/<host>.json           queue-daemon heartbeat
```

Run files:

```text
agent-runs/<runId>.json            run status, attempt, worker pid/lease, usage, trace
agent-runs/<runId>.events.jsonl    append-only token/model/tool/usage/finish events
agent-runs/<runId>.checkpoint.json messages and counters after completed turns/tools
agent-runs/<runId>.worker.json     worker pid and heartbeat lease
agent-runs/<runId>.cancel          cross-process cancellation flag
agent-runs/<runId>.worker.log      worker stderr/stdout
```

- **Cross-host claims:** a DB queue daemon claims a job with `SELECT … FOR UPDATE SKIP LOCKED`, so only one host receives it even when many daemons poll at once. Host heartbeats and run leases include the hostname.
- **Leases and takeover:** the daemon refreshes the DB lease while the child starts, and the per-run worker refreshes it during model/tool work. A second host can claim a processing row once `lease_expires_at` passes. The takeover resumes from the latest checkpoint, or restarts the run request if the worker died mid-stream before a checkpoint. If the old worker’s DB heartbeat returns false, it aborts.
- **Queue daemons:** the persistent `cadgo-agent-queue.service` runs with concurrency 2 and `CADGO_AGENT_QUEUE_IDLE_MS=0`. A worker-only host uses `CADGO_AGENT_REMOTE=1` and an empty node-local `CADGO_AGENT_REMOTE_DIR`. If no local daemon heartbeat is present and autostart is enabled, the web process starts a 20-second idle queue daemon as a fallback. Set `CADGO_AGENT_QUEUE_AUTOSTART=off` to require external daemons.
- **Storage boundary:** project documents, artifact bundles, queue, leases, host heartbeats, run events/checkpoints, cancel flags and worker locks are in PostgreSQL. Every web/worker host keeps a node-local `CADGO_BREP_DIR` cache. A remote queue daemon sets `CADGO_AGENT_REMOTE=1`, downloads the project bundle into `CADGO_AGENT_REMOTE_DIR`, executes there, and uploads the final bundle before the run is marked done. No shared `CADGO_BREP_DIR` is required for browsing, editing, forking, rebuilding or agent execution. The file queue/run/project store remains for single-host/local use.
- **Token streaming:** the model request uses `stream: true`; SSE content deltas are batched into `token` events and appended to the run log. The browser appends them to a live assistant bubble with a cursor. Tool-call deltas are accumulated across chunks, executed, checkpointed and fed back into the next model turn.
- **Reconnect:** SSE frames carry sequence ids. `Last-Event-ID` or `cursor` replays only missed events; a page that returns to an active project run starts from cursor 0 and rebuilds the token text.
- **Cancellation:** cancellation writes `run.cancel` and sends `SIGTERM` to the worker, which aborts the model fetch and tool signal, then persists `run_finished` with status `cancelled`.
- **One active run per project:** a start checks persisted running records and returns 409 with the active run id.

Live browser proof on the keyframed demo:

```text
streaming:        live CADGO · STREAMING bubble, 463 characters captured
reconnect:        2,452 characters replayed after opening the project again
cancel:           1,337 characters streamed, then status=cancelled
worker takeover:  worker pid 882089 killed
                  takeover pid 882273 · attempt 2 · status=done
web restart:      cadgo.service restarted while worker 893210 was running
                  worker survived · attempt 1 · 107 events · status=done
queue run:        POST returned 202 with worker undefined
                  PostgreSQL claimed it · host vmi3567359
                  pid 1308370 · attempt 1 · done · "db queue final"
page errors:      0
```

The test suite runs two queue daemons under distinct host ids with separate node-local project roots against one PostgreSQL test schema, exercising row-level claims, project-bundle materialization, cancellation and cross-host takeover without a shared `CADGO_BREP_DIR`. A separate file-queue suite verifies the local fallback. The persistent production service is:

```ini
[Service]
WorkingDirectory=/root/cadgo
EnvironmentFile=/root/cadgo/.env.local
Environment=CADGO_AGENT_QUEUE_CONCURRENCY=2
Environment=CADGO_AGENT_QUEUE_IDLE_MS=0
ExecStart=/root/.nvm/versions/node/v24.21.0/bin/node /root/cadgo/.worker/brep-agent-queue-worker.mjs
Restart=always
```

The systemd unit uses `KillMode=process` so a web restart signals only the Next
process; detached workers remain in their own process group and keep writing
their run logs. A worker that dies is still recovered by the lease takeover.

Real API token proof (three-paragraph answer):

```text
token events:     7
text:             "Token streaming in a CAD assistant means..."
run:              done · 1 turn · 0 tools · 2.4s · $0.000061
```

Screenshots:

![Live token streaming into the assistant bubble](ui/brep-agent-token-stream.jpg)

![Run after a killed worker was taken over by attempt 2](ui/brep-agent-takeover.jpg)

![Cancelled streaming run with saved status](ui/brep-agent-cancel.jpg)

## Project forking

Every B-Rep project can be forked into an independent project directory:

```text
POST /api/brep/<id>/fork       body: { "name"?: "<fork name>" }
                              201: { project, copiedRuns, skippedRunningRuns }
```

The library card exposes a copy button on hover; the studio header exposes **Fork**. A fork gets a new `brep-xxxxxxxx` id and defaults to `"<source name> copy"`.

The server copies:

- `project.json` with features, source, parameters, latest build and build history, drawings, chat, mode and last error.
- Every build directory and relative STEP/GLB/STL reference, imported STEP bases and uploaded STEP assets.
- The `agentcad.json` manifest, updated to the fork id.
- Terminal agent runs: run record, append-only event log and any checkpoint, rewritten to the fork project id.
- A provenance assistant message in chat naming the source project and id.

It deliberately does **not** copy `agent-runs/<runId>.worker.json`, `.cancel` or `.worker.log`, and skips runs whose status is still `running`. A fork must never inherit a live lease or resume the same worker twice. Running source runs remain only on the source.

Browser and API verification used the 95 × 50 × 12 mm drawing demo:

```text
source:            brep-4dc71c83 · v3 · 95 × 50 × 12 mm · 2 sheets
fork:              brep-947a0e13 · v3 · 95 × 50 × 12 mm · 2 sheets
copied runs:       1 done run (projectId rewritten to the fork)
AI edit on fork:   width 95 -> 101 mm · v4 · 101 × 50 × 12 mm
                   done · 3 turns · 2 tools · $0.000575
original after:    v3 · 95 × 50 × 12 mm · 2 sheets unchanged
page errors:       0
```

![Forked project with copied model, drawing and completed agent history](ui/brep-fork.jpg)

![Fork after the AI changed only the fork width to 101 mm](ui/brep-fork-ai.jpg)

## Data and execution

Per project:

```text
.data/brep/<brep-id>/
  project.json          name, source, parameters, features, drawing, chat, latest, history
  agent-runs/           durable run records and append-only SSE event logs
                        forks copy terminal runs/events/checkpoints, not live leases
  agentcad.json         agentcad/build123d project manifest
  baseline.step         imported STEP base, when the project was imported
  uploaded-*.step       per-body STEP assets uploaded from the assembly editor
  model.py              the current generated or edited script
  vN_label/             STEP, GLB, STL, script and metrics per build
```

The API routes are under `/api/brep`, including `/api/brep/<id>/assets` for project STEP assets, `/api/brep/<id>/topology` for measured face/edge topology, `/api/brep/<id>/agent/runs` for streaming project runs and `/api/brep/<id>/drawing` for drawing sheets. Every one requires the private VPS session. The build route writes `model.py`, runs the local `agentcad` CLI in that project directory with:

```text
agentcad run model.py --export glb,stl --no-preview --no-diff --no-view --no-daemon
```

and parses the JSON report for STEP/GLB/STL paths, dimensions, volume, faces, edges, triangles and validation.

**Execution isolation:** each build is forced to the project directory with `--no-daemon`; this prevents the agentcad daemon from routing a build to a different project. A conservative source allowlist rejects `os`, `sys`, `subprocess`, file/network access, `open(`, `eval(`, `exec(`, dunder access and non-build123d imports. Builds have a configurable timeout. This is a private single-user VPS service, not a public code sandbox; do not expose it on the public internet or on Vercel.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `CADGO_BREP` | auto | `off` disables the workbench; auto is on outside Vercel |
| `CADGO_BREP_DIR` | `.data/brep` | node-local project and artifact cache |
| `CADGO_BREP_STORAGE` | auto | `postgres` forces the DB project library; `files` forces local files |
| `CADGO_AGENTCAD_BIN` | `/root/cad/.venv/bin/agentcad` | build123d/OpenCascade CLI |
| `CADGO_BREP_TIMEOUT_MS` | `120000` | hard build timeout |
| `CADGO_BREP_PYTHON` | `/root/cad/.venv/bin/python` | Python/OpenCascade interpreter for hidden-line drawing projection |
| `CADGO_AGENT_LEASE_MS` | `15000` | worker heartbeat lease and stale-lease takeover threshold |
| `CADGO_QUEUE_DATABASE_URL` | none | PostgreSQL URL for the queue, run state and project bundles; enables DB mode |
| `CADGO_AGENT_STATE_DATABASE_URL` | queue URL | optional separate URL for run records, events, checkpoints, locks and cancels |
| `CADGO_AGENT_STATE_SCHEMA` | queue schema | optional separate schema for run state |
| `CADGO_PROJECT_BUNDLE_STORAGE` | auto | force bundle sync on/off when using an external queue |
| `CADGO_AGENT_REMOTE` | off | queue daemon materializes bundles and runs from a node-local project root |
| `CADGO_AGENT_REMOTE_DIR` | OS temp | node-local project root for remote workers |
| `CADGO_QUEUE_SCHEMA` | `public` | PostgreSQL schema for queue tables |
| `CADGO_QUEUE_DATABASE_SSL` | off | set to `1` for managed PostgreSQL with TLS |
| `CADGO_AGENT_QUEUE_DIR` | `<CADGO_BREP_DIR>/.agent-queue` | file-queue fallback root when no DB URL is set |
| `CADGO_AGENT_QUEUE_HOST` | hostname | host label used in queue and run leases |
| `CADGO_AGENT_QUEUE_CONCURRENCY` | `2` | queue-daemon concurrent executor limit |
| `CADGO_AGENT_QUEUE_IDLE_MS` | `0` | daemon idle exit; `0` keeps it alive for systemd |
| `CADGO_AGENT_QUEUE_AUTOSTART` | on | start a local fallback daemon when no host heartbeat exists |
| `OPENCODE_GO_BASE_URL` | `https://opencode.ai/zen/go/v1` | OpenAI-compatible model endpoint |
| `OPENCODE_GO_API_KEY` | none | model API key inherited by detached workers |
| `OPENCODE_GO_DESIGN_MODEL` | `deepseek-v4.1-flash` | model id; no fallback |

The B-Rep workbench is disabled on Vercel because it needs a Python/OpenCascade runtime and server-side geometry execution.

## Limits

- The visual constrained sketch is one closed outer polygon of straight segments (3–64 vertices) plus circular holes. Corner arcs are a uniform radius at every vertex, not arbitrary arc entities. Use the line/arc entity sketch when explicit arcs or multiple outer loops are needed.
- The line/arc/spline entity sketch is a direct canvas with splines, per-corner radii, tangent/equal/radius/length/angle/point-symmetry constraints, open/closed construction geometry and multiple outer/hole loops. The entity sketch itself does not yet support projected/external geometry or 3D datum planes.
- The AI can rewrite the outer polygon, driving lengths, corner radius, circular holes, spline entities and the entity constraints, but it is still a language model: check the returned shape. The server rejects self-intersecting or conflicting profiles, oversized corner radii, per-corner radii at spline endpoints, holes outside the profile and overlapping holes rather than building stale points.
- The visual constrained sketch's constraint set is horizontal, vertical and per-edge driving length; the entity sketch adds tangent, equal, radius, angle and point-symmetry constraints. Point-on-line, projected edges and external references are not implemented yet.
- The simpler **Sketch & extrude** feature remains available for a dimensioned rectangle or circle.
- The timeline supports the listed feature kinds only. Anything outside them requires **Edit as script instead**.
- STEP import creates a preserved base solid. It does not reconstruct an editable feature tree from the imported model’s history.
- Drawing sheets include front/top/right HLR, axis-aligned half-space sections with hatch, arbitrary-direction auxiliary views, circular detail crops, multi-sheet A4/A3 sets, movable views, hidden-line toggles, editable annotation overrides, dimension drivers that rebuild named feature fields, and semantic GD&T feature control frames with material-condition modifiers and datum references. They do not yet draw section-line arrows on parent views, support non-axis-aligned section planes or arbitrary detail shapes, or run tolerance-aware manufacturing/stack-up checks. Datum resolution is a drawing consistency check, not a GD&T tolerance analysis. Assembly motion is a client-side preview of up to eight slider/revolute drivers or timed keyframes; the STEP is static at the mate pose and there is no exported animation or physics. Keyframe playback rejects colliding OBB-proxy frames by holding the last clear pose; it does not replan, and exact B-Rep interference is still checked only at the built pose. URDF export is a tree: loop-closing or redundant mates are omitted, bores are not subtracted from primitive visuals, imported STEP bodies use their declared bounds, and inertial/transmission/Gazebo tags are not generated. Tree mate graphs are solved by sequential projection; cyclic graphs use a local Levenberg–Marquardt refinement seeded by projection, so it finds the nearest assembly branch rather than a guaranteed global optimum. Loop playback infers free non-driven revolute joints; there is no explicit joint-coupling editor or multi-start solve. Exact interference is checked only at the built pose and excludes mated pairs; the motion preview uses OBB proxies (boxes for cylinders and imported STEP bodies) and does not perform collision avoidance. Subassemblies are scoped groups over one global solve, not independent solver islands or separate motion graphs. URDF has no native subassembly node, so group links are marker branches and body/joint names carry the hierarchy; nested STEP hierarchy is written through XCAF. 6-DoF frame spin comes from a deterministic secondary direction derived from the picked face bbox; circular edges from imported STEP files are not all selectable because their centre is not exposed. Picked anchors are not automatically revalidated when a body is reshaped; re-pick them after geometry changes. STEP assets are uploaded per body and remain project files; there is no external asset library. The assembly studio handles joints/URDF for the OpenSCAD track.
- The body-level `pattern` repeats the current whole body; the separate `feature_pattern` repeats a selected box/cylinder/sketch/revolve/hole operation. It cannot pattern shell, fillet, chamfer, imported STEP bases or another feature pattern. Circular feature patterns rotate about global Z, not a construction axis. Shell openings are selected by top/bottom axis, not an arbitrary face pick. The assembly solver places named bodies with one mates feature; distance/slider/revolute limits, multi-joint client-side playback, a kinematics JSON export and a URDF tree export exist, but there is no rotational-joint STEP animation, mesh-accurate URDF or sub-assembly graph.
- Project forks clone the full project directory, including build artifacts, so they duplicate disk usage; there is no deduplication, garbage collection, merge-back, cross-project ancestry graph or shared asset store. Terminal agent runs are copied with the fork id, while running runs and worker leases are intentionally skipped.
- Agent runs are project-scoped and execute through a shared-storage queue with file claims, host heartbeats, worker leases and append-only event logs. Model tokens stream over SSE; page reconnects replay from a cursor. A dead worker is reclaimed after its lease and taken over by another queue host, resuming from the latest checkpoint or the original request. This is not a database-backed distributed scheduler: it requires a shared filesystem for queue and project data, has no priority classes or dynamic autoscaling, keeps one run active per project, can repeat a tool call interrupted before checkpointing, and polls the event log at about 300 ms. Tool results and conversation are bounded by model context; very large STEP topology should be inspected with a limit.
- The loop is a single agent with B-Rep tools. It can inspect, edit, rebuild and validate, and runs execute through the shared queue with streamed tokens. It is not yet a multi-agent planner, a database-backed scheduler or an autoscaling worker pool.
- First build can take ~20–45 seconds on CPU; later builds are typically ~20 seconds.
- Server-side execution is intentionally private to this VPS.

## Next, in order

1. **Projected/external edges, 3D construction planes/axes and point-on-line/symmetry-axis constraints**.
2. **More feature kinds and pattern targets:** pocket, slot, counterbore, mirror, and feature patterns of shell/fillet/chamfer operations.
3. **Richer assembly mates:** manufacturing-exact continuous contact, bearing-grade friction/backlash models, arbitrary constraint sets, independent per-subassembly motion islands, multiple assembly branches and mesh-accurate URDF links with per-body STL/DAE assets, separate from the OpenSCAD URDF track.
4. **Distributed agent jobs:** a multi-host queue, shared storage, multi-agent planning and provider rate-limit handling beyond the single VPS.
5. **Production drawings:** section-line arrows and arbitrary section planes, arbitrary detail shapes, tolerance-aware manufacturing checks and multi-sheet revision tables.

## Sources

- SolidCraft (benchmark): <https://solidcraft.io/features> and <https://github.com/tangency-labs/solidcraft>
- onlineCAD (MIT sketch editor fork): <https://github.com/boraiks/onlineCAD>
- FreeCAD PlaneGCS / planegcs (LGPL solver): <https://github.com/Salusoft89/planegcs>
- Cadgo forks: <https://github.com/bolajiev/onlineCAD> and <https://github.com/bolajiev/planegcs>
- build123d: <https://build123d.readthedocs.io/>
- Open Cascade: <https://dev.opencascade.org/>
