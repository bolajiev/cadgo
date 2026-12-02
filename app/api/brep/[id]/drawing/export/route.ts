import { requireSession } from "@/lib/auth/guard";
import { assetPath, brepEnabled, loadBrepProject, projectDirectory } from "@/lib/brep/storage";
import {
  activeDrawingSheet,
  defaultDrawing,
  drawingDriverValues,
  drawingProjectionSpecs,
  drawingSvg,
  layoutDrawing,
  layoutDrawingSheets,
  normalizeDrawing,
} from "@/lib/brep/drawing";
import { projectStepDrawing } from "@/lib/brep/drawing-server";
import { drawingPdf } from "@/lib/brep/drawing-pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "cadgo-drawing";
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  if (!brepEnabled()) {
    return Response.json(
      { error: "The B-Rep workbench is a private VPS feature and is not enabled here." },
      { status: 503 },
    );
  }
  const { id } = await context.params;
  const project = await loadBrepProject(id);
  if (!project) return Response.json({ error: "B-Rep project not found." }, { status: 404 });
  if (!project.latest) return Response.json({ error: "Build the B-Rep before exporting a drawing." }, { status: 409 });
  const step = assetPath(projectDirectory(id), project, "step");
  if (!step) return Response.json({ error: "The latest build has no STEP file." }, { status: 409 });
  const format = new URL(request.url).searchParams.get("format") ?? "svg";
  const requestedSheet = new URL(request.url).searchParams.get("sheet");
  if (format !== "svg" && format !== "pdf") {
    return Response.json({ error: "Drawing format must be svg or pdf." }, { status: 400 });
  }
  try {
    const drawing = normalizeDrawing(project.drawing) ?? defaultDrawing(project.name);
    const projections = await projectStepDrawing(step, drawingProjectionSpecs(drawing), request.signal);
    const driverValues = drawingDriverValues(drawing, project.features);
    const layouts = layoutDrawingSheets(drawing, projections, driverValues);
    const sheet = requestedSheet
      ? drawing.sheets.find((entry) => entry.id === requestedSheet) ??
        activeDrawingSheet(drawing)
      : activeDrawingSheet(drawing);
    const sheetSuffix = drawing.sheets.length > 1 ? `-${slug(sheet.number)}` : "";
    if (format === "svg") {
      const layout = layoutDrawing(drawing, projections, {
        sheetId: sheet.id,
        driverValues,
      });
      const name = `${slug(project.name)}${sheetSuffix}.svg`;
      return new Response(drawingSvg(layout), {
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const name = `${slug(project.name)}.pdf`;
    const pdf = await drawingPdf(layouts);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Could not export the drawing." },
      { status: 422 },
    );
  }
}
