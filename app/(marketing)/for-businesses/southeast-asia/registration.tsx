"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ClipboardList, Copy, LockKeyhole, MapPin } from "lucide-react";
import {
  regionalMarkets, registrationLink, type RegionalLanguage, type RegionalMarket, type RegionalSource,
} from "@/lib/regional-registration";

type Props = { market: RegionalMarket; language: RegionalLanguage; source: RegionalSource };
const services = ["stay", "tour", "excursion", "dining", "spa", "transport", "transfer", "other"] as const;
type Service = (typeof services)[number];

const en = {
  stage: "Before launch",
  title: (place: string) => `Get your business ready for VakayGo in ${place}`,
  intro: "Tell us what you offer and get a short checklist for your service. Keep your prices and payment details private.",
  limits: "This private form records interest only. It does not publish a listing, verify ownership or open bookings or payments.",
  form: "Register your interest",
  name: "Your name", business: "Business name", email: "Business email", service: "Main service", choose: "Choose one service",
  labels: { stay: "Accommodation", tour: "Guided tours", excursion: "Excursions and activities", dining: "Dining", spa: "Spa and wellness", transport: "Transport or rentals", transfer: "Transfers", other: "Other" },
  consent: (place: string) => `I agree to receive emails from VakayGo only about setting up my business in ${place}, Monday to Friday, 09:00–17:00 local time in ${place}.`,
  send: "Register interest", pending: "Submitting…",
  invalid: "Check each field and the email consent box before submitting.",
  error: "We couldn’t confirm your registration. Please try again.",
  slow: "Too many requests. Please wait a little and try again.",
  thanks: "Thank you for your interest",
  checklist: (place: string) => `Your checklist for ${place}`,
  share: (place: string) => `Know another business in ${place}?`,
  shareHelp: "You can share this registration link with them. It contains no contact details.",
  link: "Referral link", copy: "Copy link", copied: "Link copied", manual: "Select the link above and copy it manually.",
  support: "To correct your details or stop these emails, write to",
  privacy: "Privacy policy",
  tasks: {
    stay: ["Choose one room or unit and note the bed layout and guest limit.", "List check-in times, amenities and dates when the room is unavailable."],
    tour: ["Outline one route, meeting point and duration.", "Note group size, what’s included and when weather may change the route."],
    dining: ["Pick one dining experience and note seating times and table capacity.", "List dishes, allergens and dietary options you can accommodate."],
    spa: ["Choose a treatment and note its duration and what it includes.", "Check staff availability, preparation instructions and any restrictions."],
    transport: ["Describe the route or rental area and vehicle type.", "Check passenger and luggage limits, pickup instructions and waiting times."],
    other: ["Describe one service, what it includes and who it suits.", "Check capacity, available days and cancellation terms."],
  },
};

const copy: Record<RegionalLanguage, typeof en> = {
  en,
  th: {
    stage: "ก่อนเปิดให้บริการ",
    title: place => `เตรียมธุรกิจของคุณใน${place}ให้พร้อมสำหรับ VakayGo`,
    intro: "บอกเราว่าคุณให้บริการอะไร แล้วรับรายการสิ่งที่ควรเตรียมสำหรับบริการของคุณ กรุณาอย่าส่งราคาหรือข้อมูลการชำระเงิน",
    limits: "แบบฟอร์มนี้ใช้แจ้งความสนใจเป็นการส่วนตัวเท่านั้น ไม่มีการเผยแพร่รายการ ยืนยันสิทธิ์เจ้าของ หรือเปิดรับจองและชำระเงิน",
    form: "ลงทะเบียนแสดงความสนใจ",
    name: "ชื่อของคุณ", business: "ชื่อธุรกิจ", email: "อีเมลธุรกิจ", service: "บริการหลัก", choose: "เลือกหนึ่งบริการ",
    labels: { stay: "ที่พัก", tour: "ทัวร์พร้อมไกด์", excursion: "ทริปและกิจกรรม", dining: "ร้านอาหาร", spa: "สปาและสุขภาพ", transport: "บริการเดินทางหรือเช่ารถ", transfer: "บริการรับส่ง", other: "อื่น ๆ" },
    consent: place => `ฉันยินยอมให้ VakayGo ส่งอีเมลเฉพาะเรื่องการตั้งค่าธุรกิจของฉันใน${place} วันจันทร์ถึงวันศุกร์ เวลา 09:00–17:00 น. ตามเวลาท้องถิ่นของ${place}`,
    send: "แจ้งความสนใจ", pending: "กำลังส่ง…",
    invalid: "กรุณาตรวจข้อมูลทุกช่องและทำเครื่องหมายยินยอมรับอีเมลก่อนส่ง",
    error: "ยังยืนยันการลงทะเบียนไม่ได้ กรุณาลองอีกครั้ง",
    slow: "มีคำขอมากเกินไป กรุณารอสักครู่แล้วลองอีกครั้ง",
    thanks: "ขอบคุณที่สนใจ",
    checklist: place => `สิ่งที่ควรเตรียมสำหรับธุรกิจใน${place}`,
    share: place => `รู้จักผู้ประกอบการรายอื่นใน${place}ไหม`,
    shareHelp: "คุณส่งลิงก์ลงทะเบียนนี้ให้พวกเขาได้ ลิงก์นี้ไม่มีข้อมูลติดต่อของคุณ",
    link: "ลิงก์แนะนำโครงการ", copy: "คัดลอกลิงก์", copied: "คัดลอกลิงก์แล้ว", manual: "กรุณาเลือกลิงก์ด้านบนแล้วคัดลอกด้วยตนเอง",
    support: "หากต้องการแก้ไขข้อมูลหรือหยุดรับอีเมล โปรดติดต่อ",
    privacy: "นโยบายความเป็นส่วนตัว",
    tasks: {
      stay: ["เลือกห้องพักหนึ่งประเภท ระบุรูปแบบเตียงและจำนวนผู้เข้าพักสูงสุด", "ระบุเวลาเช็กอิน สิ่งอำนวยความสะดวก และวันที่ห้องไม่ว่าง"],
      tour: ["เลือกหนึ่งเส้นทาง ระบุจุดนัดพบและระยะเวลา", "ระบุจำนวนคนต่อกลุ่ม สิ่งที่รวมในทริป และเงื่อนไขการเปลี่ยนเส้นทางตามสภาพอากาศ"],
      dining: ["เลือกชุดอาหารหรือรูปแบบบริการ ระบุรอบเวลาและจำนวนที่นั่งต่อโต๊ะ", "ระบุเมนู สารก่อภูมิแพ้ และอาหารสำหรับผู้มีข้อจำกัดด้านอาหาร"],
      spa: ["เลือกบริการหนึ่งรายการ ระบุระยะเวลาและสิ่งที่รวมอยู่ด้วย", "ตรวจตารางพนักงาน วิธีเตรียมตัว และข้อจำกัดของบริการ"],
      transport: ["ระบุเส้นทางหรือพื้นที่ให้เช่าและประเภทรถ", "ตรวจจำนวนผู้โดยสารและสัมภาระที่รองรับ จุดรับ และเวลารอ"],
      other: ["อธิบายบริการหนึ่งรายการ สิ่งที่รวมอยู่ด้วย และกลุ่มลูกค้าที่เหมาะสม", "ตรวจจำนวนลูกค้าที่รับได้ วันให้บริการ และเงื่อนไขการยกเลิก"],
    },
  },
  id: {
    stage: "Sebelum peluncuran",
    title: place => `Siapkan usaha Anda di ${place} untuk VakayGo`,
    intro: "Ceritakan layanan yang Anda tawarkan untuk mendapatkan daftar persiapan. Jangan sertakan harga atau data pembayaran.",
    limits: "Formulir pribadi ini hanya mencatat minat. Data usaha belum dipublikasikan, kepemilikan belum diverifikasi, dan pemesanan serta pembayaran belum dibuka.",
    form: "Daftarkan minat Anda",
    name: "Nama Anda", business: "Nama usaha", email: "Email usaha", service: "Layanan utama", choose: "Pilih satu layanan",
    labels: { stay: "Akomodasi", tour: "Tur berpemandu", excursion: "Wisata dan aktivitas", dining: "Kuliner", spa: "Spa dan kebugaran", transport: "Transportasi atau sewa kendaraan", transfer: "Antar jemput", other: "Lainnya" },
    consent: place => `Saya setuju menerima email dari VakayGo hanya tentang penyiapan usaha saya di ${place}, Senin sampai Jumat pukul 09:00–17:00 waktu setempat di ${place}.`,
    send: "Daftarkan minat", pending: "Mengirim…",
    invalid: "Periksa semua kolom dan centang persetujuan email sebelum mengirim.",
    error: "Kami belum dapat mengonfirmasi pendaftaran Anda. Silakan coba lagi.",
    slow: "Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.",
    thanks: "Terima kasih atas minat Anda",
    checklist: place => `Daftar persiapan untuk ${place}`,
    share: place => `Kenal pemilik usaha lain di ${place}?`,
    shareHelp: "Anda bisa membagikan tautan pendaftaran ini kepada mereka. Tautan ini tidak memuat informasi kontak Anda.",
    link: "Tautan rujukan", copy: "Salin tautan", copied: "Tautan disalin", manual: "Pilih tautan di atas dan salin secara manual.",
    support: "Untuk memperbarui data atau berhenti menerima email ini, hubungi",
    privacy: "Kebijakan privasi",
    tasks: {
      stay: ["Pilih satu kamar atau unit. Catat susunan tempat tidur dan kapasitas tamu.", "Catat waktu check-in, fasilitas, dan tanggal saat kamar tidak tersedia."],
      tour: ["Tentukan satu rute, titik temu, dan durasi.", "Catat kapasitas grup, fasilitas yang termasuk, dan kemungkinan perubahan rute akibat cuaca."],
      dining: ["Pilih satu pengalaman kuliner. Catat jam layanan dan kapasitas setiap meja.", "Cantumkan menu, alergen, dan pilihan untuk kebutuhan diet khusus."],
      spa: ["Pilih satu perawatan. Catat durasi dan layanan yang termasuk.", "Periksa jadwal terapis, persiapan tamu, dan batasan perawatan."],
      transport: ["Tentukan rute atau area sewa dan jenis kendaraan.", "Periksa kapasitas penumpang dan bagasi, petunjuk penjemputan, dan waktu tunggu."],
      other: ["Jelaskan satu layanan, apa saja yang termasuk, dan siapa yang cocok menggunakannya.", "Periksa kapasitas, hari layanan, dan ketentuan pembatalan."],
    },
  },
  vi: {
    stage: "Trước khi ra mắt",
    title: place => `Chuẩn bị cho doanh nghiệp của bạn tại ${place} trên VakayGo`,
    intro: "Hãy chọn dịch vụ của bạn để nhận danh sách những việc cần chuẩn bị. Đừng gửi giá hoặc thông tin thanh toán.",
    limits: "Biểu mẫu riêng tư này chỉ ghi nhận sự quan tâm. Việc đăng ký không đăng dịch vụ công khai, xác minh quyền sở hữu hay mở tính năng đặt chỗ và thanh toán.",
    form: "Đăng ký quan tâm",
    name: "Tên của bạn", business: "Tên doanh nghiệp", email: "Email doanh nghiệp", service: "Dịch vụ chính", choose: "Chọn một dịch vụ",
    labels: { stay: "Lưu trú", tour: "Tour có hướng dẫn viên", excursion: "Dã ngoại và hoạt động", dining: "Ẩm thực", spa: "Spa và chăm sóc sức khỏe", transport: "Vận tải hoặc cho thuê xe", transfer: "Đưa đón", other: "Khác" },
    consent: place => `Tôi đồng ý nhận email từ VakayGo chỉ về việc thiết lập thông tin doanh nghiệp của tôi tại ${place}, từ thứ Hai đến thứ Sáu, 09:00–17:00 theo giờ địa phương tại ${place}.`,
    send: "Đăng ký quan tâm", pending: "Đang gửi…",
    invalid: "Hãy kiểm tra các trường thông tin và chọn ô đồng ý nhận email trước khi gửi.",
    error: "Chưa thể xác nhận đăng ký của bạn. Vui lòng thử lại.",
    slow: "Quá nhiều yêu cầu. Hãy đợi một lát rồi thử lại.",
    thanks: "Cảm ơn bạn đã quan tâm",
    checklist: place => `Những việc cần chuẩn bị tại ${place}`,
    share: place => `Bạn có biết doanh nghiệp nào khác ở ${place} không?`,
    shareHelp: "Bạn có thể chia sẻ liên kết đăng ký này với họ. Liên kết không chứa thông tin liên hệ của bạn.",
    link: "Liên kết giới thiệu", copy: "Sao chép liên kết", copied: "Đã sao chép liên kết", manual: "Chọn liên kết ở trên rồi sao chép thủ công.",
    support: "Để sửa thông tin hoặc ngừng nhận email này, vui lòng liên hệ",
    privacy: "Chính sách quyền riêng tư",
    tasks: {
      stay: ["Chọn một phòng hoặc căn lưu trú. Ghi lại cách bố trí giường và số khách tối đa.", "Liệt kê giờ nhận phòng, tiện nghi và những ngày phòng không còn trống."],
      tour: ["Chọn một lộ trình, điểm hẹn và thời lượng.", "Ghi lại số khách tối đa, các dịch vụ đi kèm và trường hợp cần đổi lộ trình do thời tiết."],
      dining: ["Chọn một trải nghiệm ẩm thực, ghi rõ khung giờ và số khách mỗi bàn.", "Liệt kê món ăn, các chất gây dị ứng và lựa chọn cho khách có chế độ ăn đặc biệt."],
      spa: ["Chọn một liệu trình và nêu thời lượng cùng các dịch vụ đi kèm.", "Kiểm tra lịch nhân viên, cách chuẩn bị và các hạn chế của liệu trình."],
      transport: ["Ghi lại lộ trình hoặc khu vực cho thuê và loại xe.", "Kiểm tra số khách, giới hạn hành lý, hướng dẫn đón khách và thời gian chờ."],
      other: ["Mô tả một dịch vụ, nội dung đi kèm và đối tượng phù hợp.", "Kiểm tra sức chứa, ngày hoạt động và điều kiện hủy."],
    },
  },
};

const destinationTips: Record<RegionalMarket, readonly [english: string, local?: string]> = {
  bangkok: ["Note the nearest transit stop and which entrance guests should use in Bangkok.", "ระบุสถานีรถไฟฟ้าที่ใกล้ที่สุดและทางเข้าที่ลูกค้าควรใช้ในกรุงเทพฯ"],
  krabi: ["Name the exact area in Krabi and check whether seasonal conditions change access.", "ระบุพื้นที่ให้บริการในกระบี่ให้ชัดเจน และตรวจว่าแต่ละฤดูกาลมีผลต่อการเดินทางหรือไม่"],
  "koh-samui": ["Identify the beach or district on Koh Samui and the closest landmark.", "ระบุชื่อหาดหรือย่านบนเกาะสมุยและจุดสังเกตใกล้เคียง"],
  bali: ["Specify the village or district in Bali and check for closures during local holidays.", "Sebutkan desa atau kecamatan di Bali dan periksa jadwal tutup pada hari raya setempat."],
  "da-nang": ["Specify the area you serve in Da Nang and whether your service extends to Hoi An.", "Nêu rõ khu vực phục vụ tại Đà Nẵng và cho biết dịch vụ có áp dụng tại Hội An không."],
  thailand: [
    "Name the province and district in Thailand. Add a nearby landmark and the Thai spelling so guests can find you.",
    "ระบุจังหวัดและอำเภอหรือเขต พร้อมจุดสังเกตใกล้เคียงและชื่อสถานที่ภาษาไทยเพื่อให้ลูกค้าหาได้ง่าย",
  ],
  vietnam: [
    "Give the city or province in Vietnam and the local place name with Vietnamese accents so guests can find it on a map.",
    "Ghi rõ tỉnh hoặc thành phố và tên địa điểm bằng tiếng Việt có dấu để khách dễ tìm trên bản đồ.",
  ],
  "indonesia-west": [
    "Name the city and island in western Indonesia. Mark meeting and opening times in WIB.",
    "Cantumkan kota dan pulau di Indonesia bagian barat. Tulis waktu pertemuan dan jam buka dalam WIB.",
  ],
  "indonesia-central": [
    "Name the island and district in central Indonesia. Use WITA for local times and note any ferry connections guests need.",
    "Cantumkan pulau dan kabupaten di Indonesia bagian tengah. Gunakan WITA untuk waktu setempat dan sebutkan sambungan feri yang diperlukan.",
  ],
  "indonesia-east": [
    "Name the island and nearest town in eastern Indonesia. Use WIT and explain how guests reach you from the nearest port or airport.",
    "Cantumkan pulau dan kota terdekat di Indonesia bagian timur. Gunakan WIT dan jelaskan cara menuju lokasi dari pelabuhan atau bandara terdekat.",
  ],
  brunei: ["Name the district in Brunei and the nearest landmark. For riverside locations, specify the jetty or road entrance."],
  cambodia: ["Name the city and province in Cambodia. Include a nearby landmark and the Khmer name of the meeting point."],
  laos: ["Name the town and province in Laos. Explain how guests reach you and whether access changes during the wet season."],
  malaysia: ["Specify the state and town in Malaysia. Include the exact terminal or entrance if guests arrive by train, ferry or plane."],
  myanmar: ["Name the township and region or state in Myanmar. Note how you will communicate any changes to access or opening hours."],
  philippines: ["Name the island, municipality and barangay in the Philippines. Note any boat connections guests need to reach you."],
  singapore: ["Name the nearest MRT station and exit in Singapore. Include the building entrance, floor and unit number where relevant."],
  "timor-leste": ["Name the municipality and village in Timor-Leste. Note a nearby landmark and allow time for the last part of the journey."],
};

const indonesiaZones: Partial<Record<RegionalMarket, string>> = {
  "indonesia-west": "WIB (UTC+7)",
  "indonesia-central": "WITA (UTC+8)",
  "indonesia-east": "WIT (UTC+9)",
};

const field = "mt-1.5 min-h-12 w-full min-w-0 rounded-xl border border-navy-100 bg-white px-3 py-2.5 text-base font-normal text-navy-800 focus:border-teal-500 focus:outline-2 focus:outline-teal-100";

function ReferralLink({ market, language, place }: Pick<Props, "market" | "language"> & { place: string }) {
  const t = copy[language];
  const link = "https://vakaygo.com" + registrationLink(market, language, "referral");
  const [result, setResult] = useState<"idle" | "copied" | "manual">("idle");
  const input = useRef<HTMLInputElement>(null);
  const attempt = useRef(0);

  async function copyLink() {
    const request = ++attempt.current;
    setResult("idle");
    try {
      await navigator.clipboard.writeText(link);
      if (request === attempt.current) setResult("copied");
    } catch {
      if (request !== attempt.current) return;
      setResult("manual");
      input.current?.focus();
    }
  }

  return <div className="mt-6 border-t border-cream-200 pt-5">
    <h3 className="text-xl leading-snug">{t.share(place)}</h3>
    <p className="mt-2 text-sm leading-relaxed text-navy-600">{t.shareHelp}</p>
    <input ref={input} aria-label={t.link} className={field} readOnly value={link} onFocus={event => event.currentTarget.select()} />
    <button type="button" onClick={copyLink} className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-3 font-semibold text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 sm:w-auto">
      {result === "copied" ? <CheckCircle2 size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
      <span aria-live="polite">{result === "copied" ? t.copied : t.copy}</span>
    </button>
    {result === "manual" && <p role="status" className="mt-2 text-sm leading-relaxed text-navy-700">{t.manual}</p>}
  </div>;
}

// Never carry consent or an earlier result across destinations or language changes.
export function Registration(props: Props) {
  return <MarketForm key={`${props.market}:${props.language}:${props.source}`} {...props} />;
}

function MarketForm({ market, language: requested, source }: Props) {
  const destination = regionalMarkets[market];
  const language = requested === destination.language ? requested : "en";
  const t = copy[language];
  const [englishTip, localTip] = destinationTips[market];
  const placeName = language === "en" ? destination.name : destination.localName;
  const place = market === "philippines" && language === "en" ? `the ${placeName}` : placeName;
  const zone = indonesiaZones[market];
  const [status, setStatus] = useState<"idle" | "pending" | "invalid" | "error" | "slow">("idle");
  const [registered, setRegistered] = useState<Service | null>(null);
  const current = useRef<AbortController | null>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);
  const pending = status === "pending";
  useEffect(() => () => current.current?.abort(), []);
  useEffect(() => { if (registered) confirmation.current?.focus(); }, [registered]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (current.current || registered) return;
    const data = new FormData(event.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "").trim();
    const name = read("name");
    const businessName = read("businessName");
    const email = read("email");
    const service = services.find(key => key === read("service"));
    if (!name || name.length > 120 || !businessName || businessName.length > 200 ||
        !email || email.length > 254 || !event.currentTarget.checkValidity() ||
        !service || data.get("consent") !== "on") {
      setStatus("invalid");
      return;
    }

    const request = new AbortController();
    current.current = request;
    const timeout = setTimeout(() => request.abort(), 20000);
    setStatus("pending");
    try {
      const response = await fetch("/api/regional-interest", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
        body: JSON.stringify({ market, language, source, name, businessName, email, service, consent: true, website: read("website") }),
      });
      if (response.status === 429) setStatus("slow");
      else if (response.ok && (await response.json())?.success === true) setRegistered(service);
      else setStatus("error");
    } catch {
      setStatus("error");
    } finally {
      clearTimeout(timeout);
      current.current = null;
    }
  }

  const taskGroup = registered === "excursion" ? "tour" : registered === "transfer" ? "transport" : registered;
  return (
    <div lang={language} dir="ltr" className="grid items-start gap-6 text-navy-800 lg:grid-cols-2 lg:gap-14">
      <section className="min-w-0 lg:pt-6">
        <div className="flex flex-wrap items-center gap-3 text-sm font-semibold">
          <span className="inline-flex items-center gap-1.5 text-teal-700"><MapPin size={17} aria-hidden="true" />{placeName}</span>
          <span className="rounded-full bg-gold-100 px-3 py-1 text-gold-800">{t.stage}</span>
        </div>
        <h1 className="mt-4 text-balance text-3xl leading-tight sm:text-5xl lg:text-[3.4rem]">{t.title(place)}</h1>
        <p className="mt-4 text-base leading-relaxed text-navy-600 sm:text-lg">{t.intro}</p>
        <p className="mt-5 flex gap-3 rounded-2xl bg-teal-50 p-4 text-sm leading-relaxed text-teal-800">
          <LockKeyhole size={18} className="mt-0.5 shrink-0" aria-hidden="true" />{t.limits}
        </p>
      </section>

      <section className="min-w-0 rounded-3xl border border-cream-300 bg-white p-5 shadow-lg shadow-navy-900/5 sm:p-8">
        {registered && taskGroup ? <div id="registration-form" className="scroll-mt-28">
          <p className="flex items-center gap-2 font-semibold text-teal-700">
            <CheckCircle2 size={22} aria-hidden="true" />{t.thanks}
          </p>
          <h2 ref={confirmation} tabIndex={-1} className="mt-3 scroll-mt-28 text-balance text-2xl leading-tight sm:text-3xl">{t.checklist(place)}</h2>
          <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-gold-700">
            <ClipboardList size={17} aria-hidden="true" />{t.labels[registered]}
          </p>
          <ol className="mt-3 space-y-3">
            {[...t.tasks[taskGroup], language === "en" ? englishTip : localTip ?? englishTip].map((item, i) =>
              <li key={item} className="flex items-start gap-3 text-base leading-relaxed text-navy-600">
                <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-teal-50 text-sm font-semibold text-teal-700">{i + 1}</span>
                {item}
              </li>
            )}
          </ol>
          <ReferralLink market={market} language={language} place={place} />
        </div> : (
          <form id="registration-form" className="scroll-mt-28" method="post" action="/api/regional-interest" onSubmit={submit} aria-busy={pending}>
            <h2 className="text-2xl sm:text-3xl">{t.form}</h2>
            {zone && <p className="mt-2 text-sm leading-relaxed text-navy-600">
              {language === "id"
                ? `Pilih wilayah ini jika usaha Anda menggunakan ${zone}. Jadwal email mengikuti waktu setempat.`
                : `Choose this region if your business uses ${zone}. Email hours follow this local time.`}
            </p>}
            <fieldset disabled={pending} className="mt-5 min-w-0 space-y-4 text-sm font-semibold">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="min-w-0">{t.name}<input name="name" autoComplete="name" required maxLength={120} className={field} /></label>
                <label className="min-w-0">{t.business}<input name="businessName" autoComplete="organization" required maxLength={200} className={field} /></label>
              </div>
              <label className="block">{t.email}<input type="email" name="email" autoComplete="email" required maxLength={254} className={field} /></label>
              <label hidden aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
              <label className="block">{t.service}
                <select name="service" required defaultValue="" className={field}>
                  <option disabled value="">{t.choose}</option>
                  {services.map(s => <option key={s} value={s}>{t.labels[s]}</option>)}
                </select>
              </label>
              <label className="flex cursor-pointer gap-3 font-normal leading-relaxed text-navy-600">
                <input type="checkbox" name="consent" required autoComplete="off" className="mt-0.5 size-5 shrink-0 accent-teal-600" />
                {t.consent(place)}
              </label>
              {(status === "invalid" || status === "error" || status === "slow") && <p role="alert" className="text-red-700">{t[status]}</p>}
              <button type="submit" disabled={pending} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-3 text-base text-white hover:bg-teal-700 disabled:opacity-60">
                {pending ? t.pending : t.send}<ArrowRight size={18} aria-hidden="true" />
              </button>
            </fieldset>
          </form>
        )}
        <p className="mt-5 border-t border-cream-200 pt-4 text-sm leading-relaxed text-navy-500">
          {t.support} <a className="break-words font-semibold text-teal-700 underline" href="mailto:support@vakaygo.com">support@vakaygo.com</a>
          <Link href="/privacy" className="mt-2 block w-fit font-semibold text-teal-700 underline">{t.privacy}</Link>
        </p>
      </section>
    </div>
  );
}
