import React from 'react';
import Breadcrumb from '../components/Breadcrumb';
import PromoSlider from '../components/Homepage/PromoSlider';
import useSEO from '../hooks/useSEO';

const WorldEdit = () => {
  useSEO({
    title: 'The World Edit - VELOURAZ',
    description: 'Explore luxury jewellery collections inspired by global cultures, artisanal heritage, and world traditions.',
    canonical: '/world-edit',
  });

  return (
    <div className="min-h-screen bg-white font-sans text-[#2A2623]">
      {/* Hero Header */}
      <Breadcrumb
        title="The World Edit"
        subtitle="Explore luxury jewellery collections inspired by global cultures, artisanal heritage, and world traditions."
        bgImage="https://images.unsplash.com/photo-1573408301185-9146fe634ad0?auto=format&fit=crop&q=80&w=1600"
        links={[
          { name: 'Home', href: '/' },
          { name: 'World Edit', href: '/world-edit', active: true }
        ]}
      />

      {/* PromoSlider World Edits Section */}
      <div className="py-6 md:py-10">
        <PromoSlider />
      </div>
    </div>
  );
};

export default WorldEdit;
