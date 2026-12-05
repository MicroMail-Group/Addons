export default {
  init(sdk) {
    const defaultLang = sdk.config?.default_language || "English";
    const defaultMode = sdk.config?.display_mode || "Inline";
    let removeBanner = null;
    let modalEl = null;

    const LANGUAGES = [
      "English",
      "Spanish",
      "French",
      "German",
      "Portuguese",
      "Italian",
      "Japanese",
      "Chinese (Simplified)",
      "Korean",
      "Arabic",
    ];

    function restoreOriginalInline() {
      document.querySelectorAll(".prose").forEach((node) => {
        if (node.dataset.mmOrigHtml !== undefined) {
          node.innerHTML = node.dataset.mmOrigHtml;
          delete node.dataset.mmOrigHtml;
          delete node.dataset.mmTranslatedLang;
        }
      });
      if (removeBanner) {
        removeBanner();
        removeBanner = null;
      }
    }

    function showTranslationModal(lang, translatedText) {
      if (modalEl) modalEl.remove();
      const overlay = document.createElement("div");
      overlay.className =
        "fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4";
      overlay.innerHTML = `
        <div class="w-full max-w-lg max-h-[85vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-slate-800">
            <span class="text-sm font-semibold text-slate-900 dark:text-slate-100">Translated to ${lang}</span>
            <button type="button" class="mm-tr-close text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm px-1.5 py-0.5 rounded-lg">✕</button>
          </div>
          <div class="p-4 overflow-y-auto text-xs sm:text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">${translatedText
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")}</div>
          <div class="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-100 dark:border-slate-800">
            <button type="button" class="mm-tr-copy px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">Copy</button>
            <button type="button" class="mm-tr-close-btn px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900">Done</button>
          </div>
        </div>
      `;
      const close = () => {
        overlay.remove();
        modalEl = null;
      };
      overlay.querySelector(".mm-tr-close").onclick = close;
      overlay.querySelector(".mm-tr-close-btn").onclick = close;
      overlay.onclick = (e) => {
        if (e.target === overlay) close();
      };
      const copyBtn = overlay.querySelector(".mm-tr-copy");
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(translatedText);
          copyBtn.textContent = "Copied";
        } catch {
          copyBtn.textContent = "Copy failed";
        }
      };
      document.body.appendChild(overlay);
      modalEl = overlay;
    }

    async function translateText(text, targetLang) {
      const resp = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "powerbrain",
          messages: [
            {
              role: "system",
              content: `Translate the following email accurately into ${targetLang}. Preserve paragraph breaks and tone. Output only the translated text.`,
            },
            { role: "user", content: text },
          ],
          max_tokens: 700,
        }),
      });
      if (!resp.ok) {
        throw new Error(`Translation request failed (${resp.status})`);
      }
      const data = await resp.json();
      return (data?.text || "").trim();
    }

    sdk.registerSlot("message_header_action", {
      render(container) {
        container.innerHTML = "";
        const wrap = document.createElement("div");
        wrap.className = "relative group";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("aria-label", "Translate Email");
        btn.className =
          "w-8 h-8 rounded-full flex items-center justify-center bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-all hover:scale-110 active:scale-95 shadow-sm";
        btn.innerHTML = `
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129" />
          </svg>
        `;

        const tooltip = document.createElement("span");
        tooltip.className =
          "pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-900 text-white text-[10px] font-medium px-2 py-0.5 rounded shadow-md whitespace-nowrap z-30";
        tooltip.textContent = "Translate";

        const langOpts = LANGUAGES.map(
          (l) => `<option value="${l}" ${l === defaultLang ? "selected" : ""}>${l}</option>`
        ).join("");

        const menu = document.createElement("div");
        menu.className =
          "hidden absolute right-0 mt-2 w-64 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 z-50 space-y-2.5 text-left";
        menu.innerHTML = `
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <span class="text-xs font-bold text-slate-800 dark:text-slate-100">Translate Email</span>
            <button type="button" class="mm-tr-menu-close text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs px-1">✕</button>
          </div>
          <select class="mm-tr-lang w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200">
            ${langOpts}
          </select>
          <div class="flex items-center gap-1.5">
            <button type="button" class="mm-tr-inline flex-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors">
              Inline
            </button>
            <button type="button" class="mm-tr-modal flex-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 transition-colors">
              In Modal
            </button>
          </div>
          <button type="button" class="mm-tr-restore hidden w-full px-2.5 py-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline text-center">
            Show Original Text
          </button>
        `;

        const closeMenu = () => menu.classList.add("hidden");
        menu.querySelector(".mm-tr-menu-close").onclick = (e) => {
          e.stopPropagation();
          closeMenu();
        };

        btn.onclick = (e) => {
          e.stopPropagation();
          const hasTranslated = Boolean(document.querySelector(".prose[data-mm-orig-html]"));
          menu.querySelector(".mm-tr-restore").classList.toggle("hidden", !hasTranslated);
          menu.classList.toggle("hidden");
        };

        document.addEventListener("click", (e) => {
          if (!wrap.contains(e.target)) closeMenu();
        });

        const langSelect = menu.querySelector(".mm-tr-lang");
        const inlineBtn = menu.querySelector(".mm-tr-inline");
        const modalBtn = menu.querySelector(".mm-tr-modal");
        const restoreBtn = menu.querySelector(".mm-tr-restore");

        if (defaultMode === "Modal") {
          modalBtn.classList.replace("bg-slate-100", "bg-indigo-600");
          modalBtn.classList.replace("text-slate-800", "text-white");
          inlineBtn.classList.replace("bg-indigo-600", "bg-slate-100");
          inlineBtn.classList.replace("text-white", "text-slate-800");
        }

        restoreBtn.onclick = () => {
          restoreOriginalInline();
          closeMenu();
        };

        const run = async (mode) => {
          const proseNodes = Array.from(document.querySelectorAll(".prose"));
          if (!proseNodes.length) return;
          const targetLang = langSelect?.value || defaultLang;
          const activeBtn = mode === "inline" ? inlineBtn : modalBtn;
          const origLabel = activeBtn.textContent;
          inlineBtn.disabled = true;
          modalBtn.disabled = true;
          activeBtn.textContent = "Translating...";

          try {
            if (mode === "inline") {
              for (const node of proseNodes) {
                if (node.dataset.mmOrigHtml === undefined) {
                  node.dataset.mmOrigHtml = node.innerHTML;
                }
                const sourceText = (node.innerText || node.textContent || "").trim().slice(0, 6000);
                if (!sourceText) continue;
                const translated = await translateText(sourceText, targetLang);
                if (translated) {
                  const safe = translated
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")
                    .replace(/\n/g, "<br>");
                  node.innerHTML = `<div class="whitespace-pre-wrap leading-relaxed">${safe}</div>`;
                  node.dataset.mmTranslatedLang = targetLang;
                }
              }
              closeMenu();
              if (removeBanner) removeBanner();
              removeBanner = sdk.addMessageBanner({
                id: "translated-inline",
                type: "info",
                text: `Translated email inline to ${targetLang}.`,
                actionLabel: "Show Original",
                onAction: restoreOriginalInline,
              });
            } else {
              const combined = proseNodes
                .map((n) => (n.innerText || n.textContent || "").trim())
                .filter(Boolean)
                .join("\n\n---\n\n")
                .slice(0, 6000);
              const translated = await translateText(combined, targetLang);
              closeMenu();
              showTranslationModal(targetLang, translated || "No translation returned.");
            }
          } catch (err) {
            if (removeBanner) removeBanner();
            removeBanner = sdk.addMessageBanner({
              id: "translate-error",
              type: "warning",
              text: `Translator: ${err.message || "Translation unavailable."}`,
              actionLabel: "Dismiss",
              onAction: () => {
                if (removeBanner) {
                  removeBanner();
                  removeBanner = null;
                }
              },
            });
          } finally {
            inlineBtn.disabled = false;
            modalBtn.disabled = false;
            activeBtn.textContent = origLabel;
          }
        };

        inlineBtn.onclick = () => run("inline");
        modalBtn.onclick = () => run("modal");

        wrap.appendChild(btn);
        wrap.appendChild(tooltip);
        wrap.appendChild(menu);
        container.appendChild(wrap);
      },
    });
  },
};
