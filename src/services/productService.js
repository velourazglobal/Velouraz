import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { db } from "../components/Firebase";
import { buildSlugLookup, getBaseSlug, slugify } from "../utils/slug";

let cachedActiveProducts = null;
let cachedCatalogAt = 0;
let catalogPromise = null;
const CATALOG_TTL_MS = 5 * 60 * 1000;

export const getActiveProductsCatalog = async (forceRefresh = false) => {
  const now = Date.now();
  if (!forceRefresh && cachedActiveProducts && now - cachedCatalogAt < CATALOG_TTL_MS) {
    return cachedActiveProducts;
  }
  if (!forceRefresh && catalogPromise) {
    return catalogPromise;
  }
  catalogPromise = getDocs(collection(db, "products"))
    .then((snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((item) => !item.deleted);
      cachedActiveProducts = items;
      cachedCatalogAt = Date.now();
      return items;
    })
    .finally(() => {
      catalogPromise = null;
    });
  return catalogPromise;
};

export const parseSortableDate = (item) => {
  if (!item) return 0;
  const parseVal = (val) => {
    if (!val) return 0;
    if (typeof val.toMillis === "function") return val.toMillis();
    if (typeof val.seconds === "number") return val.seconds * 1000;
    if (typeof val === "number") return val;
    if (typeof val === "string") {
      const t = new Date(val).getTime();
      return isNaN(t) ? 0 : t;
    }
    return 0;
  };
  const created = parseVal(item.createdAt);
  if (created > 0) return created;
  const updated = parseVal(item.updatedAt);
  if (updated > 0) return updated;
  const deleted = parseVal(item.deletedAt);
  if (deleted > 0) return deleted;
  return Date.now();
};

export const sortNewestProducts = (products) => [...products].sort((a, b) => parseSortableDate(b) - parseSortableDate(a));

export const listenToProducts = (onData, onError) => onSnapshot(
  collection(db, "products"),
  (snapshot) => {
    const sorted = sortNewestProducts(
      snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => !item.deleted)
    );
    cachedActiveProducts = sorted;
    cachedCatalogAt = Date.now();
    onData(sorted);
  },
  onError,
);

export const listenToTrashedProducts = (onData, onError) => onSnapshot(
  collection(db, "products"),
  (snapshot) => onData(sortNewestProducts(
    snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((item) => item.deleted === true)
  )),
  onError,
);

export const createProduct = async (values, { status, visibility, images = [] } = {}) => {
  const stock = Number(values.stock || 0);
  const productStatus = status === "Draft" ? "Draft" : (values.status === "Out of Stock" || stock <= 0 ? "Out of Stock" : "Published");
  const cleanName = values.name?.trim() || "";
  const record = {
    ...values,
    name: cleanName,
    slug: values.slug ? slugify(values.slug) : slugify(cleanName),
    sku: values.sku?.trim(),
    price: Number(values.price || 0),
    original_price: Number(values.original_price || 0),
    costPrice: values.costPrice !== undefined && values.costPrice !== "" && values.costPrice !== null ? Number(values.costPrice) : null,
    stock,
    stock_status: stock <= 0 ? "Out of Stock" : "In Stock",
    status: productStatus,
    visibility: visibility || values.visibility || "Public",
    allowIndexing: values.allowIndexing !== false,
    images,
    image: images[0] || "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  delete record.imagesInput;
  cachedActiveProducts = null;
  return addDoc(collection(db, "products"), record);
};

export const updateProduct = (id, values) => {
  const updates = { ...values, updatedAt: serverTimestamp() };
  if (values.slug !== undefined || values.name !== undefined) {
    const computedSlug = slugify(values.slug || values.name || "");
    if (computedSlug) updates.slug = computedSlug;
  }
  if (values.stock !== undefined) {
    const s = Math.max(0, Number(values.stock) || 0);
    updates.stock = s;
    if (!values.stock_status) {
      updates.stock_status = s <= 0 ? "Out of Stock" : "In Stock";
    }
  }
  cachedActiveProducts = null;
  return updateDoc(doc(db, "products", id), updates);
};

export const quickUpdateStock = (id, newStock) => {
  const s = Math.max(0, Number(newStock) || 0);
  return updateDoc(doc(db, "products", id), {
    stock: s,
    stock_status: s <= 0 ? "Out of Stock" : "In Stock",
    updatedAt: serverTimestamp()
  });
};

// Soft-delete: moves product to trash
export const trashProduct = (id) =>
  updateDoc(doc(db, "products", id), {
    deleted: true,
    deletedAt: serverTimestamp(),
  });

// Restore: removes the deleted flag
export const restoreProduct = (id) =>
  updateDoc(doc(db, "products", id), {
    deleted: false,
    deletedAt: null,
    updatedAt: serverTimestamp(),
  });

// Permanently delete from Firestore
export const permanentlyDeleteProduct = (id) => deleteDoc(doc(db, "products", id));

// Legacy alias kept for backward compat (now soft-deletes)
export const removeProduct = (id) => trashProduct(id);

/**
 * Check if a product is a New Arrival.
 * Strict check: must be explicitly flagged or tagged, and not explicitly disabled.
 */
export const isProductNewArrival = (p) => {
  if (!p) return false;
  if (p.isNewArrival === false) return false;
  if (p.isNewArrival === true || p.newArrival === true) return true;
  if (p.badge && String(p.badge).toLowerCase().includes("new")) return true;
  if (Array.isArray(p.tags) && p.tags.some((t) => {
    const s = String(t).toLowerCase().trim();
    return s === "new arrivals" || s === "new arrival" || s === "new";
  })) return true;
  return false;
};

/**
 * Check if a product is a Best Seller.
 * Prioritizes tags, badges, and flags.
 */
export const isProductBestseller = (p) => {
  if (!p) return false;

  // 1. Check tags (array of strings, array of objects, or comma-separated string)
  const tagList = Array.isArray(p.tags)
    ? p.tags
    : typeof p.tags === "string"
    ? p.tags.split(",")
    : [];

  const hasBestsellerTag = tagList.some((t) => {
    const raw = typeof t === "object" && t !== null ? t.name || t.tag || t.label || "" : t;
    const s = String(raw || "").toLowerCase().trim();
    return (
      s === "bestsellers" ||
      s === "bestseller" ||
      s === "best seller" ||
      s === "best sellers" ||
      s.includes("bestseller") ||
      s.includes("best seller")
    );
  });
  if (hasBestsellerTag) return true;

  // 2. Check tag single field
  if (p.tag) {
    const s = String(p.tag).toLowerCase().trim();
    if (
      s === "bestsellers" ||
      s === "bestseller" ||
      s === "best seller" ||
      s === "best sellers" ||
      s.includes("bestseller")
    ) {
      return true;
    }
  }

  // 3. Check explicit booleans
  if (p.isBestseller === true || p.bestseller === true || p.bestSeller === true || p.isBestSeller === true) {
    return true;
  }

  // 4. Check badge or badges
  if (p.badge && String(p.badge).toLowerCase().includes("bestseller")) return true;
  if (Array.isArray(p.badges) && p.badges.some((b) => String(b).toLowerCase().includes("bestseller"))) {
    return true;
  }

  return false;
};

/**
 * Quickly toggle New Arrival or Best Seller status for a product.
 * Synchronizes booleans, tags array, and badge fields.
 */
export const toggleProductCollection = async (id, type, product) => {
  if (!id) return;
  const existingTags = Array.isArray(product?.tags) ? [...product.tags] : [];
  const updates = { updatedAt: serverTimestamp() };

  if (type === "new_arrival") {
    const currentlyActive = isProductNewArrival(product);
    const nextVal = !currentlyActive;
    updates.isNewArrival = nextVal;
    updates.newArrival = nextVal;

    if (nextVal) {
      if (!existingTags.some((t) => {
        const s = String(t).toLowerCase().trim();
        return s === "new arrivals" || s === "new arrival";
      })) {
        updates.tags = [...existingTags, "New Arrivals"];
      }
    } else {
      updates.tags = existingTags.filter((t) => {
        const s = String(t).toLowerCase().trim();
        return s !== "new arrivals" && s !== "new arrival" && s !== "new";
      });
      if (product?.badge && String(product.badge).toLowerCase().includes("new")) {
        updates.badge = "";
      }
    }
  } else if (type === "bestseller") {
    const currentlyActive = isProductBestseller(product);
    const nextVal = !currentlyActive;
    updates.isBestseller = nextVal;
    updates.bestseller = nextVal;

    if (nextVal) {
      if (!existingTags.some((t) => {
        const s = String(t).toLowerCase().trim();
        return s === "bestsellers" || s === "bestseller";
      })) {
        updates.tags = [...existingTags, "Bestsellers"];
      }
    } else {
      updates.tags = existingTags.filter((t) => {
        const s = String(t).toLowerCase().trim();
        return s !== "bestsellers" && s !== "bestseller" && s !== "best sellers" && s !== "best seller";
      });
      if (product?.badge && String(product.badge).toLowerCase().includes("bestseller")) {
        updates.badge = "";
      }
    }
  }

  return updateDoc(doc(db, "products", id), updates);
};

/**
 * Resolves a route param (canonical slug or legacy Firestore document ID)
 * to `{ id, product, canonicalSlug, idToSlug }`.
 */
export const resolveProductByParam = async (param, preferredId = null) => {
  const cleanParam = String(param || "").trim();
  if (!cleanParam && !preferredId) return null;

  let matched = null;

  if (preferredId) {
    const snap = await getDoc(doc(db, "products", preferredId));
    if (snap.exists() && !snap.data()?.deleted) {
      matched = { id: snap.id, ...snap.data() };
    }
  }

  if (!matched && cleanParam) {
    const slugQuery = await getDocs(
      query(collection(db, "products"), where("slug", "==", cleanParam), limit(1))
    );
    if (!slugQuery.empty) {
      const firstDoc = slugQuery.docs[0];
      if (!firstDoc.data()?.deleted) {
        matched = { id: firstDoc.id, ...firstDoc.data() };
      }
    }
  }

  if (!matched && cleanParam) {
    const idSnap = await getDoc(doc(db, "products", cleanParam));
    if (idSnap.exists() && !idSnap.data()?.deleted) {
      matched = { id: idSnap.id, ...idSnap.data() };
    }
  }

  const catalog = await getActiveProductsCatalog();
  const { idToSlug, slugToEntity } = buildSlugLookup(catalog, "name");

  if (!matched && cleanParam) {
    const normalizedParam = slugify(cleanParam);
    matched =
      slugToEntity.get(cleanParam) ||
      slugToEntity.get(normalizedParam) ||
      catalog.find((p) => getBaseSlug(p, "name") === normalizedParam || p.id === cleanParam) ||
      null;
  }

  if (!matched) return null;

  const canonicalSlug =
    idToSlug.get(matched.id) || getBaseSlug(matched, "name") || matched.id;

  return {
    id: matched.id,
    product: matched,
    canonicalSlug,
    idToSlug,
  };
};

