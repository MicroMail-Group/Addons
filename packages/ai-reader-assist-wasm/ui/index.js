export default {
  init(sdk) {
    const defaultLang = sdk.config?.default_translate_lang || "English";
    let removeBanner = null;

    function getActiveMessageText() {
      const proseNodes = document.querySelectorAll(".prose");
      if (!proseNodes.length) return "";
      const parts = [];
      proseNodes.forEach((node) => {
        const txt = (node.innerText || node.textContent || "").trim();
        if (txt) parts.push(txt);
      });
      return parts.join("\n\n---\n\n").slice(0, 6000);
    }

    function showResultBanner(title, body, type = "info") {
      if (removeBanner) {
        removeBanner();
        removeBanner = null;
      }
      removeBanner = sdk.addMessageBanner({
        id: "ai-reader-result",
        type,
        text: `${title}: ${body}`,
        actionLabel: "Dismiss",
        onAction: () => {
          if (removeBanner) {
            removeBanner();
            removeBanner = null;
          }
        },
      });
    }

    async function runAI(messages, maxTokens) {
      const resp = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "powerbrain",
          messages,
          max_tokens: maxTokens,
        }),
      });
      if (!resp.ok) {
        throw new Error(`AI request failed (${resp.status})`);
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
        btn.setAttribute("aria-label", "AI Assist (Summarize & Translate)");
        btn.className =
          "w-8 h-8 rounded-full flex items-center justify-center bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 text-indigo-600 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/70 transition-all hover:scale-110 active:scale-95 shadow-sm";
        btn.innerHTML = `
          <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
          </svg>
        `;

        const tooltip = document.createElement("span");
        tooltip.className =
          "pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-900 text-white text-[10px] font-medium px-2 py-0.5 rounded shadow-md whitespace-nowrap z-30";
        tooltip.textContent = "AI Assist";

        const menu = document.createElement("div");
        menu.className =
          "hidden absolute right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 z-50 space-y-2.5 text-left";
        menu.innerHTML = `
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <span class="text-xs font-bold text-slate-800 dark:text-slate-100">AI Message Assist</span>
            <button type="button" class="mm-ai-close text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs px-1">✕</button>
          </div>
          <button type="button" class="mm-ai-summarize w-full px-3 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors text-center">
            Summarize &amp; Extract Actions
          </button>
          <div class="pt-1 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <label class="block text-[11px] font-medium text-slate-500 dark:text-slate-400">One-Click Translate</label>
            <div class="flex items-center gap-1.5">
              <select class="mm-ai-lang flex-1 min-w-0 px-2 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200">
                <option value="English">English</option>
                <option value="Spanish">Spanish</option>
                <option value="French">French</option>
                <option value="German">German</option>
                <option value="Portuguese">Portuguese</option>
                <option value="Italian">Italian</option>
                <option value="Japanese">Japanese</option>
                <option value="Chinese (Simplified)">Chinese</option>
                <option value="Korean">Korean</option>
                <option value="Arabic">Arabic</option>
              </select>
              <button type="button" class="mm-ai-translate px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600 text-white whitespace-nowrap">
                Translate
              </button>
            </div>
          </div>
        `;

        const langSelect = menu.querySelector(".mm-ai-lang");
        if (langSelect) langSelect.value = defaultLang;

        const closeMenu = () => menu.classList.add("hidden");
        menu.querySelector(".mm-ai-close").onclick = (e) => {
          e.stopPropagation();
          closeMenu();
        };

        btn.onclick = (e) => {
          e.stopPropagation();
          menu.classList.toggle("hidden");
        };

        document.addEventListener("click", (e) => {
          if (!wrap.contains(e.target)) closeMenu();
        });

        const summarizeBtn = menu.querySelector(".mm-ai-summarize");
        summarizeBtn.onclick = async () => {
          const text = getActiveMessageText();
          if (!text) return;
          const orig = summarizeBtn.textContent;
          summarizeBtn.disabled = true;
          summarizeBtn.textContent = "Summarizing...";
          try {
            const out = await runAI(
              [
                {
                  role: "system",
                  content:
                    "Summarize this email in 2 concise sentences and list any concrete action items/deadlines as brief bullet points. Keep total output compact.",
                },
                { role: "user", content: text },
              ],
              260
            );
            closeMenu();
            showResultBanner("AI Summary & Actions", out || "No summary returned.", "info");
          } catch (err) {
            showResultBanner("AI Assist", err.message || "AI providers unavailable.", "warning");
          } finally {
            summarizeBtn.disabled = false;
            summarizeBtn.textContent = orig;
          }
        };

        const translateBtn = menu.querySelector(".mm-ai-translate");
        translateBtn.onclick = async () => {
          const text = getActiveMessageText();
          if (!text) return;
          const targetLang = langSelect?.value || "English";
          const orig = translateBtn.textContent;
          translateBtn.disabled = true;
          translateBtn.textContent = "...";
          try {
            const out = await runAI(
              [
                {
                  role: "system",
                  content: `Translate the following email accurately into ${targetLang}. Output only the translation.`,
                },
                { role: "user", content: text },
              ],
              500
            );
            closeMenu();
            showResultBanner(`Translated (${targetLang})`, out || "No translation returned.", "info");
          } catch (err) {
            showResultBanner("AI Translate", err.message || "Translation unavailable.", "warning");
          } finally {
            translateBtn.disabled = false;
            translateBtn.textContent = orig;
          }
        };

        wrap.appendChild(btn);
        wrap.appendChild(tooltip);
        wrap.appendChild(menu);
        container.appendChild(wrap);
      },
    });
  },
};
