import { Resend } from "resend";
import { createHash } from "node:crypto";

let client: Resend | undefined;

/** Initialize only when sending; page and route discovery do not require email credentials. */
export function getMailClient() {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");
  return client ??= new Resend(apiKey);
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)")
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type EmailDeliveryOptions = {
  idempotencyKey: string;
  beforeSend: (payloadSha256: string) => Promise<void>;
};

export async function sendEmail(params: Parameters<Resend["emails"]["send"]>[0], delivery?: EmailDeliveryOptions) {
  const payload = { ...params } as Record<string, unknown>;
  if (typeof payload.html === "string" && !payload.text) {
    payload.text = htmlToPlainText(payload.html);
  }
  const request = payload as unknown as Parameters<Resend["emails"]["send"]>[0];
  const client = getMailClient();
  if (delivery) {
    await delivery.beforeSend(createHash("sha256").update(JSON.stringify(payload)).digest("hex"));
  }
  const result = delivery ? await client.emails.send(request, { idempotencyKey: delivery.idempotencyKey }) : await client.emails.send(request);
  if (result.error) {
    if (delivery) throw Object.assign(new Error("Inquiry email provider did not confirm acceptance"), { code: result.error.name });
    throw new Error(result.error.message);
  }
  return result;
}

