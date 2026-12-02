import type { AssemblyBody, AssemblyMate, MateAnchor, Vec3 } from "./mates";

export type TopologyFace = {
  id: string;
  kind: "plane" | "cylinder";
  area: number;
  point: Vec3;
  normal?: Vec3;
  axis?: Vec3;
  secondary?: Vec3;
  radius?: number;
};

export type TopologyEdge = {
  id: string;
  kind: "line" | "circle";
  length: number;
  point: Vec3;
  direction: Vec3;
  radius?: number;
};

export type BodyTopology = {
  bodyId: string;
  shape: AssemblyBody["shape"];
  faces: TopologyFace[];
  edges: TopologyEdge[];
  truncated?: boolean;
};

export type TopologyResponse = {
  topologies: BodyTopology[];
  warnings: string[];
};

function boxEdges(width: number, depth: number, height: number): TopologyEdge[] {
  const xs = [-width / 2, width / 2];
  const ys = [-depth / 2, depth / 2];
  const zs = [-height / 2, height / 2];
  const edges: TopologyEdge[] = [];
  let index = 1;
  for (const z of zs) {
    for (const y of ys) {
      edges.push({
        id: `edge-${index++}`,
        kind: "line",
        length: width,
        point: [0, y, z],
        direction: [1, 0, 0],
      });
    }
    for (const x of xs) {
      edges.push({
        id: `edge-${index++}`,
        kind: "line",
        length: depth,
        point: [x, 0, z],
        direction: [0, 1, 0],
      });
    }
  }
  for (const x of xs) {
    for (const y of ys) {
      edges.push({
        id: `edge-${index++}`,
        kind: "line",
        length: height,
        point: [x, y, 0],
        direction: [0, 0, 1],
      });
    }
  }
  return edges;
}

/**
 * Exact local topology for the primitive body shapes. Coordinates match the
 * build123d body before its assembly translation.
 */
export function bodyLocalTopology(body: AssemblyBody): BodyTopology {
  if (body.shape === "cylinder") {
    const radius = body.width / 2;
    const faces: TopologyFace[] = [
      {
        id: "top",
        kind: "plane",
        area: Math.PI * radius * radius,
        point: [0, 0, body.height / 2],
        normal: [0, 0, 1],
      },
      {
        id: "bottom",
        kind: "plane",
        area: Math.PI * radius * radius,
        point: [0, 0, -body.height / 2],
        normal: [0, 0, -1],
      },
      {
        id: "side",
        kind: "cylinder",
        area: 2 * Math.PI * radius * body.height,
        point: [0, 0, 0],
        axis: [0, 0, 1],
        radius,
      },
    ];
    const edges: TopologyEdge[] = [
      {
        id: "top-edge",
        kind: "circle",
        length: 2 * Math.PI * radius,
        point: [0, 0, body.height / 2],
        direction: [0, 0, 1],
        radius,
      },
      {
        id: "bottom-edge",
        kind: "circle",
        length: 2 * Math.PI * radius,
        point: [0, 0, -body.height / 2],
        direction: [0, 0, 1],
        radius,
      },
    ];
    if (body.bore > 0) {
      const boreRadius = body.bore / 2;
      faces.push({
        id: "bore",
        kind: "cylinder",
        area: 2 * Math.PI * boreRadius * body.height,
        point: [0, 0, 0],
        axis: [0, 0, 1],
        radius: boreRadius,
      });
      edges.push(
        {
          id: "bore-top",
          kind: "circle",
          length: 2 * Math.PI * boreRadius,
          point: [0, 0, body.height / 2],
          direction: [0, 0, 1],
          radius: boreRadius,
        },
        {
          id: "bore-bottom",
          kind: "circle",
          length: 2 * Math.PI * boreRadius,
          point: [0, 0, -body.height / 2],
          direction: [0, 0, 1],
          radius: boreRadius,
        },
      );
    }
    return { bodyId: body.id, shape: body.shape, faces, edges };
  }

  const halfW = body.width / 2;
  const halfD = body.depth / 2;
  const halfH = body.height / 2;
  const faces: TopologyFace[] = [
    { id: "right", kind: "plane", area: body.depth * body.height, point: [halfW, 0, 0], normal: [1, 0, 0], secondary: [0, 1, 0] },
    { id: "left", kind: "plane", area: body.depth * body.height, point: [-halfW, 0, 0], normal: [-1, 0, 0], secondary: [0, 1, 0] },
    { id: "back", kind: "plane", area: body.width * body.height, point: [0, halfD, 0], normal: [0, 1, 0], secondary: [1, 0, 0] },
    { id: "front", kind: "plane", area: body.width * body.height, point: [0, -halfD, 0], normal: [0, -1, 0], secondary: [1, 0, 0] },
    { id: "top", kind: "plane", area: body.width * body.depth, point: [0, 0, halfH], normal: [0, 0, 1], secondary: [1, 0, 0] },
    { id: "bottom", kind: "plane", area: body.width * body.depth, point: [0, 0, -halfH], normal: [0, 0, -1], secondary: [1, 0, 0] },
  ];
  const edges = boxEdges(body.width, body.depth, body.height);
  if (body.bore > 0) {
    const radius = body.bore / 2;
    faces.push({
      id: "bore",
      kind: "cylinder",
      area: 2 * Math.PI * radius * body.height,
      point: [0, 0, 0],
      axis: [0, 0, 1],
      radius,
    });
    edges.push(
      {
        id: "bore-top",
        kind: "circle",
        length: 2 * Math.PI * radius,
        point: [0, 0, halfH],
        direction: [0, 0, 1],
        radius,
      },
      {
        id: "bore-bottom",
        kind: "circle",
        length: 2 * Math.PI * radius,
        point: [0, 0, -halfH],
        direction: [0, 0, 1],
        radius,
      },
    );
  }
  return { bodyId: body.id, shape: body.shape, faces, edges };
}

export function topologyAnchorForFace(bodyId: string, face: TopologyFace): MateAnchor {
  return {
    body: bodyId,
    face: {
      id: face.id,
      kind: face.kind,
      point: face.point,
      normal: face.normal,
      axis: face.axis,
      secondary: face.secondary,
      radius: face.radius,
    },
  };
}

export function topologyAnchorForEdge(bodyId: string, edge: TopologyEdge): MateAnchor {
  return {
    body: bodyId,
    edge: {
      id: edge.id,
      kind: edge.kind,
      point: edge.point,
      direction: edge.direction,
      radius: edge.radius,
    },
  };
}

export function pickableAnchors(
  topology: BodyTopology,
  mateType: AssemblyMate["type"],
): Array<{ kind: "face" | "edge"; label: string; anchor: MateAnchor }> {
  if (mateType === "concentric" || mateType === "slider" || mateType === "revolute") {
    return [
      ...topology.faces
        .filter((face) => face.kind === "cylinder")
        .map((face) => ({
          kind: "face" as const,
          label: `Face ${face.id} · ⌀${((face.radius ?? 0) * 2).toFixed(1)}`,
          anchor: topologyAnchorForFace(topology.bodyId, face),
        })),
      ...topology.edges.map((edge) => ({
        kind: "edge" as const,
        label: `Edge ${edge.id}${edge.radius ? ` · R${edge.radius}` : ""}`,
        anchor: topologyAnchorForEdge(topology.bodyId, edge),
      })),
    ];
  }
  return topology.faces
    .filter((face) => face.kind === "plane" && (mateType !== "frame" || Boolean(face.secondary)))
    .map((face) => ({
      kind: "face" as const,
      label: `Face ${face.id}`,
      anchor: topologyAnchorForFace(topology.bodyId, face),
    }));
}
