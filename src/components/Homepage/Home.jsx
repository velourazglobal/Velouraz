import { Link } from 'react-router-dom'
import useSEO from '../../hooks/useSEO';
import Hero from './Hero'
import PromoSlider from './PromoSlider'
import TestimonialSection from './Testemonials'
import TheJournal from './News'
import BestSellers from './Bestsellers'
import TheEdit from './TheEdit'
import QualitySection from './WhyChoose'
import CategorySection from './CategorySection'
import Stories from './Stories'
import Marquee from './Marquee'
import Newsletter from '../Newsletter'
import AboutSection from './AboutSection'

function Home() {
  useSEO({
    title: 'Globally Curated Jewellery for the Modern Woman',
    description: 'Shop globally curated handcrafted jewellery for women at Velouraz. Explore earrings, bangles, rings, necklaces & bracelets crafted for modern elegance.',
    keywords: 'velouraz, jewellery india, globally curated jewellery, statement earrings, gold bangles, bridal jewellery, shop jewellery online india, festive jewellery',
    canonical: '/',
    ogType: 'website',
    structuredData: [
      {
        "@context": "https://schema.org",
        "@type": "LocalBusiness",
        "@id": "https://www.thevelouraz.com/#business",
        "name": "Velouraz",
        "image": "https://www.thevelouraz.com/img/logo.png",
        "description": "Velouraz is a globally curated jewellery brand bringing handpicked pieces inspired by cultures across India, Paris, Thailand, Japan, South Korea and beyond.",
        "url": "https://www.thevelouraz.com",
        "telephone": "+91-83494-40045",
        "email": "contact@thevelouraz.com",
        "address": {
          "@type": "PostalAddress",
          "streetAddress": "783 Khatiwala Tank",
          "addressLocality": "Indore",
          "addressRegion": "Madhya Pradesh",
          "postalCode": "452014",
          "addressCountry": "IN"
        },
        "openingHoursSpecification": {
          "@type": "OpeningHoursSpecification",
          "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
          "opens": "10:00",
          "closes": "19:00"
        },
        "priceRange": "$$",
        "currenciesAccepted": "INR",
        "paymentAccepted": "Cash, Credit Card, UPI",
        "sameAs": [
          "https://www.instagram.com/_velouraz_",
          "https://www.facebook.com/share/1Bg4DRSKhd/",
          "https://pin.it/1J19Fel5b"
        ]
      }
    ]
  });

  return (
    <>
      <Hero />
      <Marquee />
      <section className="w-full bg-white pt-10 pb-4 md:pt-12 md:pb-6 px-4 sm:px-6 lg:px-10 border-b border-[#EFE8DC]/70">
        <div className="max-w-4xl mx-auto text-center space-y-3">
          <p className="text-[11px] sm:text-xs font-sans font-bold uppercase tracking-[0.28em] text-[#B58E58]">
            ✦ The House of Velouraz
          </p>
          <h1 className="font-serif font-light leading-tight tracking-tight text-3xl sm:text-4xl md:text-5xl text-[#222222]">
            Discover <span className="italic font-normal text-[#2e0e43]">Curated Jewellery</span> for the Modern Woman
          </h1>
          <p className="text-xs sm:text-sm text-[#6C6055] max-w-2xl mx-auto leading-relaxed font-sans font-light">
            Explore handcrafted{' '}
            <Link to="/shop" className="text-[#2e0e43] font-medium underline underline-offset-4 decoration-[#C8A97A]/70 hover:text-[#B58E58] transition-colors">
              fine jewellery collections
            </Link>
            , signature{' '}
            <Link to="/shop?filter=bestsellers" className="text-[#2e0e43] font-medium underline underline-offset-4 decoration-[#C8A97A]/70 hover:text-[#B58E58] transition-colors">
              best sellers
            </Link>
            , and{' '}
            <Link to="/shop?filter=new" className="text-[#2e0e43] font-medium underline underline-offset-4 decoration-[#C8A97A]/70 hover:text-[#B58E58] transition-colors">
              new arrivals
            </Link>{' '}
            inspired by global heritage.
          </p>
        </div>
      </section>
      <PromoSlider />
      <BestSellers />
      <QualitySection />
      {/* <CategorySection /> */}
      {/* <TheEdit /> */}
      <TestimonialSection />
      {/* <Stories/> */}
      <TheJournal />
      <AboutSection />
      <Newsletter />
    </>
  )
}

export default Home
