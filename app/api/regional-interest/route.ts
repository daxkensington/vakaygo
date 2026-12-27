import { regionalRequest, registerRegionalInterest } from "@/server/regional-interest";
import { logger } from "@/lib/logger";

function json(status: number) {
  return Response.json({ success: status === 200 }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const host = request.headers.get("host");
  const sameHost = site === "same-origin" && host && origin === url.protocol + "//" + host;
  if ((site && site !== "same-origin") || (origin ? origin !== url.origin && !sameHost : site !== "same-origin")) return json(403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return json(415);
  if (Number(request.headers.get("content-length")) > 8192) return json(413);
  const raw = await request.text().catch(() => "");
  if (new TextEncoder().encode(raw).length > 8192) return json(413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(400); }
  const form = regionalRequest.safeParse(body);
  if (!form.success) return json(400);
  if (!form.data.website?.trim()) {
    try { await registerRegionalInterest(form.data); }
    catch { logger.error("Unable to save regional operator registration"); return json(503); }
  }
  // Do not disclose whether the submitted email was already registered.
  return json(200);
}
