"use client";

import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, useGLTF } from "@react-three/drei";
import { Box3, Matrix4, OrthographicCamera, Quaternion, Vector3, type Object3D } from "three";
import { kinematicFrame, type BrepViewerMotion } from "@/lib/brep/motion";
import {
  createPhysicsWorld,
  physicsPlacements,
  stepPhysics,
  type BrepPhysicsWorld,
} from "@/lib/brep/physics";
import {
  constrainedPlacements,
  createConstrainedWorld,
  disposeConstrainedWorld,
  stepConstrainedWorld,
  type BrepConstrainedWorld,
} from "@/lib/brep/constrained-physics";
import { extractBodyMeshes } from "@/lib/brep/body-hulls";
import { quatMultiply, quatRotate, type Quat } from "@/lib/brep/transform";
import { Icon } from "@/components/ui/Icon";
import type { AssemblyPlacement, MateAnchor } from "@/lib/brep/mates";

export type BrepPickMarker = {
  id: string;
  label: string;
  bodyId: string;
  kind: "face" | "edge";
  position: [number, number, number];
  direction?: [number, number, number];
  anchor: MateAnchor;
};

export type BrepPickState = {
  markers: BrepPickMarker[];
  loading?: boolean;
  onPick: (marker: BrepPickMarker) => void;
  onCancel: () => void;
};

class ViewerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="brep-viewer-error">
          <Icon name="warning" size={16} />
          <span>Could not load this GLB. Rebuild the B-Rep model.</span>
        </div>
      );
    }
    return this.props.children;
  }
}

function FitView({ box }: { box: Box3 }) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const controls = useThree((state) => state.controls) as
    | { target: Vector3; update: () => void }
    | null;

  useEffect(() => {
    if (!(camera instanceof OrthographicCamera)) return;
    const centre = box.getCenter(new Vector3());
    const span = box.getSize(new Vector3());
    const radius = Math.max(5, span.length() / 2);
    const aspect = size.width / Math.max(1, size.height);
    const fit = radius * 1.3;
    const halfHeight = Math.max(fit, fit / Math.max(0.15, aspect));
    const halfWidth = halfHeight * aspect;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.position.copy(centre).add(new Vector3(1, 0.82, 1).normalize().multiplyScalar(radius * 4));
    camera.lookAt(centre);
    camera.near = Math.max(0.1, radius * 0.001);
    camera.far = Math.max(20000, radius * 80);
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.copy(centre);
      controls.update();
    }
  }, [box, camera, controls, size.height, size.width]);

  return null;
}

function PickMarker({
  marker,
  size,
  onPick,
}: {
  marker: BrepPickMarker;
  size: number;
  onPick: (marker: BrepPickMarker) => void;
}) {
  const [hover, setHover] = useState(false);
  const color = marker.kind === "face" ? "#c8ff4a" : "#ffb347";
  return (
    <mesh
      position={marker.position}
      renderOrder={20}
      onClick={(event) => {
        event.stopPropagation();
        onPick(marker);
      }}
      onPointerOver={(event) => {
        event.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
    >
      <sphereGeometry args={[hover ? size * 1.7 : size, 14, 14]} />
      <meshStandardMaterial
        color={hover ? "#ffffff" : color}
        emissive={hover ? "#ffffff" : color}
        emissiveIntensity={hover ? 1.2 : 0.55}
        transparent
        opacity={0.95}
        depthTest={false}
      />
    </mesh>
  );
}

function PickMarkers({
  markers,
  size,
  onPick,
}: {
  markers: BrepPickMarker[];
  size: number;
  onPick: (marker: BrepPickMarker) => void;
}) {
  return (
    <group>
      {markers.map((marker) => (
        <PickMarker key={marker.id} marker={marker} size={size} onPick={onPick} />
      ))}
    </group>
  );
}

// Agentcad exports GLB with Y up: CAD (x, y, z) becomes GLB (x, z, -y), a -90° X rotation.
const CAD_TO_GLB = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const GLB_TO_CAD = new Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2);

type AnimatedNode = {
  id: string;
  node: Object3D;
  original: Matrix4;
  parentWorld: Matrix4;
  parentInverse: Matrix4;
};

function cadDeltaMatrix(
  current: { x: number; y: number; z: number; rotation: Quat },
  built: { x: number; y: number; z: number; rotation: Quat },
): Matrix4 {
  const inverse: Quat = [-built.rotation[0], -built.rotation[1], -built.rotation[2], built.rotation[3]];
  const rotation = quatMultiply(current.rotation, inverse);
  const rotatedBuilt = quatRotate(rotation, [built.x, built.y, built.z]);
  const delta: [number, number, number] = [
    current.x - rotatedBuilt[0],
    current.y - rotatedBuilt[1],
    current.z - rotatedBuilt[2],
  ];
  const glbPosition = new Vector3(delta[0], delta[2], -delta[1]);
  const glbRotation = CAD_TO_GLB.clone()
    .multiply(new Quaternion(rotation[0], rotation[1], rotation[2], rotation[3]))
    .multiply(GLB_TO_CAD);
  return new Matrix4().makeRotationFromQuaternion(glbRotation).setPosition(glbPosition);
}

export type BrepMotionStatus = {
  blocked: boolean;
  time: number;
  pairs: string[];
  swept: boolean;
};

function MotionNode({
  scene,
  motion,
  onStatus,
}: {
  scene: Object3D;
  motion: BrepViewerMotion;
  onStatus?: (status: BrepMotionStatus) => void;
}) {
  const nodes = useRef<AnimatedNode[]>([]);
  const last = useRef<Map<string, AssemblyPlacement> | null>(null);
  const lastTime = useRef<number | null>(null);
  const status = useRef<BrepMotionStatus | null>(null);
  const stopped = useRef(false);
  const blockedLatch = useRef(false);
  const physicsWorld = useRef<BrepPhysicsWorld | null>(null);
  const constrainedWorld = useRef<BrepConstrainedWorld | null>(null);
  const startedAt = useRef<number | null>(null);
  const built = useMemo(
    () => new Map(motion.built.map((entry) => [entry.id, entry.placement])),
    [motion.built],
  );

  useEffect(() => {
    scene.updateMatrixWorld(true);
    status.current = null;
    stopped.current = false;
    blockedLatch.current = false;
    startedAt.current = null;
    lastTime.current = null;
    physicsWorld.current = createPhysicsWorld(motion);
    if (motion.physics?.mode === "constrained") {
      const colliderPlacements = new Map(built);
      for (const body of motion.bodies) {
        if (!colliderPlacements.has(body.id)) {
          colliderPlacements.set(body.id, {
            x: body.x,
            y: body.y,
            z: body.z,
            rotation: [0, 0, 0, 1],
          });
        }
      }
      void createConstrainedWorld(
        motion,
        extractBodyMeshes(
          scene,
          motion.bodies.map((body) => body.id),
          colliderPlacements,
        ),
      )
        .then((world) => {
          constrainedWorld.current = world;
        })
        .catch((error) => console.error("Cadgo constrained physics failed", error));
    }
    last.current = new Map(
      [...built.entries()].map(([id, placement]) => [
        id,
        { ...placement, rotation: [...placement.rotation] as Quat },
      ]),
    );
    nodes.current = motion.bodies
      .map((body) => {
        const node = scene.getObjectByName(body.id);
        if (!node) return null;
        const parent = node.parent ?? scene;
        const parentWorld = parent.matrixWorld.clone();
        node.matrixAutoUpdate = false;
        return {
          id: body.id,
          node,
          original: node.matrix.clone(),
          parentWorld,
          parentInverse: parentWorld.clone().invert(),
        };
      })
      .filter((entry): entry is AnimatedNode => entry !== null);
    return () => {
      for (const entry of nodes.current) {
        entry.node.matrix.copy(entry.original);
        entry.node.matrixAutoUpdate = true;
        entry.node.matrixWorldNeedsUpdate = true;
      }
      nodes.current = [];
      disposeConstrainedWorld(constrainedWorld.current);
      constrainedWorld.current = null;
    };
  }, [built, motion.bodies, motion.physics, scene]);

  const applyPlacements = (placements: Map<string, AssemblyPlacement>) => {
    for (const entry of nodes.current) {
      const current = placements.get(entry.id);
      const start = built.get(entry.id);
      if (!current || !start) continue;
      const deltaMatrix = cadDeltaMatrix(current, start);
      const local = new Matrix4().multiplyMatrices(entry.parentWorld, entry.original);
      local.premultiply(deltaMatrix).premultiply(entry.parentInverse);
      entry.node.matrix.copy(local);
      entry.node.matrixWorldNeedsUpdate = true;
    }
  };

  useFrame(({ clock }, delta) => {
    if (!nodes.current.length) return;
    if (motion.physics?.mode === "constrained") {
      if (!constrainedWorld.current) return;
      stepConstrainedWorld(constrainedWorld.current, delta, motion);
      applyPlacements(constrainedPlacements(constrainedWorld.current));
      return;
    }
    if (blockedLatch.current) return;
    if (startedAt.current === null) startedAt.current = clock.getElapsedTime();
    const elapsed = clock.getElapsedTime() - startedAt.current;
    const frame = kinematicFrame(
      motion,
      elapsed,
      last.current ?? undefined,
      lastTime.current ?? undefined,
    );
    if (!frame) return;
    if (physicsWorld.current) {
      stepPhysics(physicsWorld.current, motion, last.current ?? frame.placements, Math.min(delta, 0.05));
    }
    if (
      !status.current ||
      status.current.blocked !== frame.blocked ||
      status.current.swept !== frame.swept
    ) {
      status.current = {
        blocked: frame.blocked,
        time: frame.time,
        pairs: frame.collisions.map((pair) => `${pair.a} ↔ ${pair.b}`),
        swept: frame.swept,
      };
      onStatus?.(status.current);
    }
    if (frame.blocked) {
      if (motion.collisionPolicy !== "ignore") blockedLatch.current = true;
      if (motion.collisionPolicy === "stop") stopped.current = true;
      return;
    }
    if (stopped.current) return;
    const placements = new Map(frame.placements);
    if (physicsWorld.current) {
      for (const [id, placement] of physicsPlacements(physicsWorld.current)) placements.set(id, placement);
    }
    last.current = frame.placements;
    lastTime.current = elapsed;
    applyPlacements(placements);
  });

  return null;
}

function Model({
  url,
  pick,
  motion,
  onMotionStatus,
}: {
  url: string;
  pick?: BrepPickState | null;
  motion?: BrepViewerMotion | null;
  onMotionStatus?: (status: BrepMotionStatus) => void;
}) {
  const gltf = useGLTF(url);
  const box = useMemo(() => new Box3().setFromObject(gltf.scene), [gltf.scene]);
  const markerSize = Math.max(0.5, box.getSize(new Vector3()).length() * 0.0065);
  return (
    <>
      <primitive object={gltf.scene} />
      <FitView box={box} />
      {pick ? <PickMarkers markers={pick.markers} size={markerSize} onPick={pick.onPick} /> : null}
      {motion ? <MotionNode scene={gltf.scene} motion={motion} onStatus={onMotionStatus} /> : null}
      <Grid
        position={[0, box.min.y - Math.max(0.2, box.getSize(new Vector3()).length() * 0.004), 0]}
        args={[400, 400]}
        cellSize={10}
        cellThickness={0.4}
        cellColor="#1d251d"
        sectionSize={50}
        sectionThickness={1}
        sectionColor="#2d3a2a"
        fadeDistance={650}
        fadeStrength={1}
        infiniteGrid
      />
    </>
  );
}

export function BrepViewer({
  url,
  version,
  pick,
  motion,
}: {
  url: string;
  version: string;
  pick?: BrepPickState | null;
  motion?: BrepViewerMotion | null;
}) {
  const [motionStatus, setMotionStatus] = useState<BrepMotionStatus | null>(null);
  useEffect(() => {
    setMotionStatus(null);
  }, [motion]);
  return (
    <ViewerBoundary key={version}>
      <Canvas
        shadows
        orthographic
        dpr={[1, 1.75]}
        gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
        camera={{ zoom: 1, position: [120, 100, 120], near: 0.5, far: 20000 }}
      >
        <color attach="background" args={["#08090c"]} />
        <ambientLight intensity={0.55} />
        <directionalLight
          position={[80, 120, 90]}
          intensity={1.8}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
        />
        <directionalLight position={[-100, -40, 60]} intensity={0.55} color="#a9c8ff" />
        <Suspense fallback={null}>
          <Model
            url={`${url}?v=${encodeURIComponent(version)}`}
            pick={pick}
            motion={motion}
            onMotionStatus={setMotionStatus}
          />
        </Suspense>
        <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
      </Canvas>
      <div className="brep-viewer-badge mono">B-REP · STEP · OPEN CASCADE</div>
      {motion ? <div className="brep-motion-badge mono">KINEMATIC · {motion.label}</div> : null}
      {motion && motionStatus?.blocked ? (
        <div className="brep-motion-blocked mono" role="status">
          MOTION REJECTED · {motionStatus.swept ? "swept collision" : "collision"} at{" "}
          {motionStatus.time.toFixed(1)} s
          {motionStatus.pairs.length ? ` · ${motionStatus.pairs.join(", ")}` : ""}
        </div>
      ) : null}
      {pick ? (
        <div className="brep-pick-panel" aria-label="B-Rep topology picker">
          <div className="brep-pick-head">
            <span className="eyebrow">Pick topology</span>
            <button className="brep-pick-cancel" onClick={pick.onCancel}>Cancel</button>
          </div>
          {pick.loading ? (
            <p className="brep-muted">Reading OpenCascade topology…</p>
          ) : (
            <>
              <p className="brep-muted">
                Click a marker in the model or a row. Green = face, orange = edge.
              </p>
              <div className="brep-pick-list">
                {pick.markers.map((marker) => (
                  <button
                    key={marker.id}
                    className={`brep-pick-row is-${marker.kind}`}
                    aria-label={`Pick ${marker.label} on ${marker.bodyId}`}
                    onClick={() => pick.onPick(marker)}
                  >
                    <span className="mono">{marker.label}</span>
                    <span className="mono">{marker.bodyId}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}
    </ViewerBoundary>
  );
}
