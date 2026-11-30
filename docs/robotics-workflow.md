# Cadgo for day-to-day robotics

**Short answer:** use Cadgo as a parametric **robot-parts workbench**, not as a replacement for a B-Rep CAD package. It is strongest at brackets, mounts, plates, linkages and quick assembly checks; use STL for printing, GLB for visualisation, and the new URDF bundle for ROS/Gazebo experiments. Do not expect STEP or tolerance stack-up.

## A workflow that fits the tool

1. **One project per robot or module.** Keep the gripper, arm and base as separate VPS projects so a change to one does not recompile the whole robot.
2. **Start from a robot lab when you can.** Concept labs → **2-link robot arm** gives you a base, an upper arm, a gripper, two limited revolute joints and two drivers. Use it as the pattern for a new arm or SCARA layout.
2. **Ask for named dimensions.** Example: "NEMA 17 mount, 42.3 mm pilot, 31 mm hole spacing, 3 mm plate, M3 clearance, 6 mm wall." Named parameters survive edits; a mesh does not.
3. **Use groups and joints for motion.** Put a servo horn and link in a group, add a revolute joint with limits, then drive it through the range before exporting. This catches interference earlier than a printed prototype.
4. **Print check before export.** The report gates STL export on watertightness, bed fit and overhang. Treat it as a first filter, not a slicer.
5. **Export the right format.**
   - **Part STLs** for the printer.
   - **Scene GLB with driver clips** for three.js, a browser demo, or a quick motion review.
   - **Robot URDF** for a ROS/Gazebo package: one link per part/group, one joint per assembly joint, per-link STL meshes, limits and axes.
   - **SCAD bundle** when you want to keep editing outside Cadgo.
6. **Save and back up.** The VPS project library is the working copy; the nightly archive is the safety net.

## Where Cadgo is genuinely useful

- Servo, stepper and bearing mounts with named hole patterns.
- Sensor brackets, camera mounts, standoffs and adapter plates.
- Linkages and simple mechanisms with joint limits and drivers.
- Quick concept scenes for a robot cell, conveyor or mobile base.
- Handing a GLB to a web/vision teammate without a CAD licence.

## Where it will disappoint

- No B-Rep, STEP import/export, GD&T or mating constraints.
- No tolerance stack-up, FEA or collision physics.
- URDF is a research preview: no inertial data, effort/velocity are `0`, link joints become fixed, and group links have no visual mesh. Add real actuator and inertial data before simulation.
- Organic surfaces and tight fits are approximations of a mesh kernel.
- The library is single-user; it is not a shared engineering vault.

## MCP control from OpenCode

The repo now includes a local MCP server (`mcp/server.ts`) that exposes the VPS project library as tools: create/read projects, add and edit parametric parts, set named parameters, place instances, add drivers and revolute/prismatic joints, pose a driver, audit source, and export SCAD/JSON. The browser still compiles geometry; MCP edits the document. The [MCP guide](mcp.md) covers registration and the tool list.

## Best next features, in order

1. **URDF refinements** — inertial blocks, actuator effort/velocity fields, SDF output, and a ROS 2 package layout with a `ros2_control` stub.
2. **Robotics starter pack** — NEMA 17 mount is in the benchbook; next add SG90/MG996 servo brackets, bearing/hub adapter, GT2 pulley and a generic M3/M4 fastener set.
3. **Fastener and servo dimension library** — researched hole patterns and clearance values, shown as named parameters instead of retyped numbers.
4. **Project thumbnails and duplicate** — useful once the library has more than a few projects.

Add STEP only if you actually need interoperability with mechanical engineers; it is a different kernel and a much larger project than another OpenSCAD feature.

## Sources

- URDF joint/link model: <https://docs.ros.org/en/rolling/Tutorials/Intermediate/URDF/URDF-Main.html>
- RepRap/OpenSCAD mesh-kernel limits: <https://openscad.org/documentation.html>
