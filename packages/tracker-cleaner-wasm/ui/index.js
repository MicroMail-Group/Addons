export default {
  init(sdk) {
    const stripPixels = sdk.config?.strip_pixels !== false;
    const stripUtm = sdk.config?.strip_utm_links !== false;
    const showBanner = sdk.config?.show_banner !== false;

    const TRACKING_PARAMS = new Set([
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "utm_id",
      "utm_name",
      "fbclid",
      "gclid",
      "dclid",
      "gbraid",
      "wbraid",
      "mc_cid",
      "mc_eid",
      "igshid",
      "msclkid",
      "_hsenc",
      "_hsmi",
      "mkt_tok",
      "vero_id",
      "yclid",
      "oly_enc_id",
      "oly_anon_id",
      "__s",
    ]);

    const TRACKER_URL_PATTERNS = [
      /google-analytics\.com\/collect/i,
      /sendgrid\.net\/wf\/open/i,
      /list-manage\.com\/track\/open/i,
      /mailchi\.mp\/.*\/open/i,
      /hubspot.*\.com\/__ptq\.gif/i,
      /track\.hubspot\.com/i,
      /klaviyomail\.com\/wf\/open/i,
      /mixpanel\.com\/track/i,
      /mailgun\..*\/o\//i,
      /customeriomail\.com\/e\/o\//i,
      /mandrillapp\.com\/track\/open/i,
      /\/beacon\.(gif|png)/i,
      /\/pixel\.(gif|png)/i,
    ];

    let removeBanner = null;
    let lastReportKey = "";
    let scheduled = false;

    function isTrackingPixel(img) {
      const src = (img.getAttribute("src") || "").trim();
      if (!src) return false;

      const w = img.getAttribute("width");
      const h = img.getAttribute("height");
      const style = (img.getAttribute("style") || "").toLowerCase();

      const isTinyAttr =
        (w === "0" || w === "1") && (h === "0" || h === "1");
      const isHiddenStyle =
        style.includes("display:none") ||
        style.includes("display: none") ||
        style.includes("visibility:hidden") ||
        style.includes("visibility: hidden") ||
        (style.includes("width:1px") && style.includes("height:1px")) ||
        (style.includes("width: 1px") && style.includes("height: 1px"));

      if (isTinyAttr || isHiddenStyle) {
        return true;
      }

      return TRACKER_URL_PATTERNS.some((re) => re.test(src));
    }

    function cleanUrl(rawHref) {
      if (!rawHref || !/^https?:\/\//i.test(rawHref)) return { cleaned: rawHref, removed: 0 };
      try {
        const u = new URL(rawHref);
        let removed = 0;
        for (const key of Array.from(u.searchParams.keys())) {
          const lower = key.toLowerCase();
          if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
            u.searchParams.delete(key);
            removed++;
          }
        }
        return { cleaned: u.toString(), removed };
      } catch {
        return { cleaned: rawHref, removed: 0 };
      }
    }

    function cleanRenderedMessages() {
      scheduled = false;
      const containers = document.querySelectorAll(".prose");
      if (!containers.length) {
        if (removeBanner) {
          removeBanner();
          removeBanner = null;
          lastReportKey = "";
        }
        return;
      }

      let pixelsBlocked = 0;
      let linksCleaned = 0;

      containers.forEach((root) => {
        if (stripPixels) {
          root.querySelectorAll("img").forEach((img) => {
            if (img.dataset.mmPrivacyChecked === "1") {
              if (img.dataset.mmPixelBlocked === "1") pixelsBlocked++;
              return;
            }
            img.dataset.mmPrivacyChecked = "1";
            if (isTrackingPixel(img)) {
              img.dataset.mmPixelBlocked = "1";
              img.removeAttribute("src");
              img.style.display = "none";
              pixelsBlocked++;
            }
          });
        }

        if (stripUtm) {
          root.querySelectorAll("a[href]").forEach((a) => {
            if (a.dataset.mmUtmChecked === "1") {
              if (a.dataset.mmUtmRemoved) {
                linksCleaned += Number(a.dataset.mmUtmRemoved) || 0;
              }
              return;
            }
            a.dataset.mmUtmChecked = "1";
            const href = a.getAttribute("href");
            const { cleaned, removed } = cleanUrl(href);
            if (removed > 0 && cleaned !== href) {
              a.setAttribute("href", cleaned);
              a.dataset.mmUtmRemoved = String(removed);
              linksCleaned += removed;
            }
          });
        }
      });

      if (!showBanner) return;

      const total = pixelsBlocked + linksCleaned;
      const reportKey = `${pixelsBlocked}:${linksCleaned}`;
      if (total === 0) {
        if (removeBanner) {
          removeBanner();
          removeBanner = null;
          lastReportKey = "";
        }
        return;
      }

      if (reportKey === lastReportKey && removeBanner) return;
      lastReportKey = reportKey;

      if (removeBanner) removeBanner();
      const parts = [];
      if (pixelsBlocked > 0) {
        parts.push(`${pixelsBlocked} tracking pixel${pixelsBlocked > 1 ? "s" : ""} blocked`);
      }
      if (linksCleaned > 0) {
        parts.push(`${linksCleaned} tracking parameter${linksCleaned > 1 ? "s" : ""} stripped`);
      }

      removeBanner = sdk.addMessageBanner({
        id: "privacy-cleaned",
        type: "success",
        text: `Privacy Guard: ${parts.join(" • ")}`,
        actionLabel: "Dismiss",
        onAction: () => {
          if (removeBanner) {
            removeBanner();
            removeBanner = null;
          }
        },
      });
    }

    const observer = new MutationObserver(() => {
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(cleanRenderedMessages);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    cleanRenderedMessages();
  },
};
