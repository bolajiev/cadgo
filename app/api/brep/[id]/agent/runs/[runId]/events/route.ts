import { requireSession } from "@/lib/auth/guard";
import { getAgentRun } from "@/lib/brep/agent-runner";
import { readAgentEvents } from "@/lib/brep/agent-runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 3600;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; runId: string }> },
) {
  const denied = await requireSession(request);
  if (denied) return denied;
  const { id, runId } = await context.params;
  const run = await getAgentRun(id, runId);
  if (!run) return Response.json({ error: "Agent run not found." }, { status: 404 });

  const url = new URL(request.url);
  const requested = Number(request.headers.get("last-event-id") ?? url.searchParams.get("cursor") ?? "0");
  const startCursor = Number.isInteger(requested) && requested >= 0 ? requested : 0;
  const encoder = new TextEncoder();
  let closed = false;
  let lastSeq = startCursor;
  let lastPing = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const close = () => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // The client disconnected while the polling loop was between writes.
        }
      };
      const abort = () => close();
      request.signal.addEventListener("abort", abort, { once: true });
      try {
        while (!closed) {
          const events = await readAgentEvents(id, runId, lastSeq);
          for (const event of events) {
            lastSeq = event.seq;
            controller.enqueue(
              encoder.encode(`id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`),
            );
          }
          const current = await getAgentRun(id, runId);
          if (!current || current.status !== "running") {
            break;
          }
          if (Date.now() - lastPing > 10_000) {
            controller.enqueue(encoder.encode(": ping\n\n"));
            lastPing = Date.now();
          }
          await sleep(300);
        }
      } catch {
        // Client disconnects and closed streams are normal; the run is not tied to this connection.
      } finally {
        request.signal.removeEventListener("abort", abort);
        close();
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
