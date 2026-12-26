import React, { useRef, useEffect, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { Link } from 'react-router-dom';
import { ArrowRight, Globe, Gem, Package, RotateCcw, ShieldCheck, Truck } from 'lucide-react';
import { Swiper, SwiperSlide } from 'swiper/react';
import { Autoplay } from 'swiper/modules';
import 'swiper/css';
import { db } from '../../components/Firebase';
import { doc, onSnapshot } from 'firebase/firestore';
import { getOptimizedVideoUrl, getVideoPosterUrl, handleVideoError, getOptimizedImageUrl, handleImageError, isDirectVideoUrl } from '../../config/cloudinary';

const GOLD = '#C8A97A';
const SERIF = "'Cormorant Garamond', Georgia, serif";

const usps = [
  { icon: <Globe size={16} strokeWidth={1.2} />, title: 'Inspired by Cultures', desc: 'Curated from across the world' },
  { icon: <Gem size={16} strokeWidth={1.2} />, title: 'Premium Quality', desc: 'Crafted to last, made to shine' },
  { icon: <Package size={16} strokeWidth={1.2} />, title: 'Elegant Packaging', desc: 'Signature Velouraz presentation' },
  { icon: <Truck size={16} strokeWidth={1.2} />, title: '4–5 Days Delivery', desc: 'Fast insured transit' },
  { icon: <ShieldCheck size={16} strokeWidth={1.2} />, title: 'Secure Payments', desc: 'Shop with confidence' },
];

const HERO_FALLBACK_DESKTOP_WEBP = "/img/default_hero.webp";
const HERO_FALLBACK_MOBILE_WEBP = "/img/default_hero_mobile.webp";
const HERO_FALLBACK_POSTER = "/img/default_hero.png";
const HERO_CFG_CACHE_KEY = "vlz_hero_cfg_v1";

const getInitialHeroConfig = () => {
  try {
    const raw = sessionStorage.getItem(HERO_CFG_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const Hero = () => {
  const videoRef = useRef(null);
  const sectionRef = useRef(null);
  const [heroConfig, setHeroConfig] = useState(getInitialHeroConfig);
  const [isVisible, setIsVisible] = useState(true);
  const [videoFailed, setVideoFailed] = useState(false);

  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
  const isSaveData =
    typeof navigator !== "undefined" && navigator.connection?.saveData === true;

  useEffect(() => {
    const unsub = onSnapshot(doc(db, "site_settings", "hero"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setHeroConfig(data);
        setVideoFailed(false);
        try {
          sessionStorage.setItem(
            HERO_CFG_CACHE_KEY,
            JSON.stringify({ videoURL: data.videoURL || "", posterURL: data.posterURL || "" })
          );
        } catch {}
      } else {
        setHeroConfig({ videoURL: "" });
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ['start start', 'end start'] });
  const videoScale = useTransform(scrollYProgress, [0, 1], [1, 1.08]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !heroConfig?.videoURL) return;
    if (isVisible) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [heroConfig?.videoURL, isVisible]);

  const playableHeroVideo =
    heroConfig?.videoURL && isDirectVideoUrl(heroConfig.videoURL) ? heroConfig.videoURL : "";
  const localWebpPoster = isMobile ? HERO_FALLBACK_MOBILE_WEBP : HERO_FALLBACK_DESKTOP_WEBP;
  const configuredPoster = heroConfig?.posterURL
    ? getOptimizedImageUrl(heroConfig.posterURL, { width: isMobile ? 640 : 1280 })
    : localWebpPoster;
  const heroPoster = playableHeroVideo
    ? getVideoPosterUrl(playableHeroVideo, {
        width: isMobile ? 640 : 1280,
        fallback: configuredPoster,
      })
    : configuredPoster;
  const shouldStreamVideo = Boolean(playableHeroVideo && !videoFailed && !isSaveData);
  const shouldShowFallbackImage =
    heroConfig !== null && (!shouldStreamVideo);

  return (
    <section
      ref={sectionRef}
      className="relative w-full overflow-hidden"
      style={{ height: '100svh', minHeight: 640 }}
    >

      {/* ── VIDEO BG ─────────────────────────── */}
      <motion.div className="absolute inset-0 z-0 origin-center bg-[#080503]" style={{ scale: videoScale }}>
        {shouldShowFallbackImage && (
          <picture className="absolute inset-0 w-full h-full block">
            {!heroConfig?.posterURL && (
              <>
                <source media="(max-width: 767px)" srcSet={HERO_FALLBACK_MOBILE_WEBP} type="image/webp" />
                <source srcSet={HERO_FALLBACK_DESKTOP_WEBP} type="image/webp" />
              </>
            )}
            <img
              src={heroPoster || HERO_FALLBACK_POSTER}
              alt="Velouraz Globally Curated Fine Jewellery"
              width={isMobile ? 768 : 1440}
              height={isMobile ? 420 : 900}
              fetchPriority="high"
              loading="eager"
              decoding="async"
              onError={(e) => handleImageError(e, HERO_FALLBACK_POSTER)}
              className="w-full h-full object-cover opacity-80"
            />
          </picture>
        )}
        {shouldStreamVideo ? (
          <video
            key={playableHeroVideo}
            ref={videoRef}
            src={getOptimizedVideoUrl(playableHeroVideo, { width: isMobile ? 640 : 1280 })}
            poster={heroPoster}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            onError={(e) => {
              console.warn("Hero video playback notice:", e);
              const original = playableHeroVideo;
              if (e?.currentTarget && original && e.currentTarget.src !== original) {
                handleVideoError(e, original);
              } else {
                setVideoFailed(true);
              }
            }}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : null}
      </motion.div>

      {/* ── OVERLAYS ─────────────────────────────────── */}
      {/* Base darkening */}
      <div className="absolute inset-0 z-10" style={{ background: 'rgba(8,5,3,0.22)' }} />
      {/* Left-side content reveal gradient */}
      <div
        className="absolute inset-0 z-10"
        style={{ background: 'linear-gradient(105deg, rgba(8,5,3,0.52) 0%, rgba(8,5,3,0.22) 45%, transparent 70%)' }}
      />
      {/* Bottom fade for USP bar */}
      <div
        className="absolute inset-x-0 bottom-0 z-10 h-[45%]"
        style={{ background: 'linear-gradient(to top, rgba(8,5,3,0.78) 0%, transparent 100%)' }}
      />
      {/* Top fade for header */}
      <div
        className="absolute inset-x-0 top-0 z-10 h-28"
        style={{ background: 'linear-gradient(to bottom, rgba(8,5,3,0.30) 0%, transparent 100%)' }}
      />

      {/* ── PRIMARY HERO EDITORIAL OVERLAY (H1 & LCP) ───── */}
      {/* <div className="relative z-20 max-w-[1440px] mx-auto h-full px-6 sm:px-10 lg:px-14 flex flex-col justify-end pb-20 sm:pb-24 pointer-events-none">
        <div className="max-w-2xl space-y-4 pointer-events-auto">
          <p className="text-[12px] sm:text-xs font-sans font-bold uppercase tracking-[0.32em] text-[#E5C794]">
            ✦ Trend That Travels The World
          </p>
          <h1
            className="text-3xl sm:text-5xl lg:text-6xl text-white font-normal leading-[1.1] tracking-tight drop-shadow-md"
            style={{ fontFamily: SERIF }}
          >
            Globally Curated <span className="italic text-[#E5C794]">Jewellery</span> for the Modern Woman
          </h1>
          <div className="pt-2">
            <Link
              to="/shop"
              className="inline-flex items-center gap-2.5 px-7 py-3 rounded-full bg-white/15 hover:bg-[#C8A97A] text-white hover:text-[#14061F] border border-[#C8A97A]/50 backdrop-blur-md text-xs font-sans font-bold uppercase tracking-[0.24em] transition-all duration-300 shadow-lg"
            >
              <span>Explore Collection</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </div> */}

      {/* ── USP BAR ──────────────────────────────────── */}
      <div className="absolute bottom-0 inset-x-0 z-30">
        <motion.div
          className="max-w-[1440px] mx-auto px-4 lg:px-10 pb-4 lg:pb-6"
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          {/* Desktop grid */}
          {/* <div
            className="hidden lg:grid lg:grid-cols-5 divide-x"
            style={{
              background: 'rgba(8,5,3,0.58)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              borderTop: '1px solid rgba(200,169,122,0.15)',
              borderLeft: '1px solid rgba(200,169,122,0.15)',
              borderRight: '1px solid rgba(200,169,122,0.15)',
              borderBottom: '1px solid rgba(200,169,122,0.08)',
              divideColor: 'rgba(255,255,255,0.06)',
            }}
          >
            {usps.map((u, i) => (
              <div
                key={i}
                className="flex items-center gap-3 px-5 py-4"
                style={{ borderRight: i < 4 ? '1px solid rgba(255,255,255,0.07)' : 'none' }}
              >
                <span style={{ color: GOLD, flexShrink: 0 }}>{u.icon}</span>
                <div>
                  <p className="text-[14px] tracking-[0.18em] font-bold uppercase mb-0.5" style={{ color: GOLD }}>
                    {u.title}
                  </p>
                  <p className="text-[16px] text-white/50 font-light" style={{ fontFamily: SERIF }}>
                    {u.desc}
                  </p>
                </div>
              </div>
            ))}
          </div> */}

          {/* Mobile slider */}
          {/* <div
            className="lg:hidden overflow-hidden"
            style={{
              background: 'rgba(8,5,3,0.62)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: '1px solid rgba(200,169,122,0.12)',
            }}
          >
            <Swiper
              spaceBetween={0}
              slidesPerView={1}
              autoplay={{ delay: 2800, disableOnInteraction: false }}
              modules={[Autoplay]}
              className="w-full"
            >
              {usps.map((u, i) => (
                <SwiperSlide key={i}>
                  <div className="flex items-center gap-3 px-5 py-3.5">
                    <span style={{ color: GOLD, flexShrink: 0 }}>{u.icon}</span>
                    <div>
                      <p className="text-[8.5px] tracking-[0.2em] font-bold uppercase mb-0.5" style={{ color: GOLD }}>
                        {u.title}
                      </p>
                      <p className="text-[16px] text-white/50 font-light" style={{ fontFamily: SERIF }}>
                        {u.desc}
                      </p>
                    </div>
                  </div>
                </SwiperSlide>
              ))}
            </Swiper>
          </div> */}
        </motion.div>
      </div>
    </section>
  );
};

export default Hero;

