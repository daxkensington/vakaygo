"use client";

import Image from "next/image";

import { useState, useMemo, useRef, useEffect } from "react";
import { X, ChevronLeft, ChevronRight, Play } from "lucide-react";
import { useFocusTrap } from "@/components/ui/focus-trap";
import { getImageUrl } from "@/lib/image-utils";
import { ImageWithFallback } from "@/components/shared/image-fallback";

type MediaItem = {
  id: string;
  url: string;
  alt: string | null;
  type?: string;
};

type Photo = MediaItem;

export function PhotoGallery({ photos, title, type = "tour" }: { photos: Photo[]; title: string; type?: string }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mobileIndex, setMobileIndex] = useState(0);
  const mobileTouchStartX = useRef(0);

  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, modalOpen);
  useEffect(() => {
    if (!modalOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modalRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { document.body.style.overflow = overflow; opener?.focus(); };
  }, [modalOpen]);

  // Swipe gesture state
  const touchStartX = useRef<number>(0);
  const touchCurrentX = useRef<number>(0);
  const isSwiping = useRef(false);

  // Transform all photo URLs through the proxy (never re-inject dropped legacy URLs)
  const proxiedPhotos = useMemo(
    () => photos.map((p) => ({ ...p, url: p.type === "video" ? p.url : (getImageUrl(p.url) ?? "") })),
    [photos]
  );

  const videoRef = useRef<HTMLVideoElement>(null);

  // Auto-play/pause video when modal active item changes
  useEffect(() => {
    if (videoRef.current) {
      if (modalOpen && proxiedPhotos[activeIndex]?.type === "video") {
        videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [activeIndex, modalOpen, proxiedPhotos]);

  if (proxiedPhotos.length === 0) return null;

  const displayPhotos = proxiedPhotos.length >= 5 ? proxiedPhotos.slice(0, 5) : proxiedPhotos;
  const safeMobileIndex = mobileIndex < displayPhotos.length ? mobileIndex : 0;

  const isVideo = (item: MediaItem) => item.type === "video";

  function openModal(index: number) {
    if (!proxiedPhotos[index]?.url) return;
    setActiveIndex(index);
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
  }

  function next() {
    setActiveIndex((i) => (i + 1) % proxiedPhotos.length);
  }

  function prev() {
    setActiveIndex((i) => (i - 1 + proxiedPhotos.length) % proxiedPhotos.length);
  }

  return (
    <>
      {/* Mobile shows one photo at a time; desktop shows the complete grid. */}
      <div className="mx-auto max-w-7xl px-6 mb-8">
        <div
          className={`relative rounded-3xl h-[280px] sm:h-[360px] md:h-[480px] md:grid md:gap-2 md:overflow-hidden ${displayPhotos.length === 1 ? "md:grid-cols-1" : displayPhotos.length === 2 ? "md:grid-cols-2" : displayPhotos.length === 5 ? "md:grid-cols-4 md:grid-rows-2" : "md:grid-cols-2 md:grid-rows-2"}`}
          onTouchStart={(event) => { mobileTouchStartX.current = event.touches[0].clientX; }}
          onTouchEnd={(event) => {
            const distance = event.changedTouches[0].clientX - mobileTouchStartX.current;
            if (Math.abs(distance) < 50) return;
            setMobileIndex((current) => (current + (distance < 0 ? 1 : -1) + displayPhotos.length) % displayPhotos.length);
          }}
        >
          {displayPhotos.map((photo, index) => (
            <div
              key={photo.id}
              role="button"
              tabIndex={0}
              aria-label={index === 0 ? `Open photos of ${title}` : `Open photo ${index + 1} of ${title}${index === 4 && proxiedPhotos.length > 5 ? `, +${proxiedPhotos.length - 5} more photos` : ""}`}
              className={`${index === safeMobileIndex ? "block" : "hidden"} md:block relative h-full w-full cursor-pointer overflow-hidden rounded-3xl md:rounded-none ${index === 0 && displayPhotos.length === 5 ? "md:col-span-2 md:row-span-2" : index === 0 && displayPhotos.length === 3 ? "md:row-span-2" : ""}`}
              onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openModal(index); } }}
              onClick={() => openModal(index)}
            >
              {isVideo(photo) ? <>
                <video src={photo.url} muted className="w-full h-full object-cover" />
                <div className="absolute inset-0 flex items-center justify-center bg-navy-900/20 hover:bg-navy-900/30 transition-colors">
                  <div className="w-14 h-14 bg-white/90 rounded-full flex items-center justify-center"><Play size={24} className="text-navy-700 ml-1" /></div>
                </div>
              </> : <ImageWithFallback
                src={photo.url || null}
                alt={photo.alt || title}
                type={type}
                className="absolute inset-0 hover:opacity-95 transition-opacity"
                iconSize={index === 0 ? 56 : 32}
                priority={index === 0}
                sizes={displayPhotos.length === 1 ? "100vw" : index === 0 ? "(max-width: 768px) 100vw, 50vw" : "(max-width: 768px) 100vw, 25vw"}
              />}
              {index === 4 && proxiedPhotos.length > 5 && <div className="absolute inset-0 bg-black/70 flex items-center justify-center"><span className="text-white font-semibold text-lg">+{proxiedPhotos.length - 5} more</span></div>}
            </div>
          ))}
          {displayPhotos.length > 1 && <>
            <button type="button" aria-label="Previous photo in gallery" onClick={() => setMobileIndex((current) => (current - 1 + displayPhotos.length) % displayPhotos.length)} className="absolute left-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-navy-900/70 text-white md:hidden"><ChevronLeft size={22} /></button>
            <button type="button" aria-label="Next photo in gallery" onClick={() => setMobileIndex((current) => (current + 1) % displayPhotos.length)} className="absolute right-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-navy-900/70 text-white md:hidden"><ChevronRight size={22} /></button>
          </>}
        </div>
        {displayPhotos.length > 1 && <p className="mt-2 text-xs text-navy-400 md:hidden">Photo {safeMobileIndex + 1} of {displayPhotos.length}{proxiedPhotos.length > displayPhotos.length ? ` (${proxiedPhotos.length} total)` : ""}. Swipe or use the arrows. Tap a photo to open the gallery.</p>}
      </div>

      {/* Fullscreen Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[100] bg-navy-900/95 flex items-center justify-center"
          ref={modalRef} role="dialog" aria-modal="true" aria-label={"Photos of " + title}
          onKeyDown={e => { if(e.key === "Escape") closeModal(); if(e.key === "ArrowRight") next(); if(e.key === "ArrowLeft") prev(); }}
          style={{ touchAction: "pan-y" }}
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0].clientX;
            touchCurrentX.current = e.touches[0].clientX;
            isSwiping.current = true;
          }}
          onTouchMove={(e) => {
            if (!isSwiping.current) return;
            touchCurrentX.current = e.touches[0].clientX;
          }}
          onTouchEnd={() => {
            if (!isSwiping.current) return;
            isSwiping.current = false;
            const diff = touchStartX.current - touchCurrentX.current;
            if (Math.abs(diff) > 50) {
              if (diff > 0) next();
              else prev();
            }
          }}
        >
          {/* Close */}
          <button
            aria-label="Close photo gallery"
            onClick={closeModal}
            className="absolute top-4 right-4 w-10 h-10 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center z-10"
          >
            <X size={20} className="text-white" />
          </button>

          {/* Counter */}
          <div className="absolute top-4 left-4 text-white/60 text-sm z-10">
            {activeIndex + 1} / {proxiedPhotos.length}
          </div>

          {/* Title */}
          <div className="absolute bottom-4 left-4 right-4 text-center z-10">
            <p className="text-white/60 text-sm">{title}</p>
          </div>

          {/* Previous */}
          {proxiedPhotos.length > 1 && (
            <button
              aria-label="Previous photo"
              onClick={prev}
              className="absolute left-4 w-12 h-12 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center z-10"
            >
              <ChevronLeft size={24} className="text-white" />
            </button>
          )}

          {/* Image or Video */}
          <div className="relative max-w-5xl h-[80vh] w-full mx-16">
            {isVideo(proxiedPhotos[activeIndex]) ? (
              <video
                ref={videoRef}
                src={proxiedPhotos[activeIndex].url}
                autoPlay
                muted
                controls
                className="w-full h-full object-contain"
              />
            ) : (
              <Image
                unoptimized
                fill
                sizes="(max-width: 1024px) calc(100vw - 8rem), 1024px"
                loading="eager"
                src={proxiedPhotos[activeIndex].url}
                alt={proxiedPhotos[activeIndex].alt || title}
                className="w-full h-full object-contain"
              />
            )}
          </div>

          {/* Next */}
          {proxiedPhotos.length > 1 && (
            <button
              aria-label="Next photo"
              onClick={next}
              className="absolute right-4 w-12 h-12 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center z-10"
            >
              <ChevronRight size={24} className="text-white" />
            </button>
          )}

          {/* Thumbnail strip */}
          {proxiedPhotos.length > 1 && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 flex gap-2 z-10 overflow-x-auto max-w-[80vw] pb-2">
              {proxiedPhotos.map((photo, i) => (
                <button
                  key={photo.id}
                  onClick={() => setActiveIndex(i)}
                  className={`w-12 h-12 rounded-lg shrink-0 transition-all relative overflow-hidden ${
                    i === activeIndex
                      ? "ring-2 ring-gold-400 opacity-100"
                      : "opacity-50 hover:opacity-80"
                  }`}
                >
                  {isVideo(photo) ? (
                    <>
                      <video src={photo.url} muted className="w-full h-full object-cover" />
                      <div className="absolute inset-0 flex items-center justify-center">
                        <Play size={12} className="text-white drop-shadow-md" />
                      </div>
                    </>
                  ) : (
                    <div
                      className="w-full h-full bg-cover bg-center"
                      style={{ backgroundImage: `url(${photo.url})` }}
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
