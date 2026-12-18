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
