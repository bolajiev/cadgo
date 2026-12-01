import { describe, expect, it } from "vitest";
import { bodyFromValues } from "../lib/brep/mates";
import { bodyLocalTopology, pickableAnchors, topologyAnchorForEdge, topologyAnchorForFace } from "../lib/brep/topology";

describe("B-Rep topology anchors", () => {
  it("describes exact box faces, edges and bore topology", () => {
    const body = bodyFromValues("base", {
      shape: "box",
      width: 60,
      depth: 40,
      height: 10,
      bore: 12,
    })!;
    const topology = bodyLocalTopology(body);
    expect(topology.faces).toHaveLength(7);
    expect(topology.edges).toHaveLength(14);
    expect(topology.faces.find((face) => face.id === "top")?.point).toEqual([0, 0, 5]);
    expect(topology.faces.find((face) => face.id === "right")?.normal).toEqual([1, 0, 0]);
    expect(topology.faces.find((face) => face.id === "bore")).toMatchObject({
      kind: "cylinder",
      radius: 6,
      axis: [0, 0, 1],
    });
    expect(topology.edges.find((edge) => edge.id === "bore-top")).toMatchObject({
      kind: "circle",
      radius: 6,
      point: [0, 0, 5],
    });
  });

  it("describes cylinder faces and circular edges", () => {
    const body = bodyFromValues("boss", {
      shape: "cylinder",
      width: 16,
      depth: 16,
      height: 24,
    })!;
    const topology = bodyLocalTopology(body);
    expect(topology.faces.map((face) => face.id)).toEqual(["top", "bottom", "side"]);
    expect(topology.edges.map((edge) => edge.id)).toEqual(["top-edge", "bottom-edge"]);
    expect(topology.faces.find((face) => face.id === "side")?.radius).toBe(8);
    const bored = bodyFromValues("bored", { shape: "cylinder", width: 20, depth: 20, height: 30, bore: 8 })!;
    expect(bodyLocalTopology(bored).faces.some((face) => face.id === "bore")).toBe(true);
  });

  it("filters picks for plane and axis mates", () => {
    const body = bodyFromValues("plate", {
      shape: "box",
      width: 20,
      depth: 20,
      height: 10,
      bore: 6,
    })!;
    const topology = bodyLocalTopology(body);
    const planes = pickableAnchors(topology, "coincident");
    expect(planes.every((entry) => entry.anchor.face?.kind === "plane")).toBe(true);
    expect(planes).toHaveLength(6);
    const axes = pickableAnchors(topology, "concentric");
    expect(axes.some((entry) => entry.anchor.face?.kind === "cylinder")).toBe(true);
    expect(axes.some((entry) => entry.anchor.edge?.kind === "circle")).toBe(true);
    expect(axes.every((entry) => entry.anchor.face?.kind === "cylinder" || entry.anchor.edge)).toBe(true);
  });

  it("turns topology into mate anchors", () => {
    const body = bodyFromValues("plate", { shape: "box", width: 20, depth: 20, height: 10 })!;
    const topology = bodyLocalTopology(body);
    const face = topology.faces.find((entry) => entry.id === "right")!;
    const edge = topology.edges[0];
    expect(topologyAnchorForFace("plate", face)).toMatchObject({
      body: "plate",
      face: { id: "right", kind: "plane", normal: [1, 0, 0] },
    });
    expect(topologyAnchorForEdge("plate", edge)).toMatchObject({
      body: "plate",
      edge: { id: edge.id, kind: "line" },
    });
  });
});
