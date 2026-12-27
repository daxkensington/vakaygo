"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessageCircle } from "lucide-react";
import type { RegionalLanguage } from "@/lib/regional-registration";
import { hasPrivateDetails } from "@/lib/operator-guide-privacy";

const content = {
  en: {
    title: "Ask the AI setup guide", ask: "Ask a general question", send: "Ask", busy: "Checking…",
    privacy: "Only your question goes to the AI. Leave out names, contact details, passwords, documents and bank information.",
    start: "Choose the destination where you operate, enter your business details and select one main service. Register separately for each destination.",
    service: "After registration you’ll see a checklist for your service. Prepare what’s included, where you meet guests and when you can operate.",
    activate: "Registration is private. You’ll need to verify ownership, prices, availability and payouts before accepting bookings. This form never takes a payment.",
    price: "Keep your current price, currency, pricing unit and mandatory fees ready. You decide your rate and confirm it before sales open.",
    other: "Choose a question below for help. For corrections or to stop emails, use the support address on this page.",
    choices: ["How do I join?", "What should I prepare?", "When can I accept bookings?", "How do I set prices?"],
  },
  th: {
    title: "ถาม AI เรื่องการลงทะเบียน", ask: "ถามคำถามทั่วไป", send: "ถาม", busy: "กำลังตรวจสอบ…",
    privacy: "ระบบจะส่งเฉพาะคำถามไปยัง AI กรุณาอย่าใส่ชื่อ ข้อมูลติดต่อ รหัสผ่าน เอกสาร หรือข้อมูลธนาคาร",
    start: "เลือกพื้นที่ที่ให้บริการ กรอกข้อมูลธุรกิจและเลือกบริการหลักหนึ่งอย่าง หากให้บริการหลายพื้นที่ให้ลงทะเบียนแยกกัน",
    service: "หลังลงทะเบียน คุณจะเห็นรายการสิ่งที่ต้องเตรียมสำหรับบริการของคุณ เตรียมข้อมูลสิ่งที่รวมในราคา จุดนัดพบ และวันที่ให้บริการได้",
    activate: "ข้อมูลการลงทะเบียนเป็นข้อมูลส่วนตัว ต้องยืนยันความเป็นเจ้าของ ราคา วันว่าง และช่องทางรับเงินก่อนเปิดรับจอง แบบฟอร์มนี้ไม่รับชำระเงิน",
    price: "เตรียมราคาปัจจุบัน สกุลเงิน หน่วยราคา และค่าธรรมเนียมที่ต้องชำระ คุณกำหนดและยืนยันราคาเองก่อนเปิดขาย",
    other: "เลือกคำถามด้านล่าง หากต้องการแก้ไขข้อมูลหรือยกเลิกอีเมล ให้ติดต่อฝ่ายช่วยเหลือตามที่อยู่บนหน้านี้",
    choices: ["สมัครอย่างไร", "ต้องเตรียมอะไร", "เริ่มรับจองได้เมื่อไร", "ตั้งราคาอย่างไร"],
  },
  id: {
    title: "Tanya panduan AI", ask: "Ajukan pertanyaan umum", send: "Tanya", busy: "Memeriksa…",
    privacy: "Hanya pertanyaan Anda yang dikirim ke AI. Jangan sertakan nama, kontak, kata sandi, dokumen, atau data bank.",
    start: "Pilih lokasi usaha, isi data usaha, lalu pilih satu layanan utama. Daftarkan setiap lokasi secara terpisah.",
    service: "Setelah mendaftar, Anda akan melihat daftar persiapan untuk layanan Anda. Siapkan rincian layanan, tempat pertemuan, dan jadwal.",
    activate: "Data pendaftaran bersifat pribadi. Sebelum menerima pemesanan, verifikasi kepemilikan, harga, ketersediaan, dan pencairan dana. Formulir ini tidak menerima pembayaran.",
    price: "Siapkan harga terkini, mata uang, satuan harga, dan biaya wajib. Anda menetapkan dan mengonfirmasi harga sebelum penjualan dibuka.",
    other: "Pilih pertanyaan di bawah ini. Untuk memperbaiki data atau berhenti menerima email, hubungi alamat dukungan di halaman ini.",
    choices: ["Bagaimana cara mendaftar?", "Apa yang harus disiapkan?", "Kapan bisa menerima pesanan?", "Bagaimana menentukan harga?"],
  },
  vi: {
    title: "Hỏi trợ lý AI", ask: "Đặt câu hỏi chung", send: "Hỏi", busy: "Đang kiểm tra…",
    privacy: "Chỉ câu hỏi của bạn được gửi cho AI. Không gửi tên, thông tin liên hệ, mật khẩu, giấy tờ hoặc thông tin ngân hàng.",
    start: "Chọn nơi kinh doanh, nhập thông tin doanh nghiệp và chọn một dịch vụ chính. Đăng ký riêng cho từng điểm đến.",
    service: "Sau khi đăng ký, bạn sẽ thấy danh sách cần chuẩn bị cho dịch vụ. Hãy chuẩn bị nội dung dịch vụ, điểm hẹn và lịch phục vụ.",
    activate: "Thông tin đăng ký được giữ riêng tư. Bạn cần xác minh quyền sở hữu, giá, lịch trống và cách nhận tiền trước khi nhận đặt chỗ. Biểu mẫu này không thu tiền.",
    price: "Chuẩn bị giá hiện tại, loại tiền, đơn vị tính giá và các khoản phí bắt buộc. Bạn tự đặt và xác nhận giá trước khi mở bán.",
    other: "Chọn câu hỏi bên dưới. Để sửa thông tin hoặc ngừng nhận email, vui lòng liên hệ địa chỉ hỗ trợ trên trang này.",
    choices: ["Đăng ký thế nào?", "Cần chuẩn bị gì?", "Khi nào có thể nhận đặt chỗ?", "Đặt giá thế nào?"],
  },
};

const topics = ["start", "service", "activate", "price"] as const;
type Reply = typeof topics[number] | "other" | "privacy";
function answer(topic: unknown): Reply {
  switch (topic) {
    case "price": case "privacy": return topic;
    case "dates": case "service": return "service";
    case "start": case "company": case "referral": return "start";
    case "activate": case "payouts": case "claim": return "activate";
    default: return "other";
  }
}

export function RegionalGuide({ language }: { language: RegionalLanguage }) {
  const t = content[language];
  const [reply, setReply] = useState<Reply>();
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const question = String(new FormData(form).get("question") ?? "").trim();
    if (!question || active.current) return;
    if (hasPrivateDetails(question)) { form.reset(); setReply("privacy"); return; }
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    try {
      const r = await fetch("/api/operator-guide", {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language, market: "regional", question }),
      });
      setReply(r.ok ? answer((await r.json()).topic) : "other");
    } catch { if (!controller.signal.aborted) setReply("other"); }
    finally { active.current = null; setPending(false); }
  }
  return <details className="mt-7 rounded-2xl border border-teal-100 bg-white p-5 text-navy-800 sm:p-7">
    <summary className="cursor-pointer font-semibold text-teal-800">
      <MessageCircle size={19} className="mx-2 inline" aria-hidden="true" />{t.title}
    </summary>
    <div className="mt-4 flex flex-wrap gap-2">
      {topics.map((key, i) => <button key={key} type="button" disabled={pending}
        className="min-h-11 rounded-xl bg-cream-100 px-3 py-2 text-left text-sm font-medium hover:bg-teal-100"
        onClick={() => setReply(key)}>{t.choices[i]}</button>)}
    </div>
    <div aria-live="polite">{!pending && reply && <p className="my-4 rounded-lg bg-teal-50 p-4">{t[reply]}</p>}</div>
    <form className="mt-4" onSubmit={ask} method="post" action="/api/operator-guide">
      <label className="font-medium" htmlFor="regional-question">{t.ask}</label>
      <p id="question-privacy" className="my-2 text-sm text-navy-600">{t.privacy}</p>
      <div className="flex gap-2">
        <input id="regional-question" maxLength={600} required name="question" autoComplete="off" aria-describedby="question-privacy"
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-navy-200 px-3" disabled={pending} />
        <button className="min-h-11 rounded-xl bg-teal-700 px-5 font-semibold text-white" disabled={pending}>{pending ? t.busy : t.send}</button>
      </div>
    </form>
  </details>;
}
