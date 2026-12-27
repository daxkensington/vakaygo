import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { pilotRequest, registerInterest } from "@/server/phuket-interest";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  const url = new URL(request.url);
  // Next can canonicalize a loopback hostname to localhost. For a same-origin
  // browser POST also accept the exact host and port the browser requested.
  const host = request.headers.get("host");
  const sameHost = site === "same-origin" && host && origin === url.protocol + "//" + host;
  if (site === "cross-site" || (origin && origin !== url.origin && !sameHost)) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return NextResponse.json({ error: "JSON required" }, { status: 415 });
  }
  if (Number(request.headers.get("content-length")) > 8192) {
    return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }
  const form = pilotRequest.safeParse(await request.json().catch(() => null));
  if (!form.success) return NextResponse.json({ error: "Check the form and consent" }, { status: 400 });
  if (!form.data.website?.trim()) {
    try {
      await registerInterest(form.data);
    } catch {
      logger.error("Unable to save Phuket operator interest");
      return NextResponse.json({ error: "Please try again later" }, { status: 503 });
    }
  }
  return NextResponse.json({ success: true });
}
