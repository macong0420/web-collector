"use strict";

function extractPageMeta() {
  const getMetaContent = (selector) => {
    const el = document.querySelector(selector);
    return el ? (el.getAttribute("content") || "").trim() : "";
  };

  const getFaviconUrl = () => {
    const link = document.querySelector('link[rel="icon"], link[rel="shortcut icon"]');
    if (link) {
      const href = link.getAttribute("href");
      if (href) {
        try {
          return new URL(href, window.location.origin).href;
        } catch (_e) {
          // ignore
        }
      }
    }
    return `${window.location.origin}/favicon.ico`;
  };

  const description =
    getMetaContent('meta[name="description"]') ||
    getMetaContent('meta[property="og:description"]') ||
    getMetaContent('meta[name="twitter:description"]');

  const ogImage = getMetaContent('meta[property="og:image"]');

  const firstParagraph = (() => {
    const paragraphs = document.querySelectorAll("p");
    for (const p of paragraphs) {
      const text = (p.textContent || "").trim();
      if (text.length > 50) return text.slice(0, 500);
    }
    return "";
  })();

  return {
    title: document.title || "",
    description: (description || firstParagraph).slice(0, 500),
    ogImage: ogImage || "",
    favicon: getFaviconUrl(),
    url: window.location.href,
  };
}
