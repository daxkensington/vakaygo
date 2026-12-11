import type { Metadata } from "next";
import { staticPageMetadata } from "@/lib/page-metadata";
import { Header } from "@/components/layout/header";
export const metadata: Metadata = staticPageMetadata("/map", "Interactive destination map", "Map of stays, tours, restaurants and transport across 34 Caribbean, Latin American and Mediterranean destinations on VakayGo.");
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Header />
      <div className="pt-16">{children}</div>
    </>
  );
}
