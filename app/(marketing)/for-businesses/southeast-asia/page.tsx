import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, MapPin } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { CANONICAL_ORIGIN } from "@/lib/canonical-host";
import { isRegionalMarket, regionalCountries, regionalMarkets, regionalSlugs, registrationLink, type RegionalSource } from "@/lib/regional-registration";
import { Registration } from "./registration";
import { RegionalGuide } from "./regional-guide";

const canonical = CANONICAL_ORIGIN + "/for-businesses/southeast-asia";
const tabs = { en: "English", th: "ไทย", id: "Bahasa Indonesia", vi: "Tiếng Việt" };
const change = { en: "Change destination", th: "เปลี่ยนพื้นที่", id: "Ganti lokasi", vi: "Đổi địa điểm" };

type Params = Promise<{ market?: string; lang?: string; via?: string }>;

// Keep referral sources and any other incoming fields out of social previews.
export async function generateMetadata({ searchParams }: { searchParams: Params }): Promise<Metadata> {
  const { market, lang } = await searchParams;
  const selected = isRegionalMarket(market) ? market : null;
  const language = selected && lang === regionalMarkets[selected].language ? lang : "en";
  const place = !selected ? "Southeast Asia" : language !== "en" ? regionalMarkets[selected].localName
    : selected === "philippines" ? "the Philippines" : regionalMarkets[selected].name;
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

const groups = regionalCountries.map(country => ({
  country, markets: regionalSlugs.filter(slug => regionalMarkets[slug].country === country),
}));
const otherAreas = { thailand: "Other areas in Thailand", vietnam: "Other areas in Vietnam" };
const areaLink = "inline-flex min-h-11 items-center rounded-xl border border-teal-200 bg-teal-50/60 px-3 py-2 text-sm font-semibold text-teal-800 hover:bg-teal-100 focus-visible:outline-teal-700";

function CountryPicker({ source }: { source: RegionalSource }) {
  const via = source === "direct" ? "" : "&via=" + source;
  return <div className="mx-auto max-w-5xl">
    <p className="flex items-center gap-2 font-semibold text-teal-800"><MapPin aria-hidden="true" size={18} />Southeast Asia · Business registration</p>
    <h1 className="mt-3 text-balance text-3xl leading-tight sm:text-5xl">Where does your business operate?</h1>
    <p className="mt-4 max-w-2xl text-navy-600">Choose your country or service area to register interest before launch. Your details stay private. Registration does not publish a listing or open bookings.</p>
    <nav className="mt-7 space-y-4" aria-label="Destination">
      <div className="grid gap-4 lg:grid-cols-3">
        {groups.filter(group => group.markets.length > 1).map(({ country, markets }) =>
          <section key={country} aria-label={country} className="rounded-2xl border border-cream-300 bg-white p-5">
            <h2 className="text-2xl font-bold">{country}</h2>
            <p className="my-3 text-sm text-navy-600">{country === "Indonesia"
              ? "Choose Bali or your local time zone. WIB is UTC+7, WITA is UTC+8 and WIT is UTC+9."
              : "Select a destination below or choose other areas."}</p>
            <div className="flex flex-wrap gap-2">
              {country === "Thailand" && <Link className={areaLink} href={"/for-businesses/phuket?lang=en" + via}>Phuket</Link>}
              {markets.map(slug => <Link key={slug} className={areaLink} prefetch={false} href={registrationLink(slug, "en", source)}>
                {slug === "thailand" || slug === "vietnam" ? otherAreas[slug] : regionalMarkets[slug].name}
              </Link>)}
            </div>
          </section>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {groups.filter(group => group.markets.length === 1).map(({ country, markets }) =>
          <Link key={country} href={registrationLink(markets[0], "en", source)} prefetch={false}
            className="flex min-h-16 items-center justify-between gap-2 rounded-2xl border border-cream-300 bg-white px-5 py-3 font-semibold hover:border-teal-600 focus-visible:outline-teal-700">
            {country}<ArrowRight size={18} aria-hidden="true" className="text-teal-700" />
          </Link>)}
      </div>
    </nav>
    <p className="mt-6 max-w-2xl text-sm text-navy-600">Serve more than one area? Register separately for each one. Setup emails are limited to the area you select and its local working hours.</p>
  </div>;
}

export default async function RegionalPage({ searchParams }: { searchParams: Params }) {
  const query = await searchParams;
  const source = query.via === "partner" || query.via === "referral" ? query.via : "direct";
  const market = query.market;
  const layout = "min-h-screen bg-cream-50 px-4 pb-16 pt-24 text-navy-800 sm:px-6 md:pt-28";
  if (!isRegionalMarket(market)) return <><Header /><main className={layout}>
    <CountryPicker source={source} />
  </main><Footer /></>;

  const local = regionalMarkets[market].language;
  const language = query.lang === local ? local : "en";
  const back = "/for-businesses/southeast-asia" + (source === "direct" ? "" : "?via=" + source);
  return <><Header /><main lang={language} className={layout}>
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link href={back} className="inline-flex min-h-11 items-center gap-2 font-semibold text-teal-800 hover:underline">
          <ArrowLeft aria-hidden="true" size={18} />{change[language]}
        </Link>
        {local !== "en" && <nav aria-label="Language" className="flex gap-1 rounded-full border border-cream-300 bg-white p-1">
          {(["en", local] as const).map(lang => <Link key={lang} lang={lang} scroll={false} href={registrationLink(market, lang, source)}
            aria-current={lang === language ? "page" : undefined}
            className="inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold hover:bg-cream-100 aria-[current]:bg-navy-800 aria-[current]:text-white">{tabs[lang]}</Link>)}
        </nav>}
      </div>
      <Registration key={market + language + source} market={market} language={language} source={source} />
      <RegionalGuide key={market + language} language={language} />
    </div>
  </main><Footer /></>;
}
