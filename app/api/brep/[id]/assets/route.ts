import { requireSession, sameOrigin } from "@/lib/auth/guard";
import {
  BrepError,
  brepEnabled,
  listBrepAssets,
  loadBrepProject,
  MAX_ASSET_BYTES,
  saveBrepAsset,
} from "@/lib/brep/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  try {
    const assets = await listBrepAssets(id);
    return Response.json({ assets }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "Could not list CAD assets." }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!sameOrigin(request)) return Response.json({ error: "Cross-origin upload rejected." }, { status: 403 });
  if (!brepEnabled()) {
    return Response.json(
      { error: "The B-Rep workbench is a private VPS feature and is not enabled here." },
      { status: 503 },
    );
  }
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Upload a STEP or BREP file." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "Upload a STEP or BREP file." }, { status: 400 });
  if (file.size === 0 || file.size > MAX_ASSET_BYTES) {
    return Response.json({ error: "The CAD file must be between 1 byte and 50 MB." }, { status: 400 });
  }
  const extension = file.name.split(".").pop() ?? "";
  if (!["step", "stp", "brep"].includes(extension.toLowerCase())) {
    return Response.json({ error: "Only .step, .stp and .brep files can be uploaded." }, { status: 400 });
  }
  try {
    const asset = await saveBrepAsset(id, file.name, new Uint8Array(await file.arrayBuffer()));
    return Response.json(
      { asset, assets: await listBrepAssets(id) },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof BrepError) return Response.json({ error: error.message }, { status: error.status });
    console.error("B-Rep asset upload failed", error);
    return Response.json({ error: "Could not upload that CAD file." }, { status: 500 });
  }
}
