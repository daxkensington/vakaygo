import { guideInput, operatorGuide } from "@/server/operator-guide";

const headers = { "Cache-Control": "private, no-store" };
const invalid = (status: number) => Response.json({ error: "invalid_request", engine: "guide" }, { status, headers });

export async function POST(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  // Accept Next's normalized localhost URL for same-origin loopback requests.
  const host = request.headers.get("host");
  const sameHost = site === "same-origin" && host && origin === url.protocol + "//" + host;
  if ((site && site !== "same-origin") || (origin ? origin !== url.origin && !sameHost : site !== "same-origin")) {
    return invalid(403);
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return invalid(415);
  if (Number(request.headers.get("content-length")) > 8192) return invalid(413);
  const form = guideInput.safeParse(await request.json().catch(() => null));
  if (!form.success) return invalid(400);
  const result = await operatorGuide(request, form.data);
  return Response.json(result, { headers, status: "error" in result ? 400 : 200 });
}
