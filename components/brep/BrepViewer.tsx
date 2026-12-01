"use client";

import { Component, Suspense, useEffect, useMemo, type ReactNode } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Grid, OrbitControls, useGLTF } from "@react-three/drei";
import { Box3, OrthographicCamera, Vector3 } from "three";
import { Icon } from "@/components/ui/Icon";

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

function Model({ url }: { url: string }) {
  const gltf = useGLTF(url);
  const box = useMemo(() => new Box3().setFromObject(gltf.scene), [gltf.scene]);
  return (
    <>
      <primitive object={gltf.scene} />
      <FitView box={box} />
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

export function BrepViewer({ url, version }: { url: string; version: string }) {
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
          <Model url={`${url}?v=${encodeURIComponent(version)}`} />
        </Suspense>
        <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
      </Canvas>
      <div className="brep-viewer-badge mono">B-REP · STEP · OPEN CASCADE</div>
    </ViewerBoundary>
  );
}
