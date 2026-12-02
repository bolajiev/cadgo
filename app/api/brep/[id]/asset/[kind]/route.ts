import { readFile } from "node:fs/promises";
import { requireSession } from "@/lib/auth/guard";
import { assemblyKinematics } from "@/lib/brep/kinematics";
import { assetPath, loadBrepProject, projectDirectory } from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  glb: "model/gltf-binary",
  step: "application/step",
  stl: "model/stl",
  kinematics: "application/json",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; kind: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id, kind } = await context.params;
  if (!(kind in TYPES)) return Response.json({ error: "Unknown asset." }, { status: 404 });
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  if (kind === "kinematics") {
    const kinematics = assemblyKinematics(project.features ?? null);
    if (!kinematics) {
      return Response.json(
        { error: "Add an assembly with slider or revolute mates to export joint metadata." },
        { status: 404 },
      );
    }
    const data = JSON.stringify(kinematics, null, 2);
    return new Response(data, {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="${project.name.replace(/[^a-zA-Z0-9._-]+/g, "-")}-kinematics.json"`,
        "Content-Length": String(Buffer.byteLength(data)),
        "Cache-Control": "no-store",
      },
    });
  }
  const directory = projectDirectory(id);
  const file = assetPath(directory, project, kind);
  if (!file) return Response.json({ error: "Build the model first." }, { status: 404 });
  try {
    const data = await readFile(file);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": TYPES[kind],
        "Content-Disposition": `${kind === "glb" ? "inline" : "attachment"}; filename="${project.name.replace(/[^a-zA-Z0-9._-]+/g, "-")}.${kind}"`,
        "Content-Length": String(data.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return Response.json({ error: "Asset not found." }, { status: 404 });
  }
}
