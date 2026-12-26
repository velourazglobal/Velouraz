// ─── Cloudinary Client Configuration & Performance Optimization Engine ───────
// Values must be set in .env (local) or Vercel Environment Variables (production).
// ⚠️  NEVER add hardcoded fallback secrets here — this file is tracked by Git.

if (import.meta.env.DEV) {
  if (!import.meta.env.VITE_CLOUDINARY_CLOUD_NAME) {
    console.warn('[Velouraz] Missing VITE_CLOUDINARY_CLOUD_NAME — add it to your .env file.');
  }
  if (!import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET) {
    console.warn('[Velouraz] Missing VITE_CLOUDINARY_UPLOAD_PRESET — add it to your .env file.');
  }
}

const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '';
const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '';

export const cloudinaryConfig = {
  cloudName,
  uploadPreset,
  uploadUrl: cloudName
    ? `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`
    : '',
  galleryTag: 'velouraz_gallery',
};

/**
 * Pre-upload file validation: enforces file size caps and MIME type constraints
 */
export const validateUploadFile = (file) => {
  if (!file) throw new Error("No file selected.");

  const isVideo = file.type?.startsWith("video/");
  const isImage = file.type?.startsWith("image/");

  if (!isImage && !isVideo) {
    throw new Error("Invalid file format. Only standard images and videos are permitted.");
  }

  const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10MB
  const MAX_VIDEO_SIZE = 40 * 1024 * 1024; // 40MB

  if (isImage && file.size > MAX_IMAGE_SIZE) {
    throw new Error(`Image is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum allowed image size is 10MB.`);
  }

  if (isVideo && file.size > MAX_VIDEO_SIZE) {
    throw new Error(`Video is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum allowed video size is 40MB.`);
  }
};

/**
 * Uploads a file to Cloudinary directly via browser unsigned preset
 */
export const uploadToCloudinary = async (file) => {
  validateUploadFile(file);
  const data = new FormData();
  data.append("file", file);
  data.append("upload_preset", cloudinaryConfig.uploadPreset);
  data.append("tags", cloudinaryConfig.galleryTag);

  const uploadUrl = file?.type?.startsWith("video/")
    ? cloudinaryConfig.uploadUrl.replace("/image/", "/video/")
    : cloudinaryConfig.uploadUrl;

  const res = await fetch(uploadUrl, {
    method: "POST",
    body: data,
  });

  if (!res.ok) {
    throw new Error("Upload failed");
  }

  const result = await res.json();
  return result.secure_url;
};

/**
 * Uploads a file to Cloudinary with real-time percentage progress callback
 */
export const uploadToCloudinaryWithProgress = (file, onProgress) => {
  validateUploadFile(file);
  return new Promise((resolve, reject) => {
    const data = new FormData();
    data.append("file", file);
    data.append("upload_preset", cloudinaryConfig.uploadPreset);
    data.append("tags", cloudinaryConfig.galleryTag);

    const uploadUrl = file?.type?.startsWith("video/")
      ? cloudinaryConfig.uploadUrl.replace("/image/", "/video/")
      : cloudinaryConfig.uploadUrl;

    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.round((event.loaded / event.total) * 100);
          onProgress(percent);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const response = JSON.parse(xhr.responseText);
          resolve(response.secure_url);
        } catch (e) {
          reject(new Error("Invalid upload response"));
        }
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(data);
  });
};

/**
 * Standardized Cloudinary delivery presets based on real responsive display dimensions.
 * Ensures consistent, cached, and bandwidth-efficient delivery across the application.
 */
export const CLOUDINARY_PRESETS = {
  thumbnail: { width: 280, crop: "limit", quality: "auto", format: "auto" },
  productCard: { width: 440, crop: "limit", quality: "auto", format: "auto" },
  detailMain: { width: 900, crop: "limit", quality: "auto", format: "auto" },
  detailZoom: { width: 1400, crop: "limit", quality: "auto", format: "auto" },
  banner: { width: 1600, crop: "limit", quality: "auto", format: "auto" },
};

/**
 * Convenience helper to get a Cloudinary URL optimized for a specific UI role.
 */
export const getPresetImageUrl = (url, presetName = "productCard") => {
  const preset = CLOUDINARY_PRESETS[presetName] || CLOUDINARY_PRESETS.productCard;
  return buildOptimizedCloudinaryUrl(url, preset);
};

/**
 * Core Cloudinary URL transformer
 * Safely parses upload path, merges transformations, handles existing transformations,
 * respects signed URLs, and generates browser-optimal f_auto,q_auto delivery URLs.
 */
export const buildOptimizedCloudinaryUrl = (url, options = {}) => {
  if (!url || typeof url !== "string") return url || "";
  const trimmed = url.trim();
  if (!trimmed) return "";

  // Cloudinary URL pattern: https://res.cloudinary.com/<cloudName>/<image|video>/upload/...
  const cloudinaryUploadRegex = /^(https?:\/\/res\.cloudinary\.com\/([^/]+)\/(image|video)\/upload\/)(.*)$/i;
  const match = trimmed.match(cloudinaryUploadRegex);

  // If not Cloudinary, handle external CDNs (like Unsplash) or return original
  if (!match) {
    if (trimmed.includes("images.unsplash.com") && options.width) {
      try {
        const u = new URL(trimmed);
        u.searchParams.set("w", String(Math.round(options.width)));
        u.searchParams.set("auto", "format");
        if (options.quality) u.searchParams.set("q", String(options.quality));
        return u.toString();
      } catch (e) {
        return trimmed;
      }
    }
    return trimmed;
  }

  const prefix = match[1];
  const rest = match[4];

  // Signed URL safety: if URL contains signature (e.g. s--...--/), never tamper with transformations
  if (/^s--[^/]+--\//.test(rest)) {
    return trimmed;
  }

  // Parse existing segments between /upload/ and the public_id / version
  const segments = rest.split("/");
  let existingTransformations = [];
  let pathStartIndex = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    // Version stamp: v123456789
    if (/^v\d+$/.test(seg)) {
      pathStartIndex = i;
      break;
    }
    // File name with extension
    if (i === segments.length - 1 || (seg.includes(".") && !seg.includes(","))) {
      pathStartIndex = i;
      break;
    }
    // Transformation tokens
    if (/^(c_|w_|h_|q_|f_|dpr_|g_|e_|r_|b_|o_|fl_|so_|eo_|du_|vc_|[a-z0-9_]+,[a-z0-9_]+)/.test(seg)) {
      existingTransformations.push(seg);
    } else {
      pathStartIndex = i;
      break;
    }
  }

  const publicPath = segments.slice(pathStartIndex).join("/");

  const {
    width,
    height,
    crop = (width || height) ? "limit" : undefined, // c_limit prevents distorting/upscaling
    quality = "auto",
    format = "auto",
    aspectRatio,
    gravity,
    blur,
  } = options;

  const transParts = [];

  if (width && Number(width) > 0) {
    transParts.push(`w_${Math.round(Number(width))}`);
  }
  if (height && Number(height) > 0) {
    transParts.push(`h_${Math.round(Number(height))}`);
  }
  if (crop && (width || height)) {
    transParts.push(`c_${crop}`);
  }
  if (aspectRatio) {
    transParts.push(`ar_${aspectRatio}`);
  }
  if (gravity) {
    transParts.push(`g_${gravity}`);
  }
  if (blur) {
    transParts.push(`e_blur:${blur}`);
  }

  // WebP/AVIF auto-negotiation
  if (format) {
    transParts.push(`f_${format}`);
  }

  // Auto quality optimization
  if (quality) {
    transParts.push(`q_${quality}`);
  }

  const newTransString = transParts.join(",");

  if (existingTransformations.length > 0) {
    const cleanExisting = existingTransformations.filter((t) => {
      if (format && t.includes("f_")) return false;
      if (quality && t.includes("q_")) return false;
      if (width && t.includes("w_")) return false;
      if (height && t.includes("h_")) return false;
      return true;
    });
    if (newTransString) cleanExisting.push(newTransString);
    const finalTrans = cleanExisting.join("/");
    return `${prefix}${finalTrans}/${publicPath}`;
  }

  return `${prefix}${newTransString}/${publicPath}`;
};

/**
 * Returns optimized Cloudinary URL with f_auto, q_auto and optional dimensions
 */
export const getOptimizedCloudinaryUrl = (url, options = {}) => {
  return buildOptimizedCloudinaryUrl(url, options);
};

/**
 * Primary helper for responsive web images with automatic format & quality selection
 */
export const getOptimizedImageUrl = (url, options = {}) => {
  return buildOptimizedCloudinaryUrl(url, {
    quality: "auto",
    format: "auto",
    ...options,
  });
};

/**
 * Thumbnail helper for product cards, cart items, admin previews (defaults to 320px width limit)
 */
export const getThumbnailUrl = (url, size = 320) => {
  return buildOptimizedCloudinaryUrl(url, {
    width: size,
    crop: "limit",
    quality: "auto",
    format: "auto",
  });
};

/**
 * Generates responsive srcset string for high-DPI displays and multiple viewports
 * e.g. [320, 640, 960, 1280] => ".../w_320,c_limit,f_auto,q_auto/... 320w, ..."
 */
export const getImageSrcSet = (url, widths = [320, 480, 640, 800, 1024, 1280], options = {}) => {
  if (!url || typeof url !== "string") return undefined;
  const isCloudinary = url.includes("res.cloudinary.com");
  const isUnsplash = url.includes("images.unsplash.com");

  if (!isCloudinary && !isUnsplash) {
    return undefined;
  }

  return widths
    .map((w) => {
      const optUrl = buildOptimizedCloudinaryUrl(url, {
        ...options,
        width: w,
        crop: options.crop || "limit",
      });
      return `${optUrl} ${w}w`;
    })
    .join(", ");
};

/**
 * Checks whether a media URL points to a playable video stream rather than an HTML page (e.g. Instagram link)
 */
export const isDirectVideoUrl = (url) => {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return false;
  if (trimmed.includes("instagram.com/reel/") || trimmed.includes("instagram.com/p/")) return false;
  return (
    trimmed.includes("/video/upload/") ||
    /\.(mp4|webm|mov|m4v)(\?|$|#)/i.test(trimmed)
  );
};

// Cloudinary clouds with verified strict-transform restrictions on /video/upload/
// Verified via live HTTP HEAD: dy1g9f3bj returns 401 on video transforms & so_0 frame extraction
const STRICT_VIDEO_TRANSFORM_CLOUDS = new Set(["dy1g9f3bj"]);

// Verified pre-compressed 720p H.264 equivalents on the same cloud (preserves originals untouched)
const PRE_OPTIMIZED_VIDEO_MAP = {
  "dy1g9f3bj:xwdtrahvusntfx6se2mo":
    "https://res.cloudinary.com/dy1g9f3bj/video/upload/v1798282487/velouraz_hero_720p_opt.mp4",
};

/**
 * Extracts cloud name & tail segments for any res.cloudinary.com video upload URL
 */
const parseCloudinaryVideoUrl = (url) => {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  const match = trimmed.match(/^(https?:\/\/res\.cloudinary\.com\/([^/]+)\/video\/upload\/)(.*)$/i);
  if (!match) return null;
  return {
    trimmed,
    prefix: match[1],
    cloudName: match[2].toLowerCase(),
    rest: match[3],
  };
};

/**
 * Safe multi-cloud video URL optimization.
 * - Supports all Cloudinary accounts dynamically via regex rather than assuming one cloud name.
 * - Avoids double-transforming URLs that already contain signed tokens or transformations.
 * - Respects clouds with Strict Transformations enabled on videos (e.g. dy1g9f3bj) to avoid 401 playback failures.
 */
export const getOptimizedVideoUrl = (url, options = {}) => {
  if (!url || typeof url !== "string") return url || "";
  const trimmed = url.trim();
  const parsed = parseCloudinaryVideoUrl(trimmed);
  if (!parsed) return trimmed;

  const { prefix, cloudName, rest } = parsed;

  // Map known strict-cloud high-bitrate source videos to verified 720p pre-compressed equivalents
  const basePublicId = rest
    .replace(/^s--[^/]+--\//, "")
    .replace(/^v\d+\//, "")
    .replace(/\.[a-zA-Z0-9]+(\?.*)?$/, "");
  const mappedUrl = PRE_OPTIMIZED_VIDEO_MAP[`${cloudName}:${basePublicId}`];
  if (mappedUrl) {
    return mappedUrl;
  }

  // Never tamper with signed URLs or strict-transform video clouds
  if (/^s--[^/]+--\//.test(rest) || STRICT_VIDEO_TRANSFORM_CLOUDS.has(cloudName)) {
    return trimmed;
  }

  // Strip existing unversioned transform segment(s) before applying clean bounds
  const segments = rest.split("/");
  let pathStartIndex = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (/^v\d+$/.test(seg) || i === segments.length - 1 || (seg.includes(".") && !seg.includes(","))) {
      pathStartIndex = i;
      break;
    }
    if (!/^(c_|w_|h_|q_|f_|vc_|br_|ac_|fps_|so_|eo_|[a-z0-9_]+,[a-z0-9_]+)/.test(seg)) {
      pathStartIndex = i;
      break;
    }
  }
  const publicPath = segments.slice(pathStartIndex).join("/");

  const widthParam = options.width ? `w_${Math.round(Number(options.width))},c_limit,` : "";
  const qualityParam = options.quality || "auto";
  return `${prefix}${widthParam}f_auto,q_${qualityParam}/${publicPath}`;
};

/**
 * Generates an optimized video poster image across all Cloudinary clouds.
 * - Non-strict video clouds (e.g. dcjn4y284, duzwys877): extracts frame at so_0 as f_auto,q_auto JPEG/WebP.
 * - Strict video clouds (e.g. dy1g9f3bj) or external URLs: optimizes the provided fallback image
 *   via getOptimizedImageUrl so poster attributes never pull raw multi-hundred KB PNGs.
 */
export const getVideoPosterUrl = (videoUrl, options = {}) => {
  const posterWidth = options.width || 480;
  const fallbackOptimized = options.fallback
    ? getOptimizedImageUrl(options.fallback, {
        width: posterWidth,
        crop: "limit",
        quality: options.quality || "auto",
        format: "auto",
      })
    : undefined;

  if (!videoUrl || typeof videoUrl !== "string") return fallbackOptimized;
  const trimmed = videoUrl.trim();
  const parsed = parseCloudinaryVideoUrl(trimmed);
  if (!parsed) return fallbackOptimized;

  const { prefix, cloudName, rest } = parsed;
  if (/^s--[^/]+--\//.test(rest) || STRICT_VIDEO_TRANSFORM_CLOUDS.has(cloudName)) {
    return fallbackOptimized;
  }

  const segments = rest.split("/");
  let pathStartIndex = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (/^v\d+$/.test(seg) || i === segments.length - 1 || (seg.includes(".") && !seg.includes(","))) {
      pathStartIndex = i;
      break;
    }
  }
  const publicPath = segments.slice(pathStartIndex).join("/");
  const widthParam = options.width ? `w_${Math.round(Number(options.width))},c_limit,` : "";
  return `${prefix}${widthParam}so_0,f_auto,q_auto/${publicPath.replace(/\.[a-zA-Z0-9]+(\?.*)?$/, ".jpg")}`;
};

/**
 * Robust image error handler fallback:
 * 1. If transformed image URL fails, falls back immediately to raw original source URL.
 * 2. If original URL also fails, sets a subtle inline data placeholder to prevent broken-image icons.
 */
export const handleImageError = (e, originalUrl) => {
  if (!e?.currentTarget) return;
  const target = e.currentTarget;

  if (originalUrl && target.src !== originalUrl) {
    target.src = originalUrl;
    return;
  }

  // Graceful fallback to prevent broken browser icon if image is missing from server
  target.onerror = null; // Prevent loop
  target.src = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='100' viewBox='0 0 100 100'%3E%3Crect width='100%25' height='100%25' fill='%23FAF6F0'/%3E%3C/svg%3E";
};

/**
 * Video playback error fallback: reverts to original raw video URL
 */
export const handleVideoError = (e, originalUrl) => {
  if (e?.currentTarget && originalUrl && e.currentTarget.src !== originalUrl) {
    e.currentTarget.src = originalUrl;
  }
};
