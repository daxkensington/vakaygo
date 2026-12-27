import type { Metadata } from "next";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { PhuketPilot } from "./phuket-pilot";

const url = "https://vakaygo.com/for-businesses/phuket";
const title = "Phuket Tours & Transfers | VakayGo Business Pilot";
const description = "Run tours or transfers in Phuket? Join the VakayGo pilot and prepare your service profile in English or Thai with optional AI help.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url },
};

export default function PhuketPage() {
  return <><Header /><PhuketPilot /><Footer /></>;
}
