import type { Metadata } from "next";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { CANONICAL_ORIGIN } from "@/lib/canonical-host";
import { PhuketPilot } from "./phuket-pilot";

const url = `${CANONICAL_ORIGIN}/for-businesses/phuket`;
const title = "Phuket Tours & Transfers | VakayGo Business Pilot";
const description = "Run tours or transfers in Phuket? Register interest before launch and prepare a private service profile in English or Thai with optional AI help.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, siteName: "VakayGo", type: "website" },
  twitter: { title, description, card: "summary" },
};

export default function PhuketPage() {
  return <><Header /><PhuketPilot /><Footer /></>;
}
