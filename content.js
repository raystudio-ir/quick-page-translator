// On-demand content script v2.4.0:
// Extracts visible text nodes, deduplicates identical strings before batching,
// replaces text live, toggles RTL cleanly, and supports optional Realtime MutationObserver mode
// for dynamically added content (infinite scroll, modals, dropdowns, SPA navigation).

(() => {
  if (window.__QPT_CONTENT_VERSION__ === "2.4.0") {
    return;
  }
  window.__QPT_CONTENT_VERSION__ = "2.4.0";

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEXTAREA",
    "INPUT",
    "SELECT",
    "OPTION",
    "CODE",
    "PRE",
    "KBD",
    "SAMP",
    "SVG",
    "MATH",
    "IFRAME",
    "CANVAS",
    "TEMPLATE",
    "OBJECT",
    "EMBED"
  ]);

  const RTL_LANGS = new Set(["fa", "ar", "ur", "he", "ps", "ku", "sd", "yi"]);
  const STYLE_ELEMENT_ID = "qpt-rtl-style";
  const REALTIME_DEBOUNCE_MS = 850;

  const originalTextMap = new WeakMap();
  const translatedNodes = new Set();
  const processedNodes = new WeakSet(); // Tracks already-translated or queued nodes

  let originalDocState = null;
  let isTranslated = false;
  let isTranslating = false;
  let cancelRequested = false;

  // Realtime observer state
  let translationGen = 0; // Incremented on restore / new full translation / disable realtime
  let activeTranslationConfig = null; // { engine, sourceLang, targetLang, settings }
  let realtimeEnabled = false;
  let realtimeObserver = null;
  let realtimeDebounceTimer = null;
  let pendingNewNodes = new Set();
  let isProcessingQueue = false;
  let isApplyingTranslation = false; // Guard against infinite MutationObserver loops

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function emitProgress(payload) {
    chrome.runtime.sendMessage({
      type: "PROGRESS_UPDATE",
      payload: {
        ...payload,
        realtimeActive: Boolean(realtimeEnabled && realtimeObserver && isTranslated)
      }
    }).catch(() => {});
  }

  function isElementHidden(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
    if (el.hidden) return true;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return true;
    if (parseFloat(style.opacity) === 0) return true;
    return false;
  }

  function shouldSkipAncestor(node) {
    let el = node.parentElement;
    while (el) {
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (el.id === STYLE_ELEMENT_ID) return true;
      if (el.isContentEditable) return true;
      if (el.getAttribute("translate") === "no") return true;
      if (el.classList && el.classList.contains("notranslate")) return true;
      if (isElementHidden(el)) return true;
      el = el.parentElement;
    }
    return false;
  }

  function shouldTranslateText(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (trimmed.length < 2 && !/[\p{L}]/u.test(trimmed)) return false;
    if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
    if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/i.test(trimmed)) return false;
    if (!/[\p{L}]/u.test(trimmed)) return false;
    return true;
  }

  function collectVisibleTextNodes(rootNode = document.body, skipProcessed = false) {
    if (!rootNode) return [];

    // Direct Text node shortcut
    if (rootNode.nodeType === Node.TEXT_NODE) {
      if (skipProcessed && processedNodes.has(rootNode)) return [];
      if (!rootNode.nodeValue || !shouldTranslateText(rootNode.nodeValue)) return [];
      if (shouldSkipAncestor(rootNode)) return [];
      return [rootNode];
    }

    if (rootNode.nodeType !== Node.ELEMENT_NODE) return [];
    if (SKIP_TAGS.has(rootNode.tagName)) return [];

    const nodes = [];
    const walker = document.createTreeWalker(
      rootNode,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (skipProcessed && processedNodes.has(node)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (!node.nodeValue || !shouldTranslateText(node.nodeValue)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (shouldSkipAncestor(node)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let current;
    while ((current = walker.nextNode())) {
      nodes.push(current);
    }
    return nodes;
  }

  function createUniqueBatches(uniqueTexts, maxItems, maxChars) {
    const batches = [];
    let currentBatch = [];
    let currentChars = 0;

    for (const core of uniqueTexts) {
      const len = core.length;
      if (
        currentBatch.length > 0 &&
        (currentBatch.length >= maxItems || currentChars + len > maxChars)
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentChars = 0;
      }
      currentBatch.push(core);
      currentChars += len;
    }

    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }
    return batches;
  }

  function applyDirection(targetLang, autoRtl) {
    if (!originalDocState) {
      originalDocState = {
        htmlDir: document.documentElement.getAttribute("dir"),
        bodyDir: document.body ? document.body.getAttribute("dir") : null,
        htmlLang: document.documentElement.getAttribute("lang")
      };
    }

    const existingStyle = document.getElementById(STYLE_ELEMENT_ID);
    if (existingStyle) existingStyle.remove();

    const shouldBeRtl = autoRtl !== false && RTL_LANGS.has(targetLang);

    if (shouldBeRtl) {
      document.documentElement.setAttribute("dir", "rtl");
      if (document.body) {
        document.body.setAttribute("dir", "rtl");
      }
      const style = document.createElement("style");
      style.id = STYLE_ELEMENT_ID;
      style.textContent = `
        html[dir="rtl"] body {
          direction: rtl !important;
          text-align: right;
        }
        html[dir="rtl"] p,
        html[dir="rtl"] h1,
        html[dir="rtl"] h2,
        html[dir="rtl"] h3,
        html[dir="rtl"] h4,
        html[dir="rtl"] h5,
        html[dir="rtl"] h6,
        html[dir="rtl"] li,
        html[dir="rtl"] blockquote,
        html[dir="rtl"] dd,
        html[dir="rtl"] dt,
        html[dir="rtl"] figcaption,
        html[dir="rtl"] label {
          direction: rtl;
          unicode-bidi: plaintext;
        }
        html[dir="rtl"] pre,
        html[dir="rtl"] code,
        html[dir="rtl"] kbd,
        html[dir="rtl"] samp,
        html[dir="rtl"] input,
        html[dir="rtl"] textarea {
          direction: ltr;
          unicode-bidi: embed;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    } else if (originalDocState) {
      if (originalDocState.htmlDir === null) {
        document.documentElement.removeAttribute("dir");
      } else {
        document.documentElement.setAttribute("dir", originalDocState.htmlDir);
      }
      if (document.body) {
        if (originalDocState.bodyDir === null) {
          document.body.removeAttribute("dir");
        } else {
          document.body.setAttribute("dir", originalDocState.bodyDir);
        }
      }
    }

    document.documentElement.setAttribute("lang", targetLang);
  }

  function applyRtlToDynamicNodes(nodes, targetLang, autoRtl) {
    if (autoRtl === false || !RTL_LANGS.has(targetLang)) return;
    const touchedParents = new Set();
    for (const node of nodes) {
      const parent = node.parentElement;
      if (!parent || touchedParents.has(parent)) continue;
      touchedParents.add(parent);
      if (!SKIP_TAGS.has(parent.tagName) && !parent.getAttribute("dir")) {
        parent.setAttribute("dir", "rtl");
      }
    }
  }

  function splitWhitespace(str) {
    const leadingMatch = str.match(/^\s*/);
    const trailingMatch = str.match(/\s*$/);
    const leading = leadingMatch ? leadingMatch[0] : "";
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const core = str.slice(leading.length, str.length - trailing.length);
    return { leading, core, trailing };
  }

  // --- Realtime MutationObserver & Serial Queue ---
  function stopRealtimeObserver() {
    if (realtimeObserver) {
      realtimeObserver.disconnect();
      realtimeObserver = null;
    }
    if (realtimeDebounceTimer) {
      clearTimeout(realtimeDebounceTimer);
      realtimeDebounceTimer = null;
    }
    pendingNewNodes.clear();
    isProcessingQueue = false;
  }

  function startRealtimeObserver() {
    stopRealtimeObserver();
    if (!realtimeEnabled || !isTranslated || !activeTranslationConfig || !document.body) {
      return;
    }

    realtimeObserver = new MutationObserver((mutations) => {
      if (isApplyingTranslation || !realtimeEnabled || !isTranslated) return;

      let foundAny = false;
      for (const mutation of mutations) {
        if (mutation.type !== "childList" || !mutation.addedNodes.length) continue;
        for (const added of mutation.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE && added.id === STYLE_ELEMENT_ID) continue;
          const nodes = collectVisibleTextNodes(added, true);
          for (const tn of nodes) {
            processedNodes.add(tn);
            pendingNewNodes.add(tn);
            foundAny = true;
          }
        }
      }

      if (foundAny) {
        if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
        realtimeDebounceTimer = setTimeout(() => {
          flushRealtimeQueue();
        }, REALTIME_DEBOUNCE_MS);
      }
    });

    realtimeObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: false
    });
  }

  async function flushRealtimeQueue() {
    if (isProcessingQueue || isTranslating || !realtimeEnabled || !isTranslated || !activeTranslationConfig) {
      return;
    }
    if (pendingNewNodes.size === 0) return;

    const myGen = translationGen;
    const cfg = activeTranslationConfig;
    const nodeList = Array.from(pendingNewNodes).filter((n) => n.isConnected && n.nodeValue);
    pendingNewNodes.clear();

    if (!nodeList.length) return;

    isProcessingQueue = true;

    try {
      const textToItems = new Map();
      for (const node of nodeList) {
        const original = node.nodeValue;
        const { leading, core, trailing } = splitWhitespace(original);
        if (!core) continue;
        if (!textToItems.has(core)) textToItems.set(core, []);
        textToItems.get(core).push({ node, original, leading, trailing });
      }

      const uniqueTexts = Array.from(textToItems.keys());
      if (!uniqueTexts.length) return;

      const isChatGptWeb = cfg.engine === "chatgpt_web";
      const maxItems = isChatGptWeb
        ? Math.max(1, Math.min(40, Number(cfg.settings?.chatgptBatchItems) || 12))
        : 35;
      const maxChars = isChatGptWeb
        ? Math.max(300, Math.min(4000, Number(cfg.settings?.chatgptBatchChars) || 1400))
        : 1800;

      const batches = createUniqueBatches(uniqueTexts, maxItems, maxChars);

      for (let i = 0; i < batches.length; i++) {
        if (myGen !== translationGen || !realtimeEnabled || !isTranslated) return;

        const batchTexts = batches[i];
        const response = await chrome.runtime.sendMessage({
          type: "TRANSLATE_BATCH",
          texts: batchTexts,
          engine: cfg.engine,
          sourceLang: cfg.sourceLang,
          targetLang: cfg.targetLang,
          settings: cfg.settings
        });

        if (myGen !== translationGen || !realtimeEnabled || !isTranslated) return;
        if (!response || !response.ok) {
          // Silently skip transient aborted batches; log others
          if (!response?.aborted) {
            console.warn("[QPT Realtime]", response?.error || "Dynamic batch failed");
          }
          continue;
        }

        const updatedNodes = [];
        isApplyingTranslation = true;
        try {
          for (let j = 0; j < batchTexts.length; j++) {
            const core = batchTexts[j];
            const translatedText = response.translations[j];
            if (typeof translatedText === "string" && translatedText.length > 0) {
              const targets = textToItems.get(core) || [];
              for (const item of targets) {
                if (!item.node.isConnected) continue;
                if (!originalTextMap.has(item.node)) {
                  originalTextMap.set(item.node, item.original);
                }
                item.node.nodeValue = `${item.leading}${translatedText}${item.trailing}`;
                translatedNodes.add(item.node);
                processedNodes.add(item.node);
                updatedNodes.push(item.node);
              }
            }
          }
          applyRtlToDynamicNodes(updatedNodes, cfg.targetLang, cfg.settings?.autoRtl !== false);
        } finally {
          isApplyingTranslation = false;
        }

        if (!isChatGptWeb && i < batches.length - 1) {
          await sleep(380);
        }
      }
    } finally {
      isProcessingQueue = false;
      // If more nodes arrived while we were busy, schedule the next serial pass
      if (pendingNewNodes.size > 0 && realtimeEnabled && isTranslated && myGen === translationGen) {
        if (realtimeDebounceTimer) clearTimeout(realtimeDebounceTimer);
        realtimeDebounceTimer = setTimeout(() => flushRealtimeQueue(), REALTIME_DEBOUNCE_MS);
      }
    }
  }

  function restoreOriginalPage() {
    translationGen++;
    cancelRequested = true;
    isTranslating = false;
    stopRealtimeObserver();

    isApplyingTranslation = true;
    let restoredCount = 0;
    try {
      for (const node of translatedNodes) {
        if (originalTextMap.has(node)) {
          node.nodeValue = originalTextMap.get(node);
          restoredCount++;
        }
      }
      translatedNodes.clear();
    } finally {
      isApplyingTranslation = false;
    }

    const style = document.getElementById(STYLE_ELEMENT_ID);
    if (style) style.remove();

    if (originalDocState) {
      if (originalDocState.htmlDir === null) {
        document.documentElement.removeAttribute("dir");
      } else {
        document.documentElement.setAttribute("dir", originalDocState.htmlDir);
      }
      if (document.body) {
        if (originalDocState.bodyDir === null) {
          document.body.removeAttribute("dir");
        } else {
          document.body.setAttribute("dir", originalDocState.bodyDir);
        }
      }
      if (originalDocState.htmlLang === null) {
        document.documentElement.removeAttribute("lang");
      } else {
        document.documentElement.setAttribute("lang", originalDocState.htmlLang);
      }
      originalDocState = null;
    }

    isTranslated = false;
    activeTranslationConfig = null;

    emitProgress({
      status: "restored",
      message: "متن اصلی صفحه بازگردانی شد.",
      current: 0,
      total: 0,
      isTranslated: false
    });

    return { ok: true, restoredCount };
  }

  async function translatePage(options) {
    if (isTranslating) {
      return { ok: false, error: "ترجمه در حال انجام است. لطفاً صبر کنید." };
    }

    const { engine, sourceLang, targetLang, settings, realtimeMode } = options;

    if (isTranslated) {
      restoreOriginalPage();
    }

    const myGen = ++translationGen;
    realtimeEnabled = realtimeMode !== false;
    activeTranslationConfig = { engine, sourceLang, targetLang, settings };

    const textNodes = collectVisibleTextNodes(document.body, false);
    if (!textNodes.length) {
      emitProgress({
        status: "done",
        message: "متن قابل ترجمه‌ای در این صفحه پیدا نشد.",
        current: 0,
        total: 0,
        isTranslated: false
      });
      return { ok: true, count: 0, message: "متن قابل ترجمه‌ای در این صفحه پیدا نشد." };
    }

    const textToItems = new Map();
    for (const node of textNodes) {
      const original = node.nodeValue;
      const { leading, core, trailing } = splitWhitespace(original);
      if (!core) continue;
      if (!textToItems.has(core)) {
        textToItems.set(core, []);
      }
      textToItems.get(core).push({ node, original, leading, trailing });
    }

    const uniqueTexts = Array.from(textToItems.keys());
    const isChatGptWeb = engine === "chatgpt_web";

    const maxItems = isChatGptWeb
      ? Math.max(1, Math.min(40, Number(settings?.chatgptBatchItems) || 12))
      : 35;
    const maxChars = isChatGptWeb
      ? Math.max(300, Math.min(4000, Number(settings?.chatgptBatchChars) || 1400))
      : 1800;

    const batches = createUniqueBatches(uniqueTexts, maxItems, maxChars);

    isTranslating = true;
    cancelRequested = false;

    emitProgress({
      status: "translating",
      message: isChatGptWeb
        ? `در حال اتصال به تب ChatGPT Translate (${uniqueTexts.length} متن یکتا در ${batches.length} دسته)...`
        : `در حال آماده‌سازی ${uniqueTexts.length} متن یکتا در ${batches.length} دسته...`,
      current: 0,
      total: batches.length,
      isTranslated: false
    });

    let completedBatches = 0;

    try {
      for (let i = 0; i < batches.length; i++) {
        if (cancelRequested || myGen !== translationGen) {
          return { ok: false, error: "ترجمه توسط کاربر لغو شد." };
        }

        const batchTexts = batches[i];

        emitProgress({
          status: "translating",
          message: `در حال ترجمه دسته ${i + 1} از ${batches.length}...`,
          current: i,
          total: batches.length,
          isTranslated: translatedNodes.size > 0
        });

        const response = await chrome.runtime.sendMessage({
          type: "TRANSLATE_BATCH",
          texts: batchTexts,
          engine,
          sourceLang,
          targetLang,
          settings
        });

        if (cancelRequested || myGen !== translationGen) {
          return { ok: false, error: "ترجمه توسط کاربر لغو شد." };
        }

        if (!response || !response.ok) {
          throw new Error(response?.error || "خطا در ترجمه دسته متنی.");
        }

        isApplyingTranslation = true;
        try {
          const translations = response.translations;
          for (let j = 0; j < batchTexts.length; j++) {
            const core = batchTexts[j];
            const translatedText = translations[j];
            if (typeof translatedText === "string" && translatedText.length > 0) {
              const targets = textToItems.get(core) || [];
              for (const item of targets) {
                if (!originalTextMap.has(item.node)) {
                  originalTextMap.set(item.node, item.original);
                }
                item.node.nodeValue = `${item.leading}${translatedText}${item.trailing}`;
                translatedNodes.add(item.node);
                processedNodes.add(item.node);
              }
            }
          }

          if (i === 0 && translatedNodes.size > 0) {
            applyDirection(targetLang, settings?.autoRtl !== false);
          }
        } finally {
          isApplyingTranslation = false;
        }

        completedBatches++;
        emitProgress({
          status: "translating",
          message: `دسته ${completedBatches} از ${batches.length} ترجمه و روی صفحه جایگزین شد...`,
          current: completedBatches,
          total: batches.length,
          isTranslated: true
        });

        if (!isChatGptWeb && i < batches.length - 1) {
          await sleep(380);
        }
      }

      isTranslated = true;
      if (realtimeEnabled) {
        startRealtimeObserver();
      }

      const rtSuffix = realtimeEnabled ? " — حالت لحظه‌ای فعال است." : "";
      const doneMsg = `ترجمه انجام شد (${textNodes.length} بخش متنی)${rtSuffix}`;
      emitProgress({
        status: "done",
        message: doneMsg,
        current: batches.length,
        total: batches.length,
        isTranslated: true
      });

      return { ok: true, count: textNodes.length, message: doneMsg, realtimeActive: realtimeEnabled };
    } catch (error) {
      const errMsg = error?.message || "خطای غیرمنتظره در حین ترجمه.";
      isTranslated = translatedNodes.size > 0;
      if (isTranslated) {
        applyDirection(targetLang, settings?.autoRtl !== false);
      }
      emitProgress({
        status: "error",
        message: errMsg,
        current: completedBatches,
        total: batches.length,
        isTranslated
      });
      return { ok: false, error: errMsg };
    } finally {
      isTranslating = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === "START_TRANSLATION") {
      translatePage(message.payload)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || "خطا در اجرای ترجمه." }));
      return true;
    }

    if (message.type === "RESTORE_ORIGINAL") {
      sendResponse(restoreOriginalPage());
      return false;
    }

    if (message.type === "SET_REALTIME_MODE") {
      realtimeEnabled = Boolean(message.enabled);
      if (realtimeEnabled && isTranslated) {
        startRealtimeObserver();
      } else {
        translationGen++; // Ignore any in-flight dynamic batch response
        stopRealtimeObserver();
      }
      sendResponse({
        ok: true,
        realtimeActive: Boolean(realtimeEnabled && realtimeObserver && isTranslated)
      });
      return false;
    }

    if (message.type === "GET_PAGE_STATUS") {
      sendResponse({
        ok: true,
        isTranslated,
        isTranslating,
        translatedCount: translatedNodes.size,
        realtimeEnabled,
        realtimeActive: Boolean(realtimeEnabled && realtimeObserver && isTranslated)
      });
      return false;
    }
  });
})();
