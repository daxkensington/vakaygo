"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, CarFront, CheckCircle2, Compass, Copy, MapPin, Store } from "lucide-react";
import { PhuketBay } from "./phuket-bay";

const copy = {
  en: {
    pilot: "Phuket pilot", language: "Page and contact language",
    title: "Run tours or transfers in Phuket?",
    intro: "Request a 15-minute call with VakayGo for help setting up your business profile. You can use this form and email us in English or Thai.",
    prepare: "Have a sample route or itinerary, your rates and group sizes handy. We can work through the details together.",
    limits: "This request doesn’t schedule a call or open bookings or payments. Please leave out bank and card details.",
    heading: "Request setup help",
    name: "Your name", business: "Business name", email: "Business email", service: "Main service",
    transfer: "Transfers", tour: "Tours", other: "Other",
    consent: "I agree to receive email from VakayGo only about this Phuket pilot, Monday to Friday, 09:00–17:00 Bangkok time.",
    send: "Request a 15-minute call", pending: "Submitting…",
    error: "We couldn’t submit your request. Check your details and try again.",
    slow: "Too many requests. Please wait a little before trying again.",
    success: "Thank you for your interest",
    received: "We’ve received your request. A call still needs to be arranged. If you’ve already submitted a request, your original details stay on file.",
    share: "Know another Phuket operator?",
    shareHelp: "You can share this link with them. It contains no contact details.",
    link: "Referral link", copy: "Copy link", copied: "Link copied", manual: "Select the link above and copy it manually.",
    support: "To correct a request or stop follow-up emails, contact", privacy: "Privacy policy",
  },
  th: {
    pilot: "โครงการนำร่องที่ภูเก็ต", language: "ภาษาที่ใช้ในหน้านี้และในการติดต่อ",
    title: "คุณทำธุรกิจทัวร์หรือรถรับส่งในภูเก็ตใช่ไหม",
    intro: "ขอนัดคุยทางโทรศัพท์กับทีม VakayGo 15 นาที เพื่อช่วยจัดทำโปรไฟล์ธุรกิจของคุณ คุณกรอกแบบฟอร์มและติดต่อทางอีเมลได้ทั้งภาษาไทยและภาษาอังกฤษ",
    prepare: "เตรียมตัวอย่างเส้นทางหรือโปรแกรมทัวร์ ราคา และจำนวนลูกค้าที่รับได้ในแต่ละรอบ แล้วมาดูรายละเอียดด้วยกัน",
    limits: "การส่งคำขอนี้ยังไม่ใช่การยืนยันนัด และยังไม่เปิดรับจองหรือรับชำระเงิน กรุณาอย่ากรอกข้อมูลบัญชีธนาคารหรือบัตร",
    heading: "ขอให้ทีมงานช่วยตั้งค่า",
    name: "ชื่อของคุณ", business: "ชื่อธุรกิจ", email: "อีเมลสำหรับติดต่อธุรกิจ", service: "บริการหลัก",
    transfer: "รถรับส่ง", tour: "ทัวร์", other: "อื่น ๆ",
    consent: "ฉันยินยอมให้ VakayGo ติดต่อทางอีเมลเฉพาะเรื่องโครงการนำร่องที่ภูเก็ต วันจันทร์ถึงวันศุกร์ เวลา 09:00–17:00 น. ตามเวลาประเทศไทย",
    send: "ขอนัดคุยทางโทรศัพท์ 15 นาที", pending: "กำลังส่งคำขอ…",
    error: "ส่งคำขอไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง",
    slow: "มีคำขอมากเกินไป กรุณารอสักครู่แล้วลองอีกครั้ง",
    success: "ขอบคุณที่สนใจโครงการ",
    received: "เราได้รับคำขอของคุณแล้ว โดยยังต้องตกลงวันและเวลานัดหมายกันอีกครั้ง หากเคยส่งคำขอแล้ว ระบบจะเก็บข้อมูลเดิมไว้โดยไม่เขียนทับ",
    share: "รู้จักผู้ประกอบการรายอื่นในภูเก็ตไหม",
    shareHelp: "คุณส่งลิงก์นี้ให้พวกเขาได้ ลิงก์นี้ไม่มีข้อมูลติดต่อของคุณ",
    link: "ลิงก์แนะนำโครงการ", copy: "คัดลอกลิงก์", copied: "คัดลอกลิงก์แล้ว", manual: "กรุณาเลือกลิงก์ด้านบนแล้วคัดลอกด้วยตนเอง",
    support: "หากต้องการแก้ไขคำขอหรือยกเลิกการรับอีเมล โปรดติดต่อ", privacy: "นโยบายความเป็นส่วนตัว",
  },
};

const services = [["transfer", CarFront], ["tour", Compass], ["other", Store]] as const;
const fieldClass = "mt-1.5 block w-full rounded-xl border border-navy-200 bg-white px-3.5 py-2.5 text-base font-normal text-navy-800 focus:outline-2 focus:outline-teal-500";
type Language = keyof typeof copy;

function Received({ language }: { language: Language }) {
  const t = copy[language];
  const link = `https://vakaygo.com/for-businesses/phuket?via=referral&lang=${language}`;
  const [result, setResult] = useState<"copy" | "copied" | "manual">("copy");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setResult("copied");
    } catch {
      setResult("manual");
    }
  }

  return <>
    <CheckCircle2 aria-hidden="true" className="mb-4 text-teal-500" size={44} />
    <h2 ref={heading} tabIndex={-1} className="text-3xl leading-snug">{t.success}</h2>
    <p className="mt-3 text-navy-600">{t.received}</p>
    <div className="mt-8 border-t border-cream-300 pt-6">
      <h3 className="text-xl">{t.share}</h3>
      <p className="my-3 text-sm text-navy-600">{t.shareHelp}</p>
      <input aria-label={t.link} className={fieldClass} readOnly value={link} onFocus={e => e.target.select()} />
      <button type="button" className="mt-3 inline-flex items-center gap-2 rounded-xl bg-teal-600 px-5 py-3 font-semibold text-white hover:bg-teal-700" onClick={copyLink}>
        <Copy aria-hidden="true" size={17} /><span aria-live="polite">{result === "copied" ? t.copied : t.copy}</span>
      </button>
      {result === "manual" && <p role="status" className="mt-2 text-sm">{t.manual}</p>}
    </div>
  </>;
}

export function PhuketPilot() {
  const [language, setLanguage] = useState<Language>("en");
  const [status, setStatus] = useState<"idle" | "pending" | "success" | "error" | "slow">("idle");
  const source = useRef<"partner" | "referral" | "direct">("direct");
  const t = copy[language];
  const pending = status === "pending";

  useEffect(() => {
    function readQuery() {
      const params = new URLSearchParams(window.location.search);
      const via = params.get("via");
      source.current = via === "partner" || via === "referral" ? via : "direct";
      setLanguage(params.get("lang") === "th" ? "th" : "en");
    }
    readQuery();
    window.addEventListener("popstate", readQuery);
    return () => window.removeEventListener("popstate", readQuery);
  }, []);

  function switchLanguage(lang: Language) {
    setLanguage(lang);
    const url = new URL(window.location.href);
    url.searchParams.set("lang", lang);
    window.history.replaceState(null, "", url);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const read = (field: string) => String(form.get(field) ?? "").trim();
    const name = read("name"), email = read("email"), businessName = read("businessName"), service = read("service");
    if (!name || !email || !businessName || !service || !form.has("consent")) {
      setStatus("error");
      return;
    }
    setStatus("pending");
    try {
      const response = await fetch("/api/operator-interest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, businessName, service, language, source: source.current, consent: true, website: read("website") }),
      });
      if (response.status === 429) setStatus("slow");
      else setStatus(response.ok && (await response.json())?.success === true ? "success" : "error");
    } catch {
      setStatus("error");
    }
  }

  return (
    <main lang={language} dir="ltr" className="bg-cream-50 px-4 pb-16 pt-24 text-navy-800 sm:px-6 md:pt-28">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-bold text-gold-700">
            <MapPin aria-hidden="true" size={18} className="shrink-0" />{t.pilot}
          </p>
          <div role="group" aria-label={t.language} className="flex rounded-full border border-cream-300 bg-white p-1">
            {(["en", "th"] as const).map(lang => (
              <button type="button" key={lang} lang={lang} disabled={pending} aria-pressed={lang === language}
                onClick={() => switchLanguage(lang)}
                className="min-h-10 whitespace-nowrap rounded-full px-4 text-sm font-semibold hover:bg-cream-100 aria-pressed:bg-navy-800 aria-pressed:text-white">
                {lang === "en" ? "English" : "ไทย"}
              </button>
            ))}
          </div>
        </div>
        <div className="grid items-center gap-7 lg:grid-cols-2 lg:gap-16">
          <section>
            <h1 className="text-balance text-4xl leading-tight sm:text-5xl xl:text-6xl">{t.title}</h1>
            <p className="mt-4 text-lg leading-relaxed text-navy-600">{t.intro}</p>
            <p className="mt-3 leading-relaxed text-navy-600">{t.prepare}</p>
            <div className="mt-5 overflow-hidden rounded-2xl"><PhuketBay /></div>
          </section>
          <section className="min-w-0 rounded-3xl border border-cream-300 bg-white p-5 shadow-lg shadow-navy-900/5 sm:p-8">
            {status === "success" ? <Received key={language} language={language} /> : (
              <form method="post" action="/api/operator-interest" onSubmit={submit} aria-busy={pending}>
                <h2 className="text-2xl sm:text-3xl">{t.heading}</h2>
                <p className="mt-2 text-sm leading-relaxed text-navy-600">{t.limits}</p>
                <fieldset disabled={pending} className="mt-5 min-w-0 space-y-4 text-sm font-semibold">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label>{t.name}<input name="name" autoComplete="name" required maxLength={120} className={fieldClass} /></label>
                    <label>{t.business}<input name="businessName" autoComplete="organization" required maxLength={200} className={fieldClass} /></label>
                  </div>
                  <label className="block">{t.email}<input name="email" type="email" autoComplete="email" required maxLength={254} className={fieldClass} /></label>
                  <label hidden aria-hidden="true">Website<input name="website" autoComplete="off" tabIndex={-1} /></label>
                  <fieldset className="min-w-0">
                    <legend>{t.service}</legend>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {services.map(([value, Icon]) => (
                        <label key={value} className="cursor-pointer">
                          <input type="radio" name="service" required value={value} className="peer sr-only" />
                          <span className="flex flex-col items-center gap-1.5 rounded-xl border border-navy-100 py-3 text-xs peer-checked:border-teal-500 peer-checked:bg-teal-50 peer-checked:text-teal-700 peer-focus-visible:outline-2 peer-focus-visible:outline-teal-600 sm:text-sm">
                            <Icon aria-hidden="true" size={20} />{t[value]}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className="flex cursor-pointer gap-3 font-normal leading-relaxed text-navy-600">
                    <input type="checkbox" name="consent" required className="mt-1 size-4 shrink-0 accent-teal-600" />{t.consent}
                  </label>
                  {(status === "error" || status === "slow") && <p role="alert" className="text-red-700">{t[status]}</p>}
                  <button type="submit" disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-3.5 text-base text-white hover:bg-teal-700 disabled:opacity-60">
                    {pending ? t.pending : t.send}<ArrowRight aria-hidden="true" size={18} />
                  </button>
                </fieldset>
              </form>
            )}
            <p className="mt-5 text-xs leading-relaxed text-navy-600">{t.support}{" "}
              <a className="underline" href="mailto:support@vakaygo.com">support@vakaygo.com</a>
              <Link href="/privacy" className="mt-1 block w-fit font-semibold underline">{t.privacy}</Link>
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
