import { readFile } from "node:fs/promises";
import { requireSession } from "@/lib/auth/guard";
import { assemblyKinematics } from "@/lib/brep/kinematics";
import { assemblyUrdf } from "@/lib/brep/urdf";
import { assetPath, loadBrepProject, projectDirectory } from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  assembly: "application/step",
  glb: "model/gltf-binary",
  step: "application/step",
  stl: "model/stl",
  kinematics: "application/json",
  urdf: "application/xml",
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
  if (kind === "urdf") {
    const query = new URL(request.url).searchParams;
    const effortParam = query.get("effort");
    const velocityParam = query.get("velocity");
    const urdf = assemblyUrdf(project.features ?? null, {
      name: project.name,
      effort: effortParam === null ? undefined : Number(effortParam),
      velocity: velocityParam === null ? undefined : Number(velocityParam),
    });
    if (!urdf.ok) {
      return Response.json({ error: urdf.error }, { status: 400 });
    }
    return new Response(urdf.xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="${project.name.replace(/[^a-zA-Z0-9._-]+/g, "-")}.urdf"`,
        "Content-Length": String(Buffer.byteLength(urdf.xml)),
        "Cache-Control": "no-store",
        ...(urdf.warnings.length ? { "X-Cadgo-Warnings": urdf.warnings.join(" | ") } : {}),
      },
    });
  }
  const directory = projectDirectory(id);
  const file = assetPath(directory, project, kind);
  if (!file) return Response.json({ error: "Build the model first." }, { status: 404 });
  try {
    const data = await readFile(file);
    const safeName = project.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
    const filename = kind === "assembly" ? `${safeName}-assembly.step` : `${safeName}.${kind}`;
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": TYPES[kind],
        "Content-Disposition": `${kind === "glb" ? "inline" : "attachment"}; filename="${filename}"`,
        "Content-Length": String(data.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return Response.json({ error: "Asset not found." }, { status: 404 });
  }
}
