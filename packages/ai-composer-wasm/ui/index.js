export default {
  init(sdk) {
    console.log("[Smart Composer Addon] Initialized with config:", sdk.config);

    let wasmInstance = null;
    let wasmMemory = null;

    // Local WASM Module Loader (Instant Offline Fallback)
    async function loadWasm() {
      if (wasmInstance) return wasmInstance;
      try {
        const wasmUrl = sdk.assetUrl("generator.wasm");
        const resp = await fetch(wasmUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const bytes = await resp.arrayBuffer();
        const { instance } = await WebAssembly.instantiate(bytes, {});
        wasmInstance = instance;
        wasmMemory = instance.exports.memory;
        return wasmInstance;
      } catch (err) {
        console.warn("[Smart Composer] WASM loading fallback:", err);
        return null;
      }
    }

    // Preload WASM fallback
    loadWasm();

    const PROVIDER_OPTIONS = [
      {
        value: "powerbrain",
        model: "gpt-5",
        label: "PowerBrain — gpt-5 (Default, Free & Fast)",
      },
      {
        value: "opencode",
        model: "deepseek-v4-flash-free",
        label: "OpenCode — deepseek-v4-flash-free (Free)",
      },
      {
        value: "fx",
        model: "zai/glm-5.2",
        label: "FX — zai/glm-5.2 (Free)",
      },
      {
        value: "aitopia",
        model: "gpt-4o-mini",
        label: "aitopia — gpt-4o-mini (Free)",
      },
      {
        value: "wasm",
        model: "local-wasm",
        label: "Fast Local WASM (Offline Fallback)",
      },
    ];

    function resolveConfiguredProvider(raw) {
      const s = (raw || "").toLowerCase();
      if (s.includes("opencode") || s.includes("deepseek")) return "opencode";
      if (s.includes("fx") || s.includes("glm")) return "fx";
      if (s.includes("aitopia") || s.includes("4o-mini")) return "aitopia";
      if (s.includes("wasm") || s.includes("offline")) return "wasm";
      return "powerbrain";
    }

    const TONE_MAP = {
      Professional: 0,
      Friendly: 1,
      Concise: 2,
      Urgent: 3,
      Formal: 4,
      Casual: 5,
    };

    const LENGTH_MAP = {
      Standard: 0,
      Concise: 1,
      Detailed: 2,
    };

    // Fast Local WASM Generation (Offline fallback)
    async function generateWithWasm(prompt, toneName, lengthName) {
      const toneCode = TONE_MAP[toneName] ?? 0;
      const lengthCode = LENGTH_MAP[lengthName] ?? 0;
      const inst = await loadWasm();

      if (inst && inst.exports.generate_draft && inst.exports.alloc && wasmMemory) {
        try {
          const encoder = new TextEncoder();
          const encoded = encoder.encode(prompt);
          const promptPtr = inst.exports.alloc(encoded.length);
          new Uint8Array(wasmMemory.buffer, promptPtr, encoded.length).set(encoded);

          const outLenPtr = inst.exports.alloc(4);
          const resultPtr = inst.exports.generate_draft(
            promptPtr,
            encoded.length,
            toneCode,
            lengthCode,
            outLenPtr
          );

          const outLenView = new DataView(wasmMemory.buffer, outLenPtr, 4);
          const outLen = outLenView.getUint32(0, true);

          const resultBytes = new Uint8Array(wasmMemory.buffer, resultPtr, outLen);
          const decoder = new TextDecoder();
          const text = decoder.decode(resultBytes);

          inst.exports.dealloc(promptPtr, encoded.length);
          inst.exports.dealloc(outLenPtr, 4);
          inst.exports.dealloc(resultPtr, outLen);

          return text;
        } catch (e) {
          console.warn("[Smart Composer] WASM execution error:", e);
        }
      }

      return fallbackSynthesis(prompt, toneCode, lengthCode);
    }

    function fallbackSynthesis(prompt, toneCode, lengthCode) {
      const p = prompt.trim();
      const pLower = p.toLowerCase();
      const isFriendly = toneCode === 1 || toneCode === 5;
      const isConcise = lengthCode === 1 || toneCode === 2;

      if (
        pLower.includes("great") ||
        pLower.includes("good job") ||
        pLower.includes("thank") ||
        pLower.includes("awesome") ||
        pLower.includes("kudos") ||
        pLower.includes("well done")
      ) {
        if (isConcise) {
          return isFriendly
            ? "Thanks so much, really appreciate the kind words!"
            : "Thank you, I appreciate the positive feedback!";
        }
        return isFriendly
          ? "Hi there,\n\nThanks so much for the kind words! It was great working on this, and I really appreciate your support.\n\nWarmly,"
          : "Hello,\n\nThank you for reaching out and sharing the positive feedback. I appreciate your support.\n\nBest regards,";
      }

      if (pLower.includes("meet") || pLower.includes("sync") || pLower.includes("schedule") || pLower.includes("call")) {
        if (isConcise) {
          return isFriendly
            ? "Would you be free for a quick chat later this week? Let me know what time works best for you!"
            : "Could we schedule a brief sync to discuss this? Please let me know your availability.";
        }
      }

      if (isConcise) {
        return isFriendly
          ? `Just checking in regarding ${p}—let me know your thoughts when you have a moment!`
          : `Following up regarding ${p}. Please let me know your thoughts.`;
      }

      const isUrgent = toneCode === 3;
      const isFormal = toneCode === 4;

      let greeting = "Hello,";
      if (isFormal) greeting = "Dear Team,";
      else if (isFriendly) greeting = "Hi there,";

      let signoff = "Best regards,";
      if (toneCode === 1) signoff = "Warmly,";
      else if (toneCode === 3) signoff = "Regards,";
      else if (toneCode === 4) signoff = "Sincerely,";
      else if (toneCode === 5) signoff = "Cheers,";

      if (lengthCode === 2) {
        return `${greeting}\n\nI hope you are having a productive week.\n\nI am reaching out to provide complete context regarding ${p}.\n\nKey Highlights:\n- Overview: Reviewing requirements and deliverables aligned with our target schedule.\n- Key Objective: Ensure all stakeholder questions are addressed proactively.\n- Next Action: Finalize discussion points and schedule a brief sync to confirm next steps.\n\nPlease review at your convenience and let me know if you would like any adjustments.\n\n${signoff}`;
      }

      if (isUrgent) {
        return `${greeting}\n\nI am writing to urgently follow up regarding ${p}. We need to align on this promptly.\n\nPlease review the details and let me know your feedback as soon as possible.\n\n${signoff}`;
      }

      if (isFriendly) {
        return `${greeting}\n\nHope all is well on your end.\n\nJust wanted to reach out regarding ${p}. Whenever you get a chance, let me know your thoughts.\n\nLooking forward to catching up soon.\n\n${signoff}`;
      }

      return `${greeting}\n\nI hope this email finds you well.\n\nI am writing regarding ${p}. I wanted to share this with you and gather your thoughts on how best to proceed.\n\nPlease let me know if you have any questions or if you would like to schedule a quick call.\n\n${signoff}`;
    }

    function buildPromptMessages(prompt, tone, length, mode, targetLang) {
      const toneDesc = {
        Professional: "polite and professional",
        Friendly: "friendly and conversational",
        Concise: "direct and brief",
        Urgent: "urgent and time-sensitive",
        Formal: "formal and respectful",
        Casual: "casual and relaxed",
      }[tone] || "natural";

      if (mode === "polish") {
        return [
          {
            role: "system",
            content:
              "You proofread and polish email drafts. Fix all grammar, spelling, punctuation, and awkward phrasing while preserving the user's original meaning and details. Match the requested tone. Output only the polished email body.",
          },
          {
            role: "user",
            content: `Polish and fix grammar for this email draft in a ${toneDesc} tone:\n\n${prompt}`,
          },
        ];
      }

      if (mode === "translate") {
        const lang = targetLang || "Spanish";
        return [
          {
            role: "system",
            content:
              `You translate emails accurately into ${lang}, preserving formatting, greeting, sign-off, and a ${toneDesc} tone. Output only the translated email body.`,
          },
          {
            role: "user",
            content: `Translate this email into ${lang}:\n\n${prompt}`,
          },
        ];
      }

      const isConcise = length === "Concise";
      const replyMatch = prompt.match(
        /^(?:in\s+)?(?:respond|response|reply|answer)(?:\s+(?:to|back to)(?:\s+this)?)?[:\s]+["'“]?(.+?)["'”]?$/i
      );
      const incoming = replyMatch && replyMatch[1].trim()
        ? replyMatch[1].trim().replace(/^["'“]|["'”]$/g, "").trim()
        : null;

      const lengthDesc = {
        Concise: "strictly 1 to 2 short sentences",
        Standard: "2 to 3 concise paragraphs",
        Detailed: "detailed with clear bulleted action items",
      }[length] || "2 to 3 concise paragraphs";

      if (incoming) {
        return [
          {
            role: "system",
            content: isConcise
              ? "You draft concise email replies. Write strictly 1 or 2 short sentences directly answering what the sender said. Never use placeholder brackets like [Recipient] or [Name]. Output only the email reply body."
              : "You draft email replies in a natural human voice matching the requested tone and length. Never use placeholder brackets like [Recipient] or [Name]. Output only the email reply body.",
          },
          {
            role: "user",
            content: `The sender wrote to you:\n"${incoming}"\n\nWrite a ${toneDesc} reply (${lengthDesc}):`,
          },
        ];
      }

      return [
        {
          role: "system",
          content: isConcise
            ? "You draft concise email messages. Write strictly 1 or 2 short sentences based on the user's request. Never use placeholder brackets like [Recipient] or [Name]. Output only the email body."
            : "You draft email messages based strictly on the user's request. Write in a natural human voice matching the requested tone and length. Never use placeholder brackets like [Name] or [Recipient]. Output only the email body.",
        },
        {
          role: "user",
          content: `Write a ${toneDesc} email (${lengthDesc}) for this request:\n${prompt}`,
        },
      ];
    }

    function cleanGeneratedText(text, isConcise) {
      let generated = (text || "").trim();
      if (!generated) return "";

      generated = generated
        .replace(/\[\s*(?:Recipient|Name|Your Name|Sender|Colleague|Insert [^\]]+)\s*\]/gi, "")
        .replace(/^["'`]+|["'`]+$/g, "")
        .trim();

      if (isConcise) {
        const sentences = generated.match(/[^.!?\n]+[.!?\n]*/g) || [generated];
        if (sentences.length > 2) {
          generated = sentences.slice(0, 2).join(" ").trim();
        }
      }
      return generated;
    }

    // Modal Manager
    let modalEl = null;

    function createModal() {
      if (modalEl) return modalEl;

      const overlay = document.createElement("div");
      overlay.id = "smart-composer-modal-overlay";
      overlay.className =
        "fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm transition-opacity";
      overlay.style.display = "none";

      const providerOptsHTML = PROVIDER_OPTIONS.map(
        (opt) => `<option value="${opt.value}">${opt.label}</option>`
      ).join("");

      overlay.innerHTML = `
        <div class="relative w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 flex flex-col gap-4 text-slate-900 dark:text-slate-100 max-h-[92vh] overflow-y-auto">
          <!-- Header -->
          <div class="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </div>
              <div>
                <h3 class="text-sm font-bold tracking-tight">Smart Email Composer</h3>
                <div class="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400" id="smart-engine-badge">
                  <span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                  <span>Free Public AI Models (with Local WASM Fallback)</span>
                </div>
              </div>
            </div>
            <button type="button" id="smart-modal-close-btn" class="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors" title="Close (Esc)">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <!-- Mode Tabs (Draft / Polish & Grammar / Translate) -->
          <div class="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90" id="smart-mode-tabs">
            <button type="button" data-mode="draft" class="smart-mode-tab px-2 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs transition-all">
              Draft
            </button>
            <button type="button" data-mode="polish" class="smart-mode-tab px-2 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-all">
              Polish &amp; Grammar
            </button>
            <button type="button" data-mode="translate" class="smart-mode-tab px-2 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-all">
              Translate
            </button>
          </div>

          <!-- Quick Starters -->
          <div id="smart-quick-starters-wrap">
            <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
              Quick Starters
            </div>
            <div class="flex flex-wrap gap-1.5" id="smart-quick-starters">
              <button type="button" class="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-700 dark:text-slate-300 transition-colors" data-prompt="Follow up on the project proposal sent last week, asking if there are any questions or feedback.">
                Proposal Follow-up
              </button>
              <button type="button" class="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-700 dark:text-slate-300 transition-colors" data-prompt="Schedule a 20-minute sync on Thursday at 2 PM to review mockup revisions.">
                Meeting Request
              </button>
              <button type="button" class="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-700 dark:text-slate-300 transition-colors" data-prompt="Politely decline the vendor partnership proposal while leaving the door open for future collaboration.">
                Polite Decline
              </button>
              <button type="button" class="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:border-indigo-400 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-slate-700 dark:text-slate-300 transition-colors" data-prompt="Status update: phase 1 deliverables completed on schedule, QA testing underway.">
                Status Update
              </button>
            </div>
          </div>

          <!-- Prompt Input -->
          <div class="space-y-1.5">
            <label for="smart-prompt-input" class="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
              <span id="smart-prompt-label">What would you like to write?</span>
              <span class="text-[11px] font-normal text-slate-400">Ctrl+Enter to run</span>
            </label>
            <textarea
              id="smart-prompt-input"
              rows="3"
              placeholder="e.g. Write an email to Sarah thanking her for organizing the demo, and proposing Tuesday at 10 AM to finalize the scope..."
              class="w-full p-3 text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 placeholder-slate-400 resize-none text-slate-900 dark:text-slate-100 leading-relaxed"
            ></textarea>
          </div>

          <!-- Target Language (Translate mode only) -->
          <div id="smart-translate-lang-wrap" style="display: none;">
            <label for="smart-translate-lang" class="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Target Language
            </label>
            <select id="smart-translate-lang" class="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500">
              <option value="Spanish">Spanish</option>
              <option value="French">French</option>
              <option value="German">German</option>
              <option value="Portuguese">Portuguese</option>
              <option value="Italian">Italian</option>
              <option value="Japanese">Japanese</option>
              <option value="Chinese (Simplified)">Chinese (Simplified)</option>
              <option value="Korean">Korean</option>
              <option value="Arabic">Arabic</option>
              <option value="English">English</option>
            </select>
          </div>

          <!-- Provider, Tone & Length Controls -->
          <div class="space-y-2.5">
            <div>
              <label for="smart-provider-select" class="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                AI Model / Provider
              </label>
              <select id="smart-provider-select" class="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500">
                ${providerOptsHTML}
              </select>
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div>
                <label for="smart-tone-select" class="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tone
                </label>
                <select id="smart-tone-select" class="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500">
                  <option value="Professional" selected>Professional (Balanced)</option>
                  <option value="Friendly">Friendly</option>
                  <option value="Concise">Concise</option>
                  <option value="Urgent">Urgent</option>
                  <option value="Formal">Formal</option>
                  <option value="Casual">Casual</option>
                </select>
              </div>
              <div>
                <label for="smart-length-select" class="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Length
                </label>
                <select id="smart-length-select" class="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500">
                  <option value="Standard" selected>Standard (2-3 paragraphs)</option>
                  <option value="Concise">Short (1-2 sentences)</option>
                  <option value="Detailed">Detailed with Action Items</option>
                </select>
              </div>
            </div>
          </div>

          <!-- Generate Button -->
          <button
            type="button"
            id="smart-generate-btn"
            class="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white text-xs font-semibold shadow-sm transition-all flex items-center justify-center gap-2"
          >
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span>Generate Draft</span>
          </button>

          <!-- Generated Draft Output Area -->
          <div id="smart-draft-container" class="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800" style="display: none;">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-slate-700 dark:text-slate-300" id="smart-draft-label">
                Generated Draft
              </span>
              <button
                type="button"
                id="smart-copy-btn"
                class="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
              >
                Copy to Clipboard
              </button>
            </div>
            <textarea
              id="smart-draft-output"
              rows="6"
              class="w-full p-3 text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900 dark:text-slate-100 leading-relaxed font-sans"
            ></textarea>
            <div class="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                id="smart-discard-btn"
                class="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                id="smart-insert-btn"
                class="px-4 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-sm transition-colors flex items-center gap-1.5"
              >
                <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                </svg>
                <span>Insert into Email</span>
              </button>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);
      modalEl = overlay;

      const promptInput = overlay.querySelector("#smart-prompt-input");
      const promptLabel = overlay.querySelector("#smart-prompt-label");
      const startersWrap = overlay.querySelector("#smart-quick-starters-wrap");
      const translateWrap = overlay.querySelector("#smart-translate-lang-wrap");
      const translateLangSelect = overlay.querySelector("#smart-translate-lang");
      const modeTabs = overlay.querySelectorAll(".smart-mode-tab");
      let currentMode = "draft";

      const setMode = (mode) => {
        currentMode = mode;
        modeTabs.forEach((tab) => {
          const active = tab.dataset.mode === mode;
          tab.className = active
            ? "smart-mode-tab px-2 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs transition-all"
            : "smart-mode-tab px-2 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-all";
        });
        startersWrap.style.display = mode === "draft" ? "block" : "none";
        translateWrap.style.display = mode === "translate" ? "block" : "none";

        if (mode === "polish") {
          promptLabel.textContent = "Draft to polish & fix grammar";
          promptInput.placeholder = "Paste or edit your draft here...";
          if (!promptInput.value.trim()) {
            const composeBox = document.querySelector("textarea[placeholder*='Write'], textarea[placeholder*='message'], textarea");
            if (composeBox && composeBox.value.trim()) {
              promptInput.value = composeBox.value.trim();
            }
          }
          generateBtn.querySelector("span").textContent = "Polish & Fix Grammar";
        } else if (mode === "translate") {
          promptLabel.textContent = "Draft to translate";
          promptInput.placeholder = "Paste or type the email text to translate...";
          if (!promptInput.value.trim()) {
            const composeBox = document.querySelector("textarea[placeholder*='Write'], textarea[placeholder*='message'], textarea");
            if (composeBox && composeBox.value.trim()) {
              promptInput.value = composeBox.value.trim();
            }
          }
          generateBtn.querySelector("span").textContent = "Translate Draft";
        } else {
          promptLabel.textContent = "What would you like to write?";
          promptInput.placeholder = "e.g. Write an email to Sarah thanking her for organizing the demo, and proposing Tuesday at 10 AM to finalize the scope...";
          generateBtn.querySelector("span").textContent = "Generate Draft";
        }
      };

      modeTabs.forEach((tab) => {
        tab.onclick = () => setMode(tab.dataset.mode);
      });
      const providerSelect = overlay.querySelector("#smart-provider-select");
      const toneSelect = overlay.querySelector("#smart-tone-select");
      const lengthSelect = overlay.querySelector("#smart-length-select");
      const generateBtn = overlay.querySelector("#smart-generate-btn");
      const draftContainer = overlay.querySelector("#smart-draft-container");
      const draftLabel = overlay.querySelector("#smart-draft-label");
      const draftOutput = overlay.querySelector("#smart-draft-output");
      const copyBtn = overlay.querySelector("#smart-copy-btn");
      const insertBtn = overlay.querySelector("#smart-insert-btn");
      const discardBtn = overlay.querySelector("#smart-discard-btn");
      const closeBtn = overlay.querySelector("#smart-modal-close-btn");

      if (sdk.config?.provider && providerSelect) {
        providerSelect.value = resolveConfiguredProvider(sdk.config.provider);
      }
      if (sdk.config?.default_tone && toneSelect) {
        toneSelect.value = sdk.config.default_tone;
      }
      if (sdk.config?.default_length && lengthSelect) {
        lengthSelect.value = sdk.config.default_length;
      }

      const closeModal = () => {
        overlay.style.display = "none";
      };

      closeBtn.onclick = closeModal;
      discardBtn.onclick = closeModal;

      overlay.onclick = (e) => {
        if (e.target === overlay) {
          closeModal();
        }
      };

      document.addEventListener("keydown", (e) => {
        if (overlay.style.display !== "none" && e.key === "Escape") {
          closeModal();
        }
      });

      const starterBtns = overlay.querySelectorAll("#smart-quick-starters button");
      starterBtns.forEach((b) => {
        b.onclick = () => {
          promptInput.value = b.dataset.prompt;
          promptInput.focus();
        };
      });

      // Generation trigger
      const triggerGeneration = async () => {
        const prompt = promptInput.value.trim();
        if (!prompt) {
          promptInput.focus();
          return;
        }

        const provider = providerSelect.value;
        const selectedOpt = PROVIDER_OPTIONS.find((o) => o.value === provider);
        const tone = toneSelect.value;
        const length = lengthSelect.value;

        generateBtn.disabled = true;
        generateBtn.classList.add("opacity-60", "cursor-not-allowed");
        generateBtn.innerHTML = `
          <svg class="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          <span>Drafting with ${selectedOpt ? selectedOpt.model : "AI"}...</span>
        `;

        try {
          let generated = "";
          let usedLabel = "Local WASM";

          if (provider !== "wasm") {
            const messages = buildPromptMessages(
              prompt,
              tone,
              length,
              currentMode,
              translateLangSelect?.value || "Spanish"
            );
            const maxTokens = { Concise: 120, Standard: 350, Detailed: 700 }[length] || 350;

            try {
              const resp = await fetch("/api/ai/generate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  provider,
                  model: selectedOpt?.model || "",
                  messages,
                  max_tokens: maxTokens,
                }),
              });

              if (resp.ok) {
                const data = await resp.json();
                if (data && data.text) {
                  generated = cleanGeneratedText(data.text, length === "Concise");
                  usedLabel = `${data.provider} (${data.model})`;
                }
              } else {
                console.warn("[Smart Composer] Public AI API error:", resp.status);
              }
            } catch (apiErr) {
              console.warn("[Smart Composer] Public AI fetch failed, falling back to WASM:", apiErr);
            }
          }

          if (!generated) {
            generated = await generateWithWasm(prompt, tone, length);
            usedLabel = "Local WASM Fallback";
          }

          draftLabel.textContent = `Generated Draft · ${usedLabel}`;
          draftOutput.value = generated.trim();
          draftContainer.style.display = "block";
          draftOutput.focus();
          draftContainer.scrollIntoView({ behavior: "smooth" });
        } catch (err) {
          console.error("[Smart Composer] Generation failed:", err);
          const fallback = await generateWithWasm(prompt, tone, length);
          draftLabel.textContent = "Generated Draft · Local WASM Fallback";
          draftOutput.value = fallback.trim();
          draftContainer.style.display = "block";
        } finally {
          generateBtn.disabled = false;
          generateBtn.classList.remove("opacity-60", "cursor-not-allowed");
          generateBtn.innerHTML = `
            <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span>Regenerate Draft</span>
          `;
        }
      };

      generateBtn.onclick = triggerGeneration;

      promptInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          triggerGeneration();
        }
      });

      copyBtn.onclick = async () => {
        if (draftOutput.value) {
          await navigator.clipboard.writeText(draftOutput.value);
          const orig = copyBtn.textContent;
          copyBtn.textContent = "Copied!";
          setTimeout(() => {
            copyBtn.textContent = orig;
          }, 1500);
        }
      };

      insertBtn.onclick = () => {
        const text = draftOutput.value.trim();
        if (text) {
          sdk.insertComposeText(text);
          closeModal();
        }
      };

      return overlay;
    }

    function openModal() {
      const modal = createModal();
      modal.style.display = "flex";
      const promptInput = modal.querySelector("#smart-prompt-input");
      if (promptInput) {
        setTimeout(() => promptInput.focus(), 50);
      }
    }

    // Register "Smart" Button in compose_actions slot
    sdk.registerSlot("compose_actions", {
      render(container) {
        container.innerHTML = "";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.title = "Compose email with smart assistant";
        btn.className =
          "flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg transition-colors text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-indigo-600 dark:hover:text-indigo-400";
        btn.innerHTML = `
          <svg class="w-3.5 h-3.5 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
          </svg>
          <span>Smart</span>
        `;

        btn.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          openModal();
        };

        container.appendChild(btn);
      },
    });
  },
};
