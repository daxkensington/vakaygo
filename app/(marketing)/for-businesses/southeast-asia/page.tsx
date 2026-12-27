import type { Metadata } from "next";
import Link from "next/link";
import { MapPin } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { CANONICAL_ORIGIN } from "@/lib/canonical-host";
import { isRegionalMarket, regionalMarkets, regionalSlugs, registrationLink } from "@/lib/regional-registration";
import { Registration } from "./registration";
import { RegionalGuide } from "./regional-guide";

const canonical = CANONICAL_ORIGIN + "/for-businesses/southeast-asia";
const tabs = { en: "English", th: "ไทย", id: "Bahasa Indonesia", vi: "Tiếng Việt" };
const choose = { en: "Where do you operate?", th: "ธุรกิจของคุณอยู่ที่ไหน", id: "Di mana usaha Anda beroperasi?", vi: "Doanh nghiệp của bạn hoạt động ở đâu?" };
const names = { krabi: "กระบี่", "koh-samui": "เกาะสมุย", bangkok: "กรุงเทพฯ", bali: "Bali", "da-nang": "Đà Nẵng" };

type Params = Promise<{ market?: string; lang?: string; via?: string }>;

// Keep referral sources and any other incoming fields out of social previews.
export async function generateMetadata({ searchParams }: { searchParams: Params }): Promise<Metadata> {
  const { market, lang } = await searchParams;
  const selected = isRegionalMarket(market) ? market : null;
  const language = selected && lang === regionalMarkets[selected].language ? lang : "en";
  const place = !selected ? "Southeast Asia" : language === "en" ? regionalMarkets[selected].name : names[selected];
  const [title, description, locale] = {
    en: [`Register your business in ${place} | VakayGo`, "Register interest for free before launch. Choose your service and get a setup checklist. Your registration stays private.", "en_US"],
    th: [`ลงทะเบียนธุรกิจใน${place} | VakayGo`, "แจ้งความสนใจล่วงหน้าฟรีก่อนเปิดตัว เลือกบริการเพื่อรับรายการสิ่งที่ต้องเตรียม ข้อมูลของคุณจะไม่เผยแพร่ต่อสาธารณะ", "th_TH"],
    id: [`Daftarkan usaha Anda di ${place} | VakayGo`, "Daftarkan minat Anda secara gratis sebelum peluncuran. Pilih layanan untuk mendapatkan daftar persiapan. Data Anda tetap pribadi.", "id_ID"],
    vi: [`Đăng ký doanh nghiệp tại ${place} | VakayGo`, "Đăng ký quan tâm miễn phí trước khi ra mắt. Chọn dịch vụ để nhận danh sách việc cần chuẩn bị. Thông tin đăng ký được giữ riêng tư.", "vi_VN"],
  }[language];
  const url = selected ? CANONICAL_ORIGIN + registrationLink(selected, language, "direct") : canonical;
  return {
    title: { absolute: title }, description, alternates: { canonical },
    openGraph: { title, description, url, locale, siteName: "VakayGo", type: "website" },
    twitter: { title, description, card: "summary" },
  };
}

export default async function RegionalPage({ searchParams }: { searchParams: Params }) {
  const query = await searchParams;
  const market = isRegionalMarket(query.market) ? query.market : "krabi";
  const local = regionalMarkets[market].language;
  const language = query.lang === local ? local : "en";
  const source = query.via === "partner" || query.via === "referral" ? query.via : "direct";
  const via = source === "direct" ? "" : "&via=" + source;
  return <><Header /><main lang={language} className="min-h-screen bg-cream-50 px-4 pb-16 pt-24 text-navy-800 sm:px-6 md:pt-28">
    <div className="mx-auto max-w-6xl">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold text-teal-800"><MapPin aria-hidden="true" size={18} />{choose[language]}</p>
        <nav aria-label="Language" className="flex gap-1 rounded-full border border-cream-300 bg-white p-1">
          {(["en", local] as const).map(lang => <Link key={lang} lang={lang} scroll={false} href={registrationLink(market, lang, source)}
            aria-current={lang === language ? "page" : undefined}
            className="inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold hover:bg-cream-100 aria-[current]:bg-navy-800 aria-[current]:text-white">{tabs[lang]}</Link>)}
        </nav>
      </div>
      <nav aria-label="Destination" className="mb-8 flex flex-wrap gap-2">
        <Link className="inline-flex min-h-11 items-center rounded-full border border-cream-300 bg-white px-4 text-sm font-semibold hover:border-teal-600"
          href={"/for-businesses/phuket?lang=" + (language === "th" ? "th" : "en") + via}>{language === "th" ? "ภูเก็ต" : "Phuket"}</Link>
        {regionalSlugs.map(slug => {
          const m = regionalMarkets[slug];
          return <Link key={slug} prefetch={false} scroll={false} href={registrationLink(slug, language === m.language ? language : "en", source)}
            aria-current={slug === market ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-full border border-cream-300 bg-white px-4 text-sm font-semibold hover:border-teal-600 aria-[current]:border-teal-700 aria-[current]:bg-teal-700 aria-[current]:text-white">
            {language === m.language ? names[slug] : m.name}
          </Link>;
        })}
      </nav>
      <Registration key={market + language + source} market={market} language={language} source={source} />
      <RegionalGuide key={market + language} language={language} />
    </div>
  </main><Footer /></>;
}
