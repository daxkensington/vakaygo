// Usage: node tests/sql/render-inquiry-automation.cjs | psql <isolated fixture URL> -v ON_ERROR_STOP=1
// Runs the exact statements of lib/inquiry-automation-sql.ts against a real
// PostgreSQL with every migration applied. Each one is PREPAREd without
// parameter types, so PostgreSQL infers them the way it does for the
// serverless driver. Everything is rolled back.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "lib/inquiry-automation-sql.ts"), "utf8");
if (/^\s*import\s/m.test(source)) throw new Error("lib/inquiry-automation-sql.ts must stay free of imports; review this harness.");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const loaded = { exports: {} };
new Function("exports", "module", compiled)(loaded.exports, loaded);
const S = loaded.exports;

const NAMES = {
  ISSUE_ANSWER_LINK_SQL: "issue_link", ANSWER_CONTEXT_SQL: "answer_context", RECORD_ANSWER_SQL: "record_answer",
  ALTERNATIVES_SQL: "alternatives", CLAIM_ANSWER_DELIVERY_SQL: "claim_delivery",
  AUTHORIZE_INQUIRY_EMAIL_SQL: "authorize_email", FINISH_INQUIRY_EMAIL_SQL: "finish_email",
  HOLD_CHANGED_INQUIRY_EMAIL_SQL: "hold_changed_email", HOLD_CONFLICTED_INQUIRY_EMAIL_SQL: "hold_conflicted_email",
  PENDING_ANSWER_DELIVERIES_SQL: "pending_deliveries", SMS_LOAD_SQL: "sms_load", SMS_FINISH_SQL: "sms_finish", SMS_CLAIM_SQL: "sms_claim",
  SMS_REQUEUE_SQL: "sms_requeue", SMS_RESERVE_PHONE_SQL: "reserve_phone", SMS_PHONE_SUPPRESSED_SQL: "phone_suppressed",
  SMS_RELEASE_PHONE_SQL: "release_phone", SMS_SUPPRESS_PHONE_SQL: "suppress_phone", SMS_SENT_PHONE_SQL: "sent_phone",
  NOTICE_EMAILED_SQL: "notice_emailed", SMS_QUEUE_SQL: "sms_queue", SMS_QUEUED_SQL: "sms_queued", SMS_EXPIRE_QUEUED_SQL: "expire_queued", SMS_RETRY_BLOCKED_SQL: "retry_blocked",
  SMS_COUNT_STALE_CLAIMS_SQL: "count_stale_sms_claims", SMS_MARK_STALE_UNCERTAIN_SQL: "mark_stale_sms_uncertain",
  FLAG_SQL: "flag", FOLLOWUP_DUE_SQL: "followup_due", FOLLOWUP_CLAIM_SQL: "followup_claim",
};
const statements = Object.keys(S).filter(key => key.endsWith("_SQL"));
const unknown = statements.filter(key => !NAMES[key]);
const missing = Object.keys(NAMES).filter(key => typeof S[key] !== "string");
if (unknown.length || missing.length) throw new Error(`Inquiry automation SQL changed; review this harness. New: ${unknown.join(", ") || "none"}. Gone: ${missing.join(", ") || "none"}.`);

const out = [];
const emit = text => out.push(text);
const lit = value => value === null ? "NULL" : `'${String(value).replace(/'/g, "''")}'`;
const run = (key, ...args) => emit(`EXECUTE ${NAMES[key]}${args.length ? `(${args.map(lit).join(",")})` : ""};`);
let tables = 0;
/** Runs a SELECT statement into a temporary table and returns the table's name. */
const rows = (key, ...args) => {
  const name = `ia_rows_${++tables}`;
  emit(`CREATE TEMP TABLE ${name} AS EXECUTE ${NAMES[key]}${args.length ? `(${args.map(lit).join(",")})` : ""};`);
  return name;
};
let checks = 0;
const must = (label, condition) => {
  checks++;
  if (label.includes("'")) throw new Error("Labels must not contain quotes.");
  emit(`DO $$ BEGIN IF NOT coalesce((${condition}), false) THEN RAISE EXCEPTION 'inquiry automation: ${label}'; END IF; END $$;`);
};
/** The statement must be refused by a constraint. */
const refused = (label, statement) => {
  checks++;
  emit(`DO $$ DECLARE denied boolean := false; BEGIN
  BEGIN ${statement}; EXCEPTION WHEN check_violation OR unique_violation THEN denied := true; END;
  IF NOT denied THEN RAISE EXCEPTION 'inquiry automation: ${label}'; END IF; END $$;`);
};

const island = 990001, otherIsland = 990002;
const owner = "a0000000-0000-4000-8000-000000000001", demo = "a0000000-0000-4000-8000-000000000002";
const listing = "b0000000-0000-4000-8000-000000000001";
const alt = n => `b0000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const q = n => `c0000000-0000-4000-8000-00000000000${n}`;
const hashA = "a".repeat(64), hashB = "b".repeat(64), hashOld = "c".repeat(64);
const phone = "17845550100";
const inquiry = id => `(SELECT row(i.*)::text FROM listing_inquiries i WHERE i.id='${id}')`;
const col = (id, column) => `(SELECT ${column} FROM listing_inquiries WHERE id='${id}')`;
const recipient = column => `(SELECT ${column} FROM inquiry_sms_recipients WHERE phone='${phone}')`;

emit("BEGIN;");
emit(`INSERT INTO islands(id,slug,name,country,is_active) VALUES(${island},'inquiry-auto-audit','Inquiry audit','Synthetic',true),(${otherIsland},'inquiry-auto-other','Inquiry other','Synthetic',true);`);
emit(`INSERT INTO users(id,email,role,email_verified) VALUES('${owner}','inquiry-auto-owner@audit.invalid','operator',true),('${demo}','inquiry-auto-demo@audit.invalid','operator',true);`);
emit(`INSERT INTO listings(id,operator_id,island_id,type,status,title,slug,type_data,avg_rating,review_count) VALUES
 ('${listing}','${owner}',${island},'transfer','active','Audit Taxi','ia-audit-taxi','{"phone":"+1 784 555 0100"}',4.00,3),
 ('${alt(1)}','${owner}',${island},'transfer','active','Alt best','ia-alt-best','{}',4.90,10),
 ('${alt(2)}','${owner}',${island},'transfer','active','Alt second','ia-alt-second','{}',4.50,40),
 ('${alt(3)}','${owner}',${island},'transfer','active','Alt unrated','ia-alt-unrated','{}',0.00,0),
 ('${alt(4)}','${owner}',${island},'transfer','active','Alt third','ia-alt-third','{}',4.10,5),
 ('${alt(5)}','${owner}',${island},'transfer','paused','Alt paused','ia-alt-paused','{}',5.00,9),
 ('${alt(6)}','${owner}',${island},'tour','active','Alt other type','ia-alt-tour','{}',5.00,9),
 ('${alt(7)}','${owner}',${otherIsland},'transfer','active','Alt other island','ia-alt-island','{}',5.00,9),
 ('${alt(8)}','${demo}',${island},'transfer','active','Alt demo operator','ia-alt-demo-operator','{}',5.00,9),
 ('${alt(9)}','${owner}',${island},'transfer','active','Alt demo flag','ia-alt-demo-flag','{"demo":"true"}',5.00,9);`);
// 1 open with a date; 2 two days without an answer; 3 half a day old with the date tomorrow;
// 4 half a day old with the date far off; 5 closed by the team; 6 too old; 7 for a date already past.
emit(`INSERT INTO listing_inquiries(id,listing_id,traveler_email,start_date,end_date,party_size,status,created_at) VALUES
 ('${q(1)}','${listing}','ia-traveler-1@audit.invalid',current_date+10,current_date+12,4,'new',now()),
 ('${q(2)}','${listing}','ia-traveler-2@audit.invalid',NULL,NULL,2,'new',now()-interval '3 days'),
 ('${q(3)}','${listing}','ia-traveler-3@audit.invalid',current_date+1,NULL,2,'reviewing',now()-interval '13 hours'),
 ('${q(4)}','${listing}','ia-traveler-4@audit.invalid',current_date+10,NULL,2,'new',now()-interval '13 hours'),
 ('${q(5)}','${listing}','ia-traveler-5@audit.invalid',NULL,NULL,2,'closed',now()-interval '3 days'),
 ('${q(6)}','${listing}','ia-traveler-6@audit.invalid',NULL,NULL,2,'new',now()-interval '40 days'),
 ('${q(7)}','${listing}','ia-traveler-7@audit.invalid',current_date-1,NULL,2,'new',now()-interval '3 days');`);

for (const key of Object.keys(NAMES)) emit(`PREPARE ${NAMES[key]} AS ${S[key]};`);

// ─── The migration itself ─────────────────────────────────────────
must("both kill switches are seeded on", `(SELECT count(*) FROM feature_flags WHERE key IN ('inquiry_sms_enabled','inquiry_followup_enabled') AND enabled AND rollout_percent=100)=2`);
must("traveler email control is unavailable or changes enabled behavior", `(SELECT enabled AND rollout_percent=100 FROM feature_flags WHERE key='inquiry_traveler_email_enabled')`);
let t = rows("FLAG_SQL", "inquiry_sms_enabled");
must("flag statement reads the kill switch", `(SELECT enabled FROM ${t})`);
t = rows("FLAG_SQL", "no_such_flag");
must("an unknown flag has no row", `(SELECT count(*) FROM ${t})=0`);
refused("a token hash that is not a SHA-256 was stored", `UPDATE listing_inquiries SET answer_token_hash='not-a-hash' WHERE id='${q(4)}'`);
refused("an answer outside yes or no was stored", `UPDATE listing_inquiries SET business_answer='maybe', business_answered_at=now() WHERE id='${q(4)}'`);
refused("an answer without its time was stored", `UPDATE listing_inquiries SET business_answer='available' WHERE id='${q(4)}'`);
refused("answer details over 600 characters were stored", `UPDATE listing_inquiries SET business_answer_details=repeat('x',601) WHERE id='${q(4)}'`);
refused("an unknown notice channel was stored", `UPDATE listing_inquiries SET business_notice_channel='fax' WHERE id='${q(4)}'`);
refused("a number that is not international digits was stored", `INSERT INTO inquiry_sms_recipients(phone) VALUES('+17845550100')`);
refused("a negative text count was stored", `INSERT INTO inquiry_sms_recipients(phone,sent_count) VALUES('17845550199',-1)`);

// ─── Answer link ──────────────────────────────────────────────────
run("ISSUE_ANSWER_LINK_SQL", q(1), hashA);
must("the token hash was not recorded", `${col(q(1), "answer_token_hash")}='${hashA}'`);
run("ISSUE_ANSWER_LINK_SQL", q(1), hashA);
run("ISSUE_ANSWER_LINK_SQL", q(1), hashB);
must("a second token replaced the first", `${col(q(1), "answer_token_hash")}='${hashA}'`);
for (const n of [5, 6, 7]) {
  run("ISSUE_ANSWER_LINK_SQL", q(n), hashB);
  must(`a link was issued for inquiry ${n}, which cannot be answered`, `${col(q(n), "answer_token_hash")} IS NULL`);
}
refused("two inquiries share one answer link", `UPDATE listing_inquiries SET answer_token_hash='${hashA}' WHERE id='${q(4)}'`);

t = rows("ANSWER_CONTEXT_SQL", hashA);
must("the answer page cannot find its inquiry", `(SELECT count(*) FROM ${t} WHERE id='${q(1)}' AND "listingId"='${listing}' AND "startDate"=(current_date+10)::text
  AND "endDate"=(current_date+12)::text AND "partySize"=4 AND "answer" IS NULL AND "answerable" AND title='Audit Taxi' AND "islandSlug"='inquiry-auto-audit')=1`);
must("the answer page reads something about the traveler", `(SELECT count(*) FROM information_schema.columns WHERE table_name='${t}'
  AND (column_name ILIKE '%traveler%' OR column_name ILIKE '%message%'))=0`);
t = rows("ANSWER_CONTEXT_SQL", hashB);
must("an unknown link found an inquiry", `(SELECT count(*) FROM ${t})=0`);

// ─── Recording the answer ─────────────────────────────────────────
emit(`UPDATE listing_inquiries SET answer_token_hash='${hashOld}' WHERE id='${q(6)}';`);
run("RECORD_ANSWER_SQL", hashOld, "available", "", "");
must("an expired inquiry was answered", `${col(q(6), "business_answered_at")} IS NULL AND ${col(q(6), "status")}='new'`);
t = rows("ANSWER_CONTEXT_SQL", hashOld);
must("an expired link is shown as answerable", `(SELECT NOT "answerable" FROM ${t})`);
run("RECORD_ANSWER_SQL", hashB, "available", "", "");
must("an unknown link recorded an answer", `(SELECT count(*) FROM listing_inquiries WHERE business_answered_at IS NOT NULL)=0`);
run("RECORD_ANSWER_SQL", hashA, "available", "$60 each way, it's fine", "+1 784 555 0100");
must("the answer was not recorded, or did not close the inquiry", `(SELECT count(*) FROM listing_inquiries WHERE id='${q(1)}' AND business_answer='available'
  AND business_answer_details='$60 each way, it''s fine' AND business_answer_contact='+1 784 555 0100' AND business_answered_at IS NOT NULL AND status='closed')=1`);
run("RECORD_ANSWER_SQL", hashA, "unavailable", "changed my mind", "");
must("a second answer replaced the first", `${col(q(1), "business_answer")}='available' AND ${col(q(1), "business_answer_details")} LIKE '$60%'`);
run("ISSUE_ANSWER_LINK_SQL", q(1), hashA);
t = rows("ANSWER_CONTEXT_SQL", hashA);
must("the recorded answer is not shown afterwards", `(SELECT "answer"='available' AND NOT "answerable" AND "contact"='+1 784 555 0100' FROM ${t})`);

// ─── Emailing the answer, once ────────────────────────────────────
const leaseA = "d0000000-0000-4000-8000-000000000001";
const leaseB = "d0000000-0000-4000-8000-000000000002";
const payload = "1".repeat(64);
const changedPayload = "2".repeat(64);
const email = (id, kind, field) => `(SELECT ${field} FROM inquiry_email_deliveries WHERE inquiry_id='${id}' AND kind='${kind}')`;

t = rows("PENDING_ANSWER_DELIVERIES_SQL");
must("a historical inquiry was eligible for automatic replay", `(SELECT count(*) FROM ${t})=0`);
run("CLAIM_ANSWER_DELIVERY_SQL", q(1), leaseA);
must("the direct answer route claimed a historical inquiry", `${email(q(1), "answer", "lease_id")} IS NULL`);
emit(`UPDATE listing_inquiries SET traveler_email_delivery_v2=true WHERE id IN ('${q(1)}','${q(2)}','${q(3)}');`);
t = rows("PENDING_ANSWER_DELIVERIES_SQL");
must("the recorded enrolled answer is not waiting to be emailed", `(SELECT array_agg(id::text) FROM ${t})=ARRAY['${q(1)}']`);
emit("UPDATE feature_flags SET enabled=false WHERE key='inquiry_traveler_email_enabled';");
run("CLAIM_ANSWER_DELIVERY_SQL", q(1), leaseA);
run("FOLLOWUP_CLAIM_SQL", q(2), leaseA);
must("a paused email path acquired a lease or touched a legacy claim marker", `${email(q(1), "answer", "lease_id")} IS NULL AND ${email(q(2), "followup", "lease_id")} IS NULL AND ${col(q(1), "traveler_answer_notified_at")} IS NULL AND ${col(q(2), "traveler_followup_at")} IS NULL`);
t = rows("PENDING_ANSWER_DELIVERIES_SQL");
must("a dry run stopped counting a due answer while paused", `(SELECT array_agg(id::text) FROM ${t})=ARRAY['${q(1)}']`);
emit("UPDATE feature_flags SET enabled=true WHERE key='inquiry_traveler_email_enabled';");
run("CLAIM_ANSWER_DELIVERY_SQL", q(2), leaseA);
must("an inquiry without an answer was claimed for delivery", `${col(q(2), "traveler_answer_notified_at")} IS NULL`);
run("CLAIM_ANSWER_DELIVERY_SQL", q(1), leaseA);
must("the delivery was not claimed or its old marker was cleared", `${email(q(1), "answer", "lease_id")}='${leaseA}' AND ${col(q(1), "traveler_answer_notified_at")} IS NOT NULL`);
run("CLAIM_ANSWER_DELIVERY_SQL", q(1), leaseB);
must("an active lease was superseded", `${email(q(1), "answer", "lease_id")}='${leaseA}'`);
t = rows("PENDING_ANSWER_DELIVERIES_SQL");
must("an active claim is still pending", `(SELECT count(*) FROM ${t})=0`);
emit("UPDATE feature_flags SET enabled=false WHERE key='inquiry_traveler_email_enabled';");
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(1), "answer", leaseA, payload);
must("an existing lease prepared a provider request while paused", `${email(q(1), "answer", "payload_sha256")} IS NULL AND ${email(q(1), "answer", "lease_id")}='${leaseA}'`);
emit("UPDATE feature_flags SET enabled=true WHERE key='inquiry_traveler_email_enabled';");
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(1), "answer", leaseA, payload);
must("provider payload was not bound", `${email(q(1), "answer", "payload_sha256")}='${payload}'`);
emit("UPDATE feature_flags SET enabled=false WHERE key='inquiry_traveler_email_enabled';");
run("HOLD_CHANGED_INQUIRY_EMAIL_SQL", q(1), "answer", leaseA, changedPayload);
must("a refused authorization mutated the claim during the pause", `${email(q(1), "answer", "review_reason")} IS NULL AND ${email(q(1), "answer", "payload_sha256")}='${payload}'`);
emit("UPDATE feature_flags SET enabled=true WHERE key='inquiry_traveler_email_enabled';");
emit(`UPDATE inquiry_email_deliveries SET lease_until=now()-interval '1 minute' WHERE inquiry_id='${q(1)}' AND kind='answer';`);
t = rows("PENDING_ANSWER_DELIVERIES_SQL");
must("a recently abandoned lease is not eligible", `(SELECT count(*) FROM ${t} WHERE id='${q(1)}')=1`);
run("CLAIM_ANSWER_DELIVERY_SQL", q(1), leaseB);
run("FINISH_INQUIRY_EMAIL_SQL", q(1), "answer", leaseA, "stale-provider");
must("an expired lease finalized a fresh claim", `${email(q(1), "answer", "accepted_at")} IS NULL AND ${email(q(1), "answer", "lease_id")}='${leaseB}'`);
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(1), "answer", leaseB, payload);
emit("UPDATE feature_flags SET enabled=false WHERE key='inquiry_traveler_email_enabled';");
run("FINISH_INQUIRY_EMAIL_SQL", q(1), "answer", leaseB, "accepted-provider");
must("an already authorized provider result was discarded by the pause", `${email(q(1), "answer", "provider_email_id")}='accepted-provider'`);
emit("UPDATE feature_flags SET enabled=true WHERE key='inquiry_traveler_email_enabled';");
t = rows("PENDING_ANSWER_DELIVERIES_SQL");
must("an accepted answer is still eligible", `(SELECT count(*) FROM ${t})=0`);

// ─── Other listings to ask ────────────────────────────────────────
t = rows("ALTERNATIVES_SQL", String(island), "transfer", listing, demo);
must("alternatives are not the three best-rated active listings of the same type and island",
  `(SELECT array_agg(slug ORDER BY rating DESC) FROM ${t})=ARRAY['ia-alt-best','ia-alt-second','ia-alt-third']::varchar[] AND (SELECT count(*) FROM ${t})=3`);
must("alternatives lost their rating or review count", `(SELECT rating=4.9 AND reviews=10 FROM ${t} WHERE slug='ia-alt-best')`);
t = rows("ALTERNATIVES_SQL", String(otherIsland), "transfer", listing, demo);
must("alternatives crossed to another island", `(SELECT array_agg(slug::text) FROM ${t})=ARRAY['ia-alt-island']`);

// ─── The business's one notice ────────────────────────────────────
run("SMS_QUEUE_SQL", q(2));
must("the inquiry was not queued for a text", `${col(q(2), "business_notice_status")}='queued'`);
run("NOTICE_EMAILED_SQL", q(2));
must("a queued inquiry was marked as emailed", `${col(q(2), "business_notice_status")}='queued' AND ${col(q(2), "business_notice_channel")} IS NULL`);
run("NOTICE_EMAILED_SQL", q(3));
must("the email notice was not recorded", `${col(q(3), "business_notice_status")}='sent' AND ${col(q(3), "business_notice_channel")}='email' AND ${col(q(3), "business_notice_at")} IS NOT NULL`);
run("SMS_QUEUE_SQL", q(3));
must("an emailed inquiry was queued for a text as well", `${col(q(3), "business_notice_status")}='sent'`);

t = rows("SMS_LOAD_SQL", q(2));
must("the text gates read the wrong facts", `(SELECT count(*) FROM ${t} WHERE id='${q(2)}' AND "startDate" IS NULL AND "partySize"=2 AND "noticeStatus"='queued'
  AND NOT answered AND open AND title='Audit Taxi' AND "listingStatus"='active' AND phone='+1 784 555 0100' AND "islandSlug"='inquiry-auto-audit'
  AND "islandActive" AND NOT "claimVerified" AND NOT "emailedSince" AND NOT "doNotContact")=1`);
must("the text gates read something about the traveler", `(SELECT count(*) FROM information_schema.columns WHERE table_name='${t}'
  AND (column_name ILIKE '%traveler%' OR column_name ILIKE '%message%'))=0`);
emit(`INSERT INTO business_outreach(listing_id,status,contacted_at) VALUES('${listing}','do_not_contact',now());`);
t = rows("SMS_LOAD_SQL", q(2));
must("an opted-out or already emailed business is not seen", `(SELECT "emailedSince" AND "doNotContact" FROM ${t})`);
emit(`UPDATE business_outreach SET status='contacted', contacted_at=now()-interval '10 days' WHERE listing_id='${listing}';`);
t = rows("SMS_LOAD_SQL", q(2));
must("an email from before the inquiry counts as its notice", `(SELECT NOT "emailedSince" AND NOT "doNotContact" FROM ${t})`);
emit(`DELETE FROM business_outreach WHERE listing_id='${listing}';`);
t = rows("SMS_LOAD_SQL", q(1));
must("an answered inquiry is not seen as answered", `(SELECT answered AND NOT open FROM ${t})`);

t = rows("SMS_QUEUED_SQL", "10");
must("the text queue is not exactly the one queued inquiry", `(SELECT array_agg(id::text) FROM ${t})=ARRAY['${q(2)}']`);
emit(`UPDATE listing_inquiries SET business_notice_status='queued' WHERE id IN ('${q(6)}','${q(7)}');`);
t = rows("SMS_QUEUED_SQL", "10");
must("an expired inquiry is in the text queue", `(SELECT count(*) FROM ${t})=1`);
run("SMS_EXPIRE_QUEUED_SQL");
must("expired inquiries were left in the queue", `${col(q(6), "business_notice_status")}='skipped:inquiry_closed' AND ${col(q(7), "business_notice_status")}='skipped:inquiry_closed'`);
must("an open inquiry was removed from the queue", `${col(q(2), "business_notice_status")}='queued'`);

// Blocked texts: only what certainly never left, a day later, while the inquiry is open.
emit(`CREATE TEMP TABLE ia_before_retry AS SELECT id, business_notice_status, business_notice_at FROM listing_inquiries;`);
const retried = (n, status, age) => {
  emit(`UPDATE listing_inquiries SET business_notice_status='${status}', business_notice_at=now()-interval '${age}' WHERE id='${q(n)}';`);
  run("SMS_RETRY_BLOCKED_SQL");
  return col(q(n), "business_notice_status");
};
must("a text blocked by a switched-off country was not tried again", `${retried(4, "failed:twilio_21408", "21 hours")}='queued'`);
must("a number that was not understood was not tried again", `${retried(4, "skipped:phone_not_international", "21 hours")}='queued'`);
must("a blocked text was tried again too soon", `${retried(4, "failed:twilio_21408", "2 hours")}='failed:twilio_21408'`);
for (const status of ["failed:uncertain", "failed:twilio_30003", "skipped:recipient_opted_out", "sent"]) must(`${status} was tried again`, `${retried(4, status, "9 days")}='${status}'`);
must("a text for a past date was tried again", `${retried(7, "failed:twilio_21408", "2 days")}='failed:twilio_21408'`);
emit(`UPDATE listing_inquiries i SET business_notice_status=b.business_notice_status, business_notice_at=b.business_notice_at FROM ia_before_retry b WHERE b.id=i.id;`);

run("SMS_CLAIM_SQL", q(2));
must("the text was not claimed", `${col(q(2), "business_notice_status")}='sending'`);
run("SMS_REQUEUE_SQL", q(2));
must("the text was not returned to the queue", `${col(q(2), "business_notice_status")}='queued'`);
run("SMS_CLAIM_SQL", q(2));
run("SMS_CLAIM_SQL", q(4));
must("an inquiry that was never queued was claimed", `${col(q(4), "business_notice_status")} IS NULL`);

// ─── One text per number per 30 days, and opt-outs for good ───────
run("SMS_RESERVE_PHONE_SQL", phone, q(2));
must("the number was not reserved", `${recipient("last_inquiry_id")}='${q(2)}' AND ${recipient("reserved_at")} IS NOT NULL AND ${recipient("sent_count")}=0`);
run("SMS_RESERVE_PHONE_SQL", phone, q(4));
must("a reserved number was reserved again", `${recipient("last_inquiry_id")}='${q(2)}'`);
t = rows("SMS_PHONE_SUPPRESSED_SQL", phone);
must("a number that never opted out reads as suppressed", `(SELECT NOT suppressed FROM ${t})`);
run("SMS_RELEASE_PHONE_SQL", phone);
must("the reservation was not released", `${recipient("reserved_at")} IS NULL`);
run("SMS_RESERVE_PHONE_SQL", phone, q(4));
must("a released number could not be reserved", `${recipient("last_inquiry_id")}='${q(4)}'`);
run("SMS_SENT_PHONE_SQL", phone);
must("the sent text was not counted", `${recipient("sent_count")}=1 AND ${recipient("last_sent_at")} IS NOT NULL AND ${recipient("reserved_at")} IS NULL`);
run("SMS_RESERVE_PHONE_SQL", phone, q(2));
must("a number texted today was reserved again", `${recipient("last_inquiry_id")}='${q(4)}' AND ${recipient("reserved_at")} IS NULL`);
emit(`UPDATE inquiry_sms_recipients SET last_sent_at=now()-interval '29 days' WHERE phone='${phone}';`);
run("SMS_RESERVE_PHONE_SQL", phone, q(2));
must("a number texted 29 days ago was reserved again", `${recipient("last_inquiry_id")}='${q(4)}'`);
emit(`UPDATE inquiry_sms_recipients SET last_sent_at=now()-interval '31 days' WHERE phone='${phone}';`);
run("SMS_RESERVE_PHONE_SQL", phone, q(2));
must("a number texted 31 days ago could not be reserved", `${recipient("last_inquiry_id")}='${q(2)}' AND ${recipient("reserved_at")} IS NOT NULL`);
run("SMS_SUPPRESS_PHONE_SQL", phone, "twilio_21610");
must("the opt-out was not recorded", `${recipient("suppressed_at")} IS NOT NULL AND ${recipient("suppression_reason")}='twilio_21610' AND ${recipient("reserved_at")} IS NULL`);
run("SMS_SUPPRESS_PHONE_SQL", phone, "twilio_21211");
must("a later failure replaced the opt-out reason", `${recipient("suppression_reason")}='twilio_21610'`);
emit(`UPDATE inquiry_sms_recipients SET last_sent_at=now()-interval '400 days' WHERE phone='${phone}';`);
run("SMS_RESERVE_PHONE_SQL", phone, q(4));
must("an opted-out number was reserved", `${recipient("last_inquiry_id")}='${q(2)}' AND ${recipient("reserved_at")} IS NULL`);
t = rows("SMS_PHONE_SUPPRESSED_SQL", phone);
must("an opted-out number does not read as suppressed", `(SELECT suppressed FROM ${t})`);

run("SMS_FINISH_SQL", q(2), "sent", "sms", "sending");
must("the sent text was not recorded on the inquiry", `${col(q(2), "business_notice_status")}='sent' AND ${col(q(2), "business_notice_channel")}='sms'`);
run("SMS_FINISH_SQL", q(2), "failed:twilio_30003", null, "sending");
must("a finished text was finished again", `${col(q(2), "business_notice_status")}='sent'`);
run("SMS_QUEUE_SQL", q(4));
run("SMS_FINISH_SQL", q(4), "skipped:listing_claimed", null, "queued");
must("a skipped text was not recorded, or was given a channel", `${col(q(4), "business_notice_status")}='skipped:listing_claimed' AND ${col(q(4), "business_notice_channel")} IS NULL`);

emit(`UPDATE listing_inquiries SET business_notice_status='sending', business_notice_at=now()-interval '46 minutes' WHERE id='${q(5)}';`);
emit(`UPDATE listing_inquiries SET business_notice_status='sending', business_notice_at=now()-interval '44 minutes' WHERE id='${q(6)}';`);
emit(`INSERT INTO inquiry_sms_recipients(phone,last_inquiry_id,reserved_at) VALUES('17845550197','${q(5)}',now()-interval '46 minutes');`);
t = rows("SMS_COUNT_STALE_CLAIMS_SQL");
must("dry run did not count exactly one stale claim", `(SELECT count FROM ${t})=1 AND ${col(q(5), "business_notice_status")}='sending'`);
run("SMS_MARK_STALE_UNCERTAIN_SQL");
must("stale claim was not marked uncertain", `${col(q(5), "business_notice_status")}='failed:uncertain' AND ${col(q(5), "business_notice_at")}=now()-interval '46 minutes'`);
must("a live claim or sent notice was changed", `${col(q(6), "business_notice_status")}='sending' AND ${col(q(2), "business_notice_status")}='sent'`);
must("stale claim released or counted the phone reservation", `(SELECT reserved_at IS NOT NULL AND sent_count=0 FROM inquiry_sms_recipients WHERE phone='17845550197')`);
run("SMS_QUEUE_SQL", q(5));
must("an uncertain notice was queued again", `${col(q(5), "business_notice_status")}='failed:uncertain'`);
t = rows("SMS_COUNT_STALE_CLAIMS_SQL");
must("a marked claim was still counted as stale", `(SELECT count FROM ${t})=0`);

emit(`DELETE FROM listing_inquiries WHERE id='${q(7)}';`);
must("removing an inquiry removed a number or its opt-out", `${recipient("suppressed_at")} IS NOT NULL`);

// ─── Traveler follow-up ───────────────────────────────────────────
t = rows("FOLLOWUP_DUE_SQL", "25");
must("the follow-ups due are not the two-day-old inquiry and the one for tomorrow, soonest date first",
  `(SELECT array_agg(id::text ORDER BY ctid) FROM ${t})=ARRAY['${q(3)}','${q(2)}']`);
t = rows("FOLLOWUP_DUE_SQL", "1");
must("the follow-up batch size is ignored", `(SELECT count(*) FROM ${t})=1`);
run("FOLLOWUP_CLAIM_SQL", q(2), leaseA);
must("the follow-up was not claimed", `${email(q(2), "followup", "lease_id")}='${leaseA}' AND ${col(q(2), "traveler_followup_at")} IS NOT NULL`);
run("FOLLOWUP_CLAIM_SQL", q(2), leaseB);
must("an active follow-up was claimed twice", `${email(q(2), "followup", "lease_id")}='${leaseA}'`);
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(2), "followup", leaseA, payload);
emit(`UPDATE inquiry_email_deliveries SET first_attempt_at=now()-interval '22 hours 1 minute',lease_until=now()-interval '1 minute' WHERE inquiry_id='${q(2)}' AND kind='followup';`);
run("FOLLOWUP_CLAIM_SQL", q(2), leaseB);
must("a claim older than the dedupe window was reclaimed", `${email(q(2), "followup", "lease_id")}='${leaseA}'`);
t = rows("FOLLOWUP_DUE_SQL", "25");
must("an out-of-window follow-up is due again", `(SELECT array_agg(id::text) FROM ${t})=ARRAY['${q(3)}']`);
for (const n of [1, 5, 6]) {
  run("FOLLOWUP_CLAIM_SQL", q(n), leaseA);
  must(`a follow-up was claimed for inquiry ${n}, which is answered, closed or expired`, `${col(q(n), "traveler_followup_at")} IS NULL`);
}
run("FOLLOWUP_CLAIM_SQL", q(3), leaseA);
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(3), "followup", leaseA, payload);
emit(`UPDATE inquiry_email_deliveries SET lease_until=now()-interval '1 minute' WHERE inquiry_id='${q(3)}' AND kind='followup';`);
run("FOLLOWUP_CLAIM_SQL", q(3), leaseB);
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(3), "followup", leaseB, changedPayload);
must("a retry changed the frozen provider payload", `${email(q(3), "followup", "payload_sha256")}='${payload}'`);
run("HOLD_CHANGED_INQUIRY_EMAIL_SQL", q(3), "followup", leaseB, changedPayload);
must("a changed retry was not held for review", `${email(q(3), "followup", "review_reason")}='payload_changed'`);
emit(`UPDATE listing_inquiries SET answer_token_hash='${hashB}' WHERE id='${q(3)}';`);
run("RECORD_ANSWER_SQL", hashB, "unavailable", "", "");
run("FOLLOWUP_CLAIM_SQL", q(3), leaseA);
must("an answered inquiry had its follow-up lease renewed", `${email(q(3), "followup", "lease_id")}='${leaseB}' AND ${col(q(3), "business_answer")}='unavailable'`);
t = rows("FOLLOWUP_DUE_SQL", "25");
must("an answered or out-of-window inquiry is due a follow-up", `(SELECT count(*) FROM ${t})=0`);
must("the fixture inquiries are not all still there", `${inquiry(q(1))} IS NOT NULL AND (SELECT count(*) FROM listing_inquiries WHERE listing_id='${listing}')=6`);

run("CLAIM_ANSWER_DELIVERY_SQL", q(3), leaseA);
run("AUTHORIZE_INQUIRY_EMAIL_SQL", q(3), "answer", leaseA, payload);
run("HOLD_CONFLICTED_INQUIRY_EMAIL_SQL", q(3), "answer", leaseA);
must("a conflicting provider key was not held for review", `${email(q(3), "answer", "review_reason")}='provider_conflict'`);

emit(`CREATE TEMP TABLE ia_v2_inquiry AS SELECT * FROM vakaygo_create_listing_inquiry_with_delivery('${listing}','ia-v2@audit.invalid',NULL,NULL,2,'');`);
must("a newly created inquiry did not enroll atomically", `(SELECT f.created AND q.traveler_email_delivery_v2 FROM ia_v2_inquiry f JOIN listing_inquiries q ON q.id=f.inquiry_id)`);
emit(`CREATE TEMP TABLE ia_legacy_inquiry AS SELECT * FROM vakaygo_create_listing_inquiry('${listing}','ia-legacy@audit.invalid',NULL,NULL,2,'');`);
emit(`CREATE TEMP TABLE ia_duplicate_inquiry AS SELECT * FROM vakaygo_create_listing_inquiry_with_delivery('${listing}','ia-legacy@audit.invalid',NULL,NULL,2,'');`);
must("a legacy duplicate was newly enrolled", `(SELECT NOT f.created AND NOT q.traveler_email_delivery_v2 FROM ia_duplicate_inquiry f JOIN ia_legacy_inquiry l USING(inquiry_id) JOIN listing_inquiries q ON q.id=f.inquiry_id)`);

emit("ROLLBACK;");
emit(`SELECT 'PASS: inquiry automation, ${Object.keys(NAMES).length} statements and ${checks} checks: answer link, single answer, single delivery, alternatives, notice queue, one text per number per 30 days, permanent opt-out, single follow-up';`);
process.stdout.write(out.join("\n") + "\n");
