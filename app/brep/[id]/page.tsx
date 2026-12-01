import { BrepStudio } from "@/components/brep/BrepStudio";

export const dynamic = "force-dynamic";

export default async function BrepProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <BrepStudio id={id} />;
}
