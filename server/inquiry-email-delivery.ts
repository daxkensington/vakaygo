import { logger } from "@/lib/logger";
import {
  AUTHORIZE_INQUIRY_EMAIL_SQL,
  FINISH_INQUIRY_EMAIL_SQL,
  HOLD_CHANGED_INQUIRY_EMAIL_SQL,
  HOLD_CONFLICTED_INQUIRY_EMAIL_SQL,
} from "@/lib/inquiry-automation-sql";
import type { EmailDeliveryOptions } from "@/server/mail-client";

type Query = (text: string, params: unknown[]) => Promise<unknown>;
type DeliveryKind = "answer" | "followup";

function hasRow(result: unknown) {
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] } | null)?.rows;
  return Array.isArray(rows) && rows.length > 0;
}

/** Record provider acceptance only for the lease that sent this exact message. */
export async function deliverClaimedInquiryEmail(
  query: Query,
  inquiryId: string,
  kind: DeliveryKind,
  leaseId: string,
  send: (options: EmailDeliveryOptions) => Promise<string | undefined>,
): Promise<boolean> {
  const identity = [inquiryId, kind, leaseId];
  try {
    const providerId = await send({
      idempotencyKey: `vakaygo/inquiry-email/v2/${kind}/${inquiryId.toLowerCase()}`,
      beforeSend: async payloadSha256 => {
        const params = [...identity, payloadSha256];
        if (hasRow(await query(AUTHORIZE_INQUIRY_EMAIL_SQL, params))) return;
        await query(HOLD_CHANGED_INQUIRY_EMAIL_SQL, params);
        throw new Error("INQUIRY_EMAIL_AUTHORIZATION_REFUSED");
      },
    });
    if (typeof providerId !== "string" || !/^[a-z0-9_-]{1,100}$/i.test(providerId)) {
      throw new Error("INQUIRY_EMAIL_ACCEPTANCE_MISSING");
    }
    return hasRow(await query(FINISH_INQUIRY_EMAIL_SQL, [...identity, providerId]));
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "invalid_idempotent_request") {
      await query(HOLD_CONFLICTED_INQUIRY_EMAIL_SQL, identity).catch(() => {});
    }
    // The lease remains held. Later attempts use the same Resend key and can
    // send only the exact same payload within the provider's dedupe window.
    logger.warn("Inquiry email acceptance not recorded", { kind });
    return false;
  }
}
