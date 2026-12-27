import { useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { hasPrivateDetails } from "@/lib/operator-guide-privacy";

const copy = {
  en: {
    describe: "Describe your service (optional)",
    example: "Phuket airport to Patong, 900 THB per vehicle, up to 4 guests",
    privacy: "Only this description goes to the AI. Leave out personal, contact, bank and card details.",
    draft: "Draft with AI", busy: "Drafting…", manual: "Enter manually", skip: "Skip profile",
    review: "Review your service", title: "Service title", price: "Price (THB)", unit: "Rate",
    empty: "Choose unit", person: "Per person", vehicle: "Per vehicle", group: "Per group",
    capacity: "Max guests", optional: "Price and guest limit are optional. Add a unit if you enter a price.",
    confirm: "I’ve checked the service details and confirm they’re accurate.",
    ready: "Check the draft and fill any gaps. Your existing entries were kept.",
    unavailable: "No draft available. Enter the details below or skip the profile.",
    private: "Remove personal, contact and financial details before continuing.",
    more: "Enter a service description first.",
  },
  th: {
    describe: "อธิบายบริการของคุณ (ไม่บังคับ)",
    example: "รถรับส่งจากสนามบินภูเก็ตไปป่าตอง 900 บาทต่อคัน รับได้ 4 คน",
    privacy: "ส่งเฉพาะคำอธิบายนี้ให้ AI กรุณาอย่าใส่ข้อมูลส่วนตัว ข้อมูลติดต่อ บัญชีธนาคาร หรือข้อมูลบัตร",
    draft: "ให้ AI ช่วยร่าง", busy: "กำลังร่าง…", manual: "กรอกเอง", skip: "ข้ามโปรไฟล์",
    review: "ตรวจสอบข้อมูลบริการ", title: "ชื่อบริการ", price: "ราคา (บาท)", unit: "หน่วยราคา",
    empty: "เลือกหน่วย", person: "ต่อคน", vehicle: "ต่อคัน", group: "ต่อกลุ่ม",
    capacity: "จำนวนลูกค้าสูงสุด", optional: "ราคาและจำนวนลูกค้าสูงสุดไม่บังคับ หากใส่ราคา กรุณาเลือกหน่วยด้วย",
    confirm: "ฉันตรวจสอบและยืนยันว่ารายละเอียดบริการถูกต้อง",
    ready: "ตรวจสอบร่างและเติมข้อมูลที่ขาด ระบบเก็บข้อมูลที่คุณกรอกไว้แล้ว",
    unavailable: "ร่างข้อมูลไม่ได้ในขณะนี้ คุณกรอกข้อมูลเองด้านล่างหรือข้ามโปรไฟล์ได้",
    private: "กรุณาลบข้อมูลส่วนตัว ข้อมูลติดต่อ และข้อมูลทางการเงินก่อนดำเนินการต่อ",
    more: "กรุณาอธิบายบริการก่อน",
  },
};

function validPrice(value: number) {
  return value > 0 && value <= 10_000_000 && Number(value.toFixed(2)) === value;
}

function validCapacity(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 500;
}

function validUnit(unit: string) {
  return unit === "person" || unit === "vehicle" || unit === "group";
}

// A skipped draft is absent from the DOM and is never sent to the interest endpoint.
export function readProfile(form: FormData) {
  if (!form.has("title")) return undefined;
  const title = String(form.get("title")).trim();
  const price = String(form.get("priceTHB") || "");
  const unit = String(form.get("unit") || "");
  const capacity = String(form.get("capacity") || "");
  if (!form.has("confirmed") || title.length < 2 || title.length > 120 || hasPrivateDetails(title)
    || ((price || unit) && (!validPrice(Number(price)) || !validUnit(unit)))
    || (capacity && !validCapacity(Number(capacity)))) return false;
  return {
    title, confirmed: true,
    ...(price && { priceTHB: Number(price), unit }),
    ...(capacity && { capacity: Number(capacity) }),
  };
}

const input = "mt-1 block w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-base font-normal text-navy-800 focus:outline-2 focus:outline-teal-500";
const emptyFields = { title: "", priceTHB: "", unit: "", capacity: "" };

export function ServiceProfile({ language, drafting, setDrafting }: {
  language: keyof typeof copy; drafting: boolean; setDrafting: (value: boolean) => void;
}) {
  const t = copy[language];
  const description = useRef<HTMLTextAreaElement>(null);
  const [fields, setFields] = useState(emptyFields);
  const privateTitle = hasPrivateDetails(fields.title);
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState<"private" | "more" | "unavailable" | "ready" | null>(null);
  const request = useRef<AbortController | null>(null);

  function edit(key: keyof typeof fields, value: string) {
    setFields(current => ({ ...current, [key]: value }));
    setConfirmed(false);
  }

  function skip() {
    request.current?.abort();
    setDrafting(false);
    setReview(false);
    setMessage(null);
    setConfirmed(false);
  }

  async function generate() {
    const text = description.current?.value.trim() || "";
    if (!text || hasPrivateDetails(text)) {
      setMessage(text ? "private" : "more");
      description.current?.focus();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setDrafting(true);
    setMessage(null);
    try {
      const response = await fetch("/api/operator-guide", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ market: "phuket", language, description: text }),
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      const draft = data?.draft;
      if (data?.error === "privacy") {
        setMessage("private");
        return;
      }
      if (!response.ok || typeof draft?.title !== "string" || draft.title.trim().length < 2
        || draft.title.length > 120 || hasPrivateDetails(draft.title)) throw new Error("Draft unavailable");

      // Preserve edits made while the request was in flight. Price and unit belong together.
      setFields(current => {
        const fillRate = !current.priceTHB && !current.unit && typeof draft.priceTHB === "number"
          && validPrice(draft.priceTHB) && validUnit(draft.unit);
        return {
          title: current.title || draft.title.trim(),
          capacity: current.capacity || (validCapacity(draft.capacity) ? String(draft.capacity) : ""),
          priceTHB: fillRate ? String(draft.priceTHB) : current.priceTHB,
          unit: fillRate ? draft.unit : current.unit,
        };
      });
      setConfirmed(false);
      setReview(true);
      setMessage("ready");
    } catch {
      if (!controller.signal.aborted) {
        setReview(true);
        setMessage("unavailable");
      }
    } finally {
      if (!controller.signal.aborted) setDrafting(false);
    }
  }

  return (
    <div className="space-y-3 rounded-2xl bg-cream-100 p-4">
      <label className="block">{t.describe}
        <textarea ref={description} maxLength={600} rows={3} disabled={drafting} autoComplete="off"
          className={input} placeholder={t.example} aria-describedby="draft-privacy" />
      </label>
      <p id="draft-privacy" className="text-xs font-normal leading-relaxed text-navy-600">{t.privacy}</p>
      <div className="flex flex-wrap items-center gap-x-4">
        <button type="button" disabled={drafting} onClick={generate} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-navy-800 px-4 text-white hover:bg-navy-700 disabled:opacity-70">
          <Sparkles aria-hidden="true" size={16} />{drafting ? t.busy : t.draft}
        </button>
        {!review && <button type="button" onClick={drafting ? skip : () => setReview(true)} className="min-h-11 text-teal-700 underline">{drafting ? t.skip : t.manual}</button>}
      </div>
      {message && <p role="status" className="font-normal text-navy-600">{t[message]}</p>}
      {review && (
        <div className="space-y-3 border-t border-cream-300 pt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-lg">{t.review}</h3>
            <button type="button" onClick={skip} className="min-h-10 text-teal-700 underline">{t.skip}</button>
          </div>
          <label className="block">{t.title}
            <input name="title" className={input} autoComplete="off" minLength={2} maxLength={120} required
              aria-invalid={privateTitle} aria-describedby={privateTitle ? "profile-privacy" : undefined}
              value={fields.title} onChange={e => edit("title", e.target.value)} />
          </label>
          {privateTitle && <p id="profile-privacy" role="alert" className="text-red-700">{t.private}</p>}
          <p className="text-xs font-normal leading-relaxed text-navy-600">{t.optional}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label>{t.price}
              <input type="number" name="priceTHB" inputMode="decimal" className={input} min="0.01" max="10000000" step="0.01"
                required={!!fields.unit} value={fields.priceTHB} onChange={e => edit("priceTHB", e.target.value)} />
            </label>
            <label>{t.unit}
              <select name="unit" className={input} required={!!fields.priceTHB} value={fields.unit} onChange={e => edit("unit", e.target.value)}>
                <option value="">{t.empty}</option>
                <option value="person">{t.person}</option>
                <option value="vehicle">{t.vehicle}</option>
                <option value="group">{t.group}</option>
              </select>
            </label>
            <label>{t.capacity}
              <input type="number" name="capacity" inputMode="numeric" className={input} min="1" max="500" step="1"
                value={fields.capacity} onChange={e => edit("capacity", e.target.value)} />
            </label>
          </div>
          <label className="flex items-start gap-2 font-normal leading-relaxed">
            <input type="checkbox" name="confirmed" className="mt-1 size-4 shrink-0 accent-teal-600" required
              checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{t.confirm}
          </label>
        </div>
      )}
    </div>
  );
}
