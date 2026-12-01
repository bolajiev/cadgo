import { readFile } from "node:fs/promises";
import { requireSession } from "@/lib/auth/guard";
import { assetPath, loadBrepProject, projectDirectory } from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  glb: "model/gltf-binary",
  step: "application/step",
  stl: "model/stl",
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
