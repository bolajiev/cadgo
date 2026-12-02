import { DrawingStudio } from "@/components/brep/DrawingStudio";

export const dynamic = "force-dynamic";

export default async function BrepDrawingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DrawingStudio id={id} />;
}
