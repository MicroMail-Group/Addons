export default {
  init(sdk) {
    let activeCard = null;

    function removeSummaryCard() {
      if (activeCard) {
        activeCard.remove();
        activeCard = null;
      }
    }

    function getActiveEmailContext() {
      const proseNodes = document.querySelectorAll(".prose");
      if (!proseNodes.length) return { text: "", links: [] };

      const parts = [];
      const links = [];
      const seenUrls = new Set();

      proseNodes.forEach((node) => {
        const txt = (node.innerText || node.textContent || "").trim();
        if (txt) parts.push(txt);
        node.querySelectorAll("a[href]").forEach((a) => {
          const href = (a.getAttribute("href") || "").trim();
          if (/^https?:\/\//i.test(href) && !seenUrls.has(href) && links.length < 15) {
            seenUrls.add(href);
            const label = (a.innerText || a.textContent || "").trim().slice(0, 60);
            links.push({ label, url: href });
          }
        });
      });

      return {
        text: parts.join("\n\n---\n\n").slice(0, 5000),
        links,
      };
    }

    function parseSummaryResponse(raw) {
      const cleaned = (raw || "")
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();
      try {
        const parsed = JSON.parse(cleaned);
        if (parsed && typeof parsed.summary === "string") {
          const actions = Array.isArray(parsed.actions)
            ? parsed.actions.filter(
                (a) =>
                  a &&
                  typeof a.label === "string" &&
                  a.label.trim() &&
                  typeof a.url === "string" &&
                  /^https?:\/\//i.test(a.url.trim())
              )
            : [];
          return { summary: parsed.summary.trim(), actions: actions.slice(0, 4) };
        }
      } catch {
        // Fallback to plain text summary
      }
      return { summary: cleaned || "No summary available.", actions: [] };
    }

    function showSummaryCard(summary, actions) {
      removeSummaryCard();
      const firstProse = document.querySelector(".prose");
      const scrollArea = firstProse?.closest(".overflow-y-auto");
      const hostParent = scrollArea?.parentElement;
      if (!hostParent || !scrollArea) return;

      const card = document.createElement("div");
      card.className =
        "mx-4 md:mx-6 mt-3 p-3.5 rounded-xl border border-indigo-200/80 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/30 text-slate-800 dark:text-slate-100 text-xs shadow-sm space-y-2.5";

      const header = document.createElement("div");
      header.className = "flex items-start justify-between gap-2";

      const titleWrap = document.createElement("div");
      titleWrap.className = "min-w-0 space-y-1";

      const title = document.createElement("div");
      title.className = "font-semibold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5";
      title.textContent = "Email Summary";

      const body = document.createElement("p");
      body.className = "text-xs text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words";
      body.textContent = summary;

      titleWrap.appendChild(title);
      titleWrap.appendChild(body);

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className =
        "text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1.5 py-0.5 rounded-md flex-shrink-0";
      closeBtn.textContent = "✕";
      closeBtn.onclick = removeSummaryCard;

      header.appendChild(titleWrap);
      header.appendChild(closeBtn);
      card.appendChild(header);

      if (actions.length > 0) {
        const actionRow = document.createElement("div");
        actionRow.className = "flex flex-wrap items-center gap-2 pt-1 border-t border-indigo-200/50 dark:border-indigo-800/50";

        actions.forEach((act) => {
          const linkBtn = document.createElement("a");
          linkBtn.href = act.url.trim();
          linkBtn.target = "_blank";
          linkBtn.rel = "noopener noreferrer";
          linkBtn.className =
            "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs transition-colors whitespace-nowrap";
          linkBtn.textContent = act.label.trim();
          actionRow.appendChild(linkBtn);
        });

        card.appendChild(actionRow);
      }

      hostParent.insertBefore(card, scrollArea);
      activeCard = card;
    }

    sdk.registerSlot("message_header_action", {
      render(container) {
        container.innerHTML = "";
        const wrap = document.createElement("div");
        wrap.className = "relative group";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("aria-label", "Summarize & Extract Actions");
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
        tooltip.textContent = "Summarize";

        btn.onclick = async (e) => {
          e.stopPropagation();
          const { text, links } = getActiveEmailContext();
          if (!text) return;

          btn.disabled = true;
          btn.classList.add("opacity-60", "animate-pulse");

          try {
            const linksText = links.length
              ? `\n\nLinks found in email:\n${links.map((l) => `- ${l.label || "Link"}: ${l.url}`).join("\n")}`
              : "";

            const resp = await fetch("/api/ai/generate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                provider: "powerbrain",
                messages: [
                  {
                    role: "system",
                    content:
                      'Summarize the email in 2 concise sentences and extract any important actionable links (such as tracking a package, verifying an email/account, viewing an invoice, joining a meeting, or confirming an RSVP). Reply strictly as JSON: {"summary":"...","actions":[{"label":"Track Package","url":"https://..."}]}. Only include URLs that actually appear in the email. If there are no important action links, return "actions":[].',
                  },
                  { role: "user", content: text + linksText },
                ],
                max_tokens: 360,
              }),
            });

            if (!resp.ok) {
              throw new Error(`AI summary failed (${resp.status})`);
            }
            const data = await resp.json();
            const { summary, actions } = parseSummaryResponse(data?.text || "");
            showSummaryCard(summary, actions);
          } catch (err) {
            showSummaryCard(err.message || "AI providers are currently unavailable.", []);
          } finally {
            btn.disabled = false;
            btn.classList.remove("opacity-60", "animate-pulse");
          }
        };

        wrap.appendChild(btn);
        wrap.appendChild(tooltip);
        container.appendChild(wrap);
      },
    });
  },
};
