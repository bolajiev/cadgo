"use client";

import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, useGLTF } from "@react-three/drei";
import { Box3, OrthographicCamera, Vector3, type Object3D } from "three";
import type { BrepViewerMotion } from "@/lib/brep/motion";
import { Icon } from "@/components/ui/Icon";
import type { MateAnchor } from "@/lib/brep/mates";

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

function MotionNode({ scene, motion }: { scene: Object3D; motion: BrepViewerMotion }) {
  const nodeRef = useRef<Object3D | null>(null);
  const base = useRef(new Vector3());

  useEffect(() => {
    const node = scene.getObjectByName(motion.bodyId) ?? null;
    nodeRef.current = node;
    if (node) base.current.copy(node.position);
    return () => {
      if (node) node.position.copy(base.current);
    };
  }, [scene, motion.bodyId]);

  useFrame(({ clock }) => {
    const node = nodeRef.current;
    if (!node) return;
    const phase = (clock.getElapsedTime() / Math.max(0.1, motion.period)) * Math.PI * 2;
    const t = 0.5 - 0.5 * Math.cos(phase);
    const value = motion.from + (motion.to - motion.from) * t;
    const delta = value - motion.builtOffset;
    node.position.set(
      base.current.x + motion.axis[0] * delta,
      base.current.y + motion.axis[1] * delta,
      base.current.z + motion.axis[2] * delta,
    );
  });

  return null;
}

function Model({ url, pick, motion }: { url: string; pick?: BrepPickState | null; motion?: BrepViewerMotion | null }) {
  const gltf = useGLTF(url);
  const box = useMemo(() => new Box3().setFromObject(gltf.scene), [gltf.scene]);
  const markerSize = Math.max(0.5, box.getSize(new Vector3()).length() * 0.0065);
  return (
    <>
      <primitive object={gltf.scene} />
      <FitView box={box} />
      {pick ? <PickMarkers markers={pick.markers} size={markerSize} onPick={pick.onPick} /> : null}
      {motion ? <MotionNode scene={gltf.scene} motion={motion} /> : null}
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
          <Model url={`${url}?v=${encodeURIComponent(version)}`} pick={pick} motion={motion} />
        </Suspense>
        <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
      </Canvas>
      <div className="brep-viewer-badge mono">B-REP · STEP · OPEN CASCADE</div>
      {motion ? <div className="brep-motion-badge mono">KINEMATIC · {motion.label}</div> : null}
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
