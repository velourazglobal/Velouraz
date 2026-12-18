/**
 * Shared SEO-friendly slug helpers for Products and Journal Articles.
 * Pure ESM (safe in both Vite frontend bundles and Vercel Node handlers).
 */

export const slugify = (value = '') =>
  String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const getBaseSlug = (entity, fallbackField = 'name') => {
  if (!entity) return '';
  if (typeof entity === 'string') return slugify(entity);
  const explicit = entity.slug ? slugify(entity.slug) : '';
  if (explicit) return explicit;
  const label = entity[fallbackField] || entity.name || entity.title || '';
  return slugify(label) || String(entity.id || '');
};

/**
 * Builds deterministic unique slug <-> entity maps across a list of records.
 * Unique items get their clean name/title slug; colliding items (after the first)
 * get a short deterministic suffix derived from document id.
 */
export const buildSlugLookup = (entities = [], fallbackField = 'name') => {
  const sorted = [...entities].sort((a, b) =>
    String(a?.id || '').localeCompare(String(b?.id || ''))
  );
  const seenBaseCounts = new Map();
  const idToSlug = new Map();
  const slugToEntity = new Map();

  for (const item of sorted) {
    if (!item || !item.id) continue;
    const base = getBaseSlug(item, fallbackField) || String(item.id).toLowerCase();
    let candidate = base;

    if (slugToEntity.has(candidate)) {
      const shortId =
        String(item.id)
          .toLowerCase()
          .replace(/[^a-z0-9]/g, '')
          .slice(0, 4) || String((seenBaseCounts.get(base) || 1) + 1);
      candidate = `${base}-${shortId}`;
      let counter = 2;
      while (slugToEntity.has(candidate)) {
        candidate = `${base}-${shortId}-${counter++}`;
      }
    }

    seenBaseCounts.set(base, (seenBaseCounts.get(base) || 0) + 1);
    idToSlug.set(item.id, candidate);
    slugToEntity.set(candidate, item);
  }

  return { idToSlug, slugToEntity };
};

export const getProductPath = (product, idToSlug = null) => {
  if (!product) return '/shop';
  const slug =
    (idToSlug && product.id && idToSlug.get(product.id)) ||
    getBaseSlug(product, 'name') ||
    product.id;
  return slug ? `/product/${slug}` : '/shop';
};

export const getBlogPath = (blog, idToSlug = null) => {
  if (!blog) return '/blog';
  const slug =
    (idToSlug && blog.id && idToSlug.get(blog.id)) ||
    getBaseSlug(blog, 'title') ||
    blog.id;
  return slug ? `/blog/${slug}` : '/blog';
};
