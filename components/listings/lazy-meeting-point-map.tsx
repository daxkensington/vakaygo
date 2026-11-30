"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

const MeetingPointMap = dynamic(
  () => import("@/components/listings/meeting-point-map").then((module) => module.MeetingPointMap),
  { ssr: false, loading: () => <MapPlaceholder /> },
);

type Props = {
  lat: number;
  lng: number;
  note?: string;
  title?: string;
};

function MapPlaceholder() {
  return <div className="mt-8 min-h-[244px]"><div className="mb-4 h-7 w-40 animate-pulse rounded bg-cream-100" aria-hidden="true" /><div className="h-[200px] w-full animate-pulse rounded-2xl bg-cream-100" aria-hidden="true" /></div>;
}

export function LazyMeetingPointMap(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(() => typeof window !== "undefined" && typeof IntersectionObserver !== "function");

  useEffect(() => {
    const element = container.current;
    if (!element || nearViewport || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setNearViewport(true);
      observer.disconnect();
    }, { rootMargin: "300px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [nearViewport]);

  return (
    <div ref={container}>
      {nearViewport ? <MeetingPointMap {...props} /> : <MapPlaceholder />}
    </div>
  );
}
