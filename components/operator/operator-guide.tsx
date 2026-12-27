"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ChevronDown, MessageCircle, Send } from "lucide-react";
import { hasPrivateDetails } from "@/lib/operator-guide-privacy";

type Props = { market: "phuket" | "directory"; language: "en" | "th"; listingId?: string; companyOnPage?: boolean };
type Topic = "start" | "claim" | "company" | "service" | "price" | "dates" | "payouts" | "activate" | "referral" | "privacy" | "other";
type Reply = { topic: Topic; engine: "ai" | "guide" };
type Action = [href: string, label: string];
type Answer = [stepOne: string, stepTwo: string, action: Action];

function guideContent({ market, language, listingId, companyOnPage }: Props) {
  const t = (en: string, th: string) => language === "th" ? th : en;
  const pilot = market === "phuket";
  const id = listingId && encodeURIComponent(listingId);
  const listings: Action = ["/operator/listings", t("My listings", "รายการของฉัน")];
  const edit: Action = id ? [`/operator/listings/${id}`, t("Edit listing", "แก้ไขรายการ")] : listings;
  const claim: Action = id
    ? [`/operator/claim/${id}`, t("Verify ownership", "ยืนยันความเป็นเจ้าของ")]
    : ["/for-businesses#find-listing", t("Find my listing", "ค้นหาธุรกิจของฉัน")];
  const form: Action = ["#pilot-form", t("Go to the pilot form", "ไปที่แบบฟอร์มโครงการ")];
  const support: Action = ["/contact", t("Contact support", "ติดต่อฝ่ายช่วยเหลือ")];

  const labels: Record<Topic, string> = {
    start: t("Get started", "เริ่มต้น"), claim: t("Ownership", "สิทธิ์จัดการ"),
    company: t("Business details", "ข้อมูลธุรกิจ"), service: t("Service", "บริการ"),
    price: t("Price", "ราคา"), dates: t("Open dates", "วันให้บริการ"),
    payouts: t("Payouts", "การรับเงิน"), activate: t("Bookings", "การจอง"),
    referral: t("Referrals", "แนะนำเพื่อน"), privacy: t("Privacy", "ความเป็นส่วนตัว"),
    other: t("Setup help", "วิธีตั้งค่า"),
  };

  const pilotLimits: Answer = [
    t("The Phuket pilot collects service proposals only. Bookings and payments are closed.", "โครงการภูเก็ตรับเฉพาะข้อมูลบริการที่เสนอ ยังไม่เปิดรับจองหรือชำระเงิน"),
    t("Review your proposal before submitting it. Leave out bank and card details.", "ตรวจข้อเสนอก่อนส่ง งดระบุข้อมูลบัญชีธนาคารและบัตร"),
    form,
  ];
  const answers: Record<Topic, Answer> = {
    start: pilot ? [
      t("Choose a service in the pilot form. You can skip the profile or describe one tour or transfer.", "เลือกบริการในแบบฟอร์มโครงการ คุณข้ามโปรไฟล์หรืออธิบายทัวร์หรือบริการรับส่งหนึ่งรายการได้"),
      t("For a profile, draft with AI or enter details manually. Review and confirm the details yourself.", "หากต้องการสร้างโปรไฟล์ ให้ AI ช่วยร่างหรือกรอกเอง จากนั้นตรวจและยืนยันข้อมูลด้วยตัวเอง"),
      form,
    ] : [
      t("Find your business by name and check the location before claiming it.", "ค้นหาชื่อธุรกิจและตรวจสอบที่ตั้งก่อนขอสิทธิ์จัดการ"),
      t("Already verified? Open your listings to finish setup.", "ยืนยันสิทธิ์แล้วใช่ไหม เปิดรายการของคุณเพื่อตั้งค่าให้ครบ"),
      id ? listings : claim,
    ],
    claim: pilot ? [
      t("Submitting a pilot proposal does not verify ownership.", "การส่งข้อเสนอในโครงการยังไม่ใช่การยืนยันสิทธิ์จัดการ"),
      t("If you already have a listing and need access, ask support about that listing.", "หากมีรายการอยู่แล้วแต่เข้าใช้งานไม่ได้ ให้ติดต่อฝ่ายช่วยเหลือเรื่องรายการนั้น"),
      support,
    ] : [
      t("Check that the name and location match your business.", "ตรวจว่าชื่อและที่ตั้งตรงกับธุรกิจของคุณ"),
      t("Sign in and follow the verification steps. Enter any code only on the verification page.", "เข้าสู่ระบบและทำตามขั้นตอนยืนยันสิทธิ์ กรอกรหัสในหน้ายืนยันเท่านั้น"),
      claim,
    ],
    company: pilot ? [
      t("Enter the business name and contact details in the pilot form.", "กรอกชื่อธุรกิจและข้อมูลติดต่อในแบบฟอร์มโครงการ"),
      t("Choose the main service and review the consent text before submitting.", "เลือกบริการหลักและอ่านข้อตกลงการให้ความยินยอมก่อนส่ง"),
      form,
    ] : [
      t("Check your legal business name, registered country, address and authorized representative.", "ตรวจชื่อจดทะเบียน ประเทศที่จดทะเบียน ที่อยู่ และผู้แทนที่ได้รับอนุญาต"),
      t("Read the current operator terms and accept them if you agree.", "อ่านข้อกำหนดสำหรับผู้ประกอบการฉบับปัจจุบันและยอมรับหากเห็นด้วย"),
      id ? [companyOnPage ? "#company-details" : `/operator/onboarding/${id}#company-details`, t("Business details", "ข้อมูลธุรกิจ")] : listings,
    ],
    service: [
      t("Describe one service. Include the starting point, duration and what guests receive.", "อธิบายบริการหนึ่งรายการ ระบุจุดเริ่มต้น ระยะเวลา และสิ่งที่ลูกค้าจะได้รับ"),
      t("State the group limit and any extras guests pay for separately.", "ระบุจำนวนผู้ใช้บริการสูงสุดและค่าใช้จ่ายเพิ่มเติมที่ลูกค้าต้องจ่ายแยก"),
      pilot ? form : edit,
    ],
    price: pilot ? [
      t("Price and capacity are optional. If you add a rate, use Thai baht per person, group or vehicle.", "ราคาและจำนวนผู้ใช้บริการสูงสุดไม่บังคับ หากใส่ราคา ให้ระบุเป็นบาทต่อคน ต่อกลุ่ม หรือต่อคัน"),
      t("Review the details before confirming. The proposal cannot take payments.", "ตรวจข้อมูลก่อนยืนยัน ข้อเสนอนี้ยังรับชำระเงินไม่ได้"),
      form,
    ] : [
      t("Check the amount, currency and pricing unit in the listing editor.", "ตรวจจำนวนเงิน สกุลเงิน และหน่วยราคาในหน้าแก้ไขรายการ"),
      t("Save changes first. Confirm your prices after edits and every 90 days.", "บันทึกการเปลี่ยนแปลงก่อน ยืนยันราคาหลังแก้ไขและทุก 90 วัน"),
      edit,
    ],
    dates: pilot ? [
      t("Check which days and departure times you can cover.", "ตรวจวันและเวลาออกเดินทางที่ให้บริการได้"),
      t("Mention the usual schedule in the description. This does not open dates for booking.", "ระบุตารางเวลาปกติในคำอธิบาย ขั้นตอนนี้ยังไม่เปิดวันให้จอง"),
      form,
    ] : [
      t("Open the listing calendar and check the days you can host guests.", "เปิดปฏิทินของรายการและตรวจวันที่ให้บริการได้"),
      t("Set capacity for available dates and block days you cannot offer.", "กำหนดจำนวนลูกค้าที่รับได้ในวันว่าง และปิดวันที่ไม่ให้บริการ"),
      id ? [`/operator/listings/${id}/calendar`, t("Open calendar", "เปิดปฏิทิน")] : listings,
    ],
    payouts: pilot ? pilotLimits : [
      t("Check the payout options available to your business.", "ตรวจช่องทางรับเงินที่ธุรกิจของคุณใช้ได้"),
      t("Use the secure payout form for account and tax details. Check the review status there.", "กรอกข้อมูลบัญชีและภาษีในแบบฟอร์มรับเงินที่ปลอดภัยเท่านั้น แล้วตรวจสถานะที่หน้านั้น"),
      [id ? `/operator/payouts?listingId=${id}` : "/operator/payouts", t("View payouts", "ดูการรับเงิน")],
    ],
    activate: pilot ? pilotLimits : [
      t("Check ownership, business details, prices, availability and payout approval.", "ตรวจสิทธิ์จัดการ ข้อมูลธุรกิจ ราคา วันว่าง และผลอนุมัติการรับเงิน"),
      t("Finish any remaining dashboard steps. Check that bookings are open before sharing your listing.", "ทำขั้นตอนที่เหลือในแดชบอร์ด แล้วตรวจว่าเปิดรับจองแล้วก่อนแชร์รายการ"),
      ["/operator", t("Open dashboard", "เปิดแดชบอร์ด")],
    ],
    referral: [
      t("Share the public business page with an interested operator.", "แชร์หน้าธุรกิจสาธารณะให้ผู้ประกอบการที่สนใจ"),
      t("Let them enter their own details and choose whether to join.", "ให้ผู้ประกอบการกรอกข้อมูลและตัดสินใจเข้าร่วมด้วยตัวเอง"),
      [pilot ? `/for-businesses/phuket?via=referral&lang=${language}` : "/for-businesses?via=referral", t("Open referral link", "เปิดลิงก์แนะนำ")],
    ],
    privacy: [
      t("Leave out personal details, passwords, verification codes and financial information.", "งดส่งข้อมูลส่วนตัว รหัสผ่าน รหัสยืนยัน และข้อมูลการเงิน"),
      t("Choose a topic or ask a general question about the step.", "เลือกหัวข้อหรือถามคำถามทั่วไปเกี่ยวกับขั้นตอนนั้น"),
      ["/privacy", t("Privacy policy", "นโยบายความเป็นส่วนตัว")],
    ],
    other: [
      t("Choose a topic above for step-by-step instructions.", "เลือกหัวข้อด้านบนเพื่อดูคำแนะนำทีละขั้นตอน"),
      t("For account access issues, contact support without including passwords or verification codes.", "หากมีปัญหาเข้าใช้งานบัญชี ให้ติดต่อฝ่ายช่วยเหลือโดยไม่ส่งรหัสผ่านหรือรหัสยืนยัน"),
      support,
    ],
  };
  return { t, labels, answers };
}

export function OperatorGuide(props: Props) {
  return <GuidePanel key={`${props.market}:${props.language}:${props.listingId ?? ""}`} {...props} />;
}

function GuidePanel(props: Props) {
  const { market, language } = props;
  const { t, labels, answers } = guideContent(props);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState<Reply | null>(null);
  const [pending, setPending] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  function choose(topic?: Topic) {
    current.current?.abort();
    current.current = null;
    setPending(false);
    setReply(topic ? { topic, engine: "guide" } : null);
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current.current) return;
    const form = event.currentTarget;
    const question = String(new FormData(form).get("question") ?? "").trim();
    if (!question || question.length > 600) return;
    form.reset();
    if (hasPrivateDetails(question)) return choose("privacy");

    const request = new AbortController();
    current.current = request;
    const timer = setTimeout(() => request.abort(), 12000);
    setPending(true);
    setReply(null);
    try {
      const response = await fetch("/api/operator-guide", {
        method: "POST", credentials: "same-origin", referrerPolicy: "origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ market, language, question }), signal: request.signal,
      });
      const data = response.ok ? await response.json() : null;
      if (current.current !== request) return;
      if (typeof data?.topic === "string" && Object.hasOwn(answers, data.topic)) {
        setReply({ topic: data.topic, engine: data.engine === "ai" ? "ai" : "guide" });
      } else {
        choose("other");
      }
    } catch {
      if (current.current === request) choose("other");
    } finally {
      clearTimeout(timer);
      if (current.current === request) {
        current.current = null;
        setPending(false);
      }
    }
  }

  const answer = reply && answers[reply.topic];
  const topics: Topic[] = market === "phuket"
    ? ["start", "service", "price", "dates", "company", "activate"]
    : ["start", "claim", "company", "price", "dates", "payouts", "activate"];
  const prompt = market === "phuket"
    ? t("What should I include in my service description?", "ควรใส่อะไรในคำอธิบายบริการ")
    : t("How do I confirm my prices?", "ยืนยันราคาอย่างไร");

  return (
    <div lang={language} className="min-w-0 flex-1 text-sm text-navy-700">
      <button
        type="button" aria-expanded={open} aria-controls={panelId}
        onClick={() => { choose(); setOpen(!open); }}
        className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-teal-50 px-4 py-3 text-left font-semibold text-teal-800 hover:bg-teal-100"
      >
        <MessageCircle size={19} aria-hidden="true" />
        {t("Ask the AI setup guide", "ถาม AI เกี่ยวกับการตั้งค่า")}
        <ChevronDown size={18} aria-hidden="true" className={`ml-auto shrink-0 ${open ? "rotate-180" : ""}`} />
      </button>
      <div id={panelId} hidden={!open}>
        {open && <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {topics.map(topic => <button type="button" key={topic} aria-pressed={reply?.topic === topic}
              onClick={() => choose(topic)}
              className="min-h-10 rounded-full border border-cream-300 bg-white px-3 py-2 text-navy-700 hover:bg-cream-50 aria-pressed:border-teal-600 aria-pressed:text-teal-800"
            >{labels[topic]}</button>)}
          </div>
          <div aria-live="polite">
            {pending && <p>{t("Finding the right step…", "กำลังค้นหาขั้นตอนที่เกี่ยวข้อง…")}</p>}
            {reply && answer && <div className="rounded-xl bg-cream-50 p-4">
              <p className="font-semibold">{labels[reply.topic]}{reply.engine === "ai" && <span className="ml-2 text-xs font-normal text-teal-700">{t("AI topic match", "AI เลือกหัวข้อ")}</span>}</p>
              <ol className="mt-1 list-decimal space-y-1 pl-5">
                <li>{answer[0]}</li><li>{answer[1]}</li>
              </ol>
              <Link href={answer[2][0]} prefetch={false} className="mt-1 inline-flex min-h-10 items-center font-semibold text-teal-700 underline underline-offset-4">{answer[2][1]}</Link>
            </div>}
          </div>
          <form onSubmit={ask} className="space-y-2">
            <p id={panelId + "-privacy"} className="text-xs leading-5 text-navy-600">
              {t("AI may match your question to a topic. Leave out personal and financial details, passwords and codes.", "AI อาจช่วยเลือกหัวข้อจากคำถามของคุณ งดส่งข้อมูลส่วนตัว ข้อมูลการเงิน รหัสผ่าน และรหัสยืนยัน")}
            </p>
            <div className="flex min-w-0 gap-2">
              <input name="question" required maxLength={600} autoComplete="off" disabled={pending}
                aria-label={t("Ask about setup", "ถามเกี่ยวกับการตั้งค่า")} aria-describedby={panelId + "-privacy"}
                placeholder={prompt} className="min-h-12 min-w-0 flex-1 rounded-xl border border-cream-300 bg-white px-3 text-base" />
              <button type="submit" disabled={pending} aria-label={t("Ask", "ถาม")}
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-60">
                <Send size={18} aria-hidden="true" />
              </button>
            </div>
          </form>
        </div>}
      </div>
    </div>
  );
}
