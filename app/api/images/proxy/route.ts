import { NextRequest, NextResponse } from "next/server";

import { logger } from "@/lib/logger";
export const runtime = "edge";

// Cap upstream response so a malicious link can't tie up the proxy.
const MAX_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_REDIRECTS = 2;

// Only the hotlink-blocked image CDNs getImageUrl() actually proxies.
// Legacy Google Places photo URLs are no longer proxied (see lib/image-utils.ts)
// and broad *.googleapis.com allowed arbitrary storage.googleapis.com buckets.
const ALLOWED_HOST_SUFFIXES = [
  "fbcdn.net",
  "fbsbx.com",
  "yelpcdn.com",
];

// Strictly raster image formats — never proxy image/svg+xml on the app origin
// because inline scripts in SVG would execute same-origin.
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

function isAllowedHost(host: string): boolean {
  return ALLOWED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

function validateProxyUrl(raw: string, base?: URL): URL | null {
  let parsed: URL;
  try {
    parsed = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (!isAllowedHost(parsed.hostname.toLowerCase())) return null;
  return parsed;
}

export async function GET(req: NextRequest) {
  const url = req.nextUrl.searchParams.get("url");
  if (!url) {
    return NextResponse.json({ error: "Missing url param" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  if (parsed.protocol !== "https:") {
    return NextResponse.json({ error: "Unsupported protocol" }, { status: 400 });
  }

  if (parsed.username || parsed.password || !isAllowedHost(parsed.hostname.toLowerCase())) {
    return NextResponse.json({ error: "Host not allowed" }, { status: 400 });
  }

  try {
    let currentUrl = parsed;
    let imageRes: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      imageRes = await fetch(currentUrl.toString(), {
        headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" },
        redirect: "manual",
      });

      if (imageRes.status >= 300 && imageRes.status < 400) {
        const location = imageRes.headers.get("Location");
        if (!location || hop === MAX_REDIRECTS) {
          return NextResponse.json({ error: "Redirect not allowed" }, { status: 502 });
        }
        const nextUrl = validateProxyUrl(location, currentUrl);
        if (!nextUrl) {
          return NextResponse.json({ error: "Redirect host not allowed" }, { status: 400 });
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    if (!imageRes || !imageRes.ok) {
      return NextResponse.json(
        { error: "Failed to fetch image", status: imageRes?.status ?? 502 },
        { status: 502 }
      );
    }

    const rawContentType = imageRes.headers.get("Content-Type") || "";
    const mimeType = rawContentType.split(";")[0].trim().toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(mimeType)) {
      return NextResponse.json({ error: "Unsupported image type" }, { status: 415 });
    }

    const declaredLen = parseInt(imageRes.headers.get("Content-Length") || "0", 10);
    if (declaredLen && declaredLen > MAX_BYTES) {
      return NextResponse.json({ error: "Image too large" }, { status: 413 });
    }

    const imageBuffer = await imageRes.arrayBuffer();
    if (imageBuffer.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: "Image too large" }, { status: 413 });
    }

    return new NextResponse(imageBuffer, {
      headers: {
        "Content-Type": mimeType,
        "Content-Disposition": "inline",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (error) {
    logger.error("Image proxy error", error);
    return NextResponse.json({ error: "Proxy fetch failed" }, { status: 502 });
  }
}
