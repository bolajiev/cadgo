import { requireSession, sameOrigin } from "@/lib/auth/guard";
import { BrepError, brepEnabled, importBrepProject } from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BYTES = 50 * 1024 * 1024;

export async function POST(request: Request) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin upload rejected." }, { status: 403 });
  if (!brepEnabled()) {
    return Response.json(
      { error: "The B-Rep workbench is a private VPS feature and is not enabled here." },
      { status: 503 },
    );
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Upload a STEP or BREP file." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Upload a STEP or BREP file." }, { status: 400 });
  if (file.size === 0 || file.size > MAX_BYTES) {
    return Response.json({ error: "The CAD file must be between 1 byte and 50 MB." }, { status: 400 });
  }
  const extension = file.name.split(".").pop() ?? "";
  if (!["step", "stp", "brep"].includes(extension.toLowerCase())) {
    return Response.json({ error: "Only .step, .stp and .brep files can be imported." }, { status: 400 });
  }
  const name = String(form.get("name") ?? file.name.replace(/\.(step|stp|brep)$/i, "")).slice(0, 120);
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const project = await importBrepProject(name, data, extension);
    return Response.json({ project }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    console.error("B-Rep import failed", error);
    return Response.json({ error: "Could not import that CAD file." }, { status: 500 });
  }
}
