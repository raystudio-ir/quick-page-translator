// Content script injected on https://chatgpt.com/translate*
// v2.2.0: Fixed Radix/React toggle-close race (plain .click() first, pointer fallback),
// broader popover/portal/cmdk detection, deepest-match option click, normalized text
// comparison (strips ZWJ/ZWNJ/diacritics/chevrons), and detailed diagnostic errors.

(() => {
  if (window.__QPT_CHATGPT_BRIDGE_VERSION__ === "2.4.0") {
    return;
  }
  window.__QPT_CHATGPT_BRIDGE_VERSION__ = "2.4.0";

  const LOG_PREFIX = "[QPT Bridge v2.4]";
  const log = (...args) => console.log(LOG_PREFIX, ...args);
  const warn = (...args) => console.warn(LOG_PREFIX, ...args);

  const LANG_ALIASES = {
    auto: ["detect language", "auto-detect", "auto detect", "detect", "auto", "تشخیص خودکار"],
    fa: ["persian", "farsi", "فارسی", "iran", "fa-ir", "fa"],
    en: ["english", "انگلیسی", "en-us", "en-gb", "en"],
    es: ["spanish", "español", "espanol", "اسپانیایی", "es"],
    fr: ["french", "français", "francais", "فرانسوی", "fr"],
    de: ["german", "deutsch", "آلمانی", "de"],
    ar: ["arabic", "العربية", "عربی", "ar"],
    "zh-CN": ["chinese (simplified)", "simplified chinese", "chinese", "中文", "简体中文", "چینی ساده", "چینی", "zh-cn", "zh"],
    zh: ["chinese", "中文", "چینی", "zh"],
    ja: ["japanese", "日本語", "ژاپنی", "ja"],
    ko: ["korean", "한국어", "کره‌ای", "کره ای", "ko"],
    ru: ["russian", "русский", "روسی", "ru"],
    tr: ["turkish", "türkçe", "turkce", "ترکی استانبولی", "ترکی", "tr"],
    it: ["italian", "italiano", "ایتالیایی", "it"],
    pt: ["portuguese", "português", "portugues", "پرتغالی", "pt"],
    nl: ["dutch", "nederlands", "هلندی", "nl"],
    hi: ["hindi", "हिन्दी", "هندی", "hi"],
    ur: ["urdu", "اردو", "ur"],
    sv: ["swedish", "svenska", "سوئدی", "sv"],
    pl: ["polish", "polski", "لهستانی", "pl"],
    uk: ["ukrainian", "українська", "اوکراینی", "uk"]
  };

  const ALL_KNOWN_LANG_TOKENS = Array.from(
    new Set(
      Object.values(LANG_ALIASES)
        .flat()
        .filter((a) => a.length >= 3)
        .map((a) => normalizeText(a))
    )
  );

  const LANG_DISPLAY_FA = {
    auto: "تشخیص خودکار",
    fa: "فارسی (Persian)",
    en: "انگلیسی (English)",
    es: "اسپانیایی (Spanish)",
    fr: "فرانسوی (French)",
    de: "آلمانی (German)",
    ar: "عربی (Arabic)",
    "zh-CN": "چینی ساده (Chinese)",
    ja: "ژاپنی (Japanese)",
    ko: "کره‌ای (Korean)",
    ru: "روسی (Russian)",
    tr: "ترکی استانبولی (Turkish)",
    it: "ایتالیایی (Italian)",
    pt: "پرتغالی (Portuguese)",
    nl: "هلندی (Dutch)",
    hi: "هندی (Hindi)",
    ur: "اردو (Urdu)",
    sv: "سوئدی (Swedish)",
    pl: "لهستانی (Polish)",
    uk: "اوکراینی (Ukrainian)"
  };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function normalizeText(str) {
    if (!str) return "";
    return String(str)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "") // combining diacritics
      .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "") // zero-width / bidi chars
      .replace(/[▾▼▸►‹›«»⌄⌃↓↑→←↔⇄]/g, " ") // chevron / arrow glyphs
      .replace(/[^\p{L}\p{N}\s\-()]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function getVisibleButtonText(el) {
    if (!el) return "";
    if (el.tagName === "SELECT") {
      return (el.options[el.selectedIndex]?.textContent || el.value || "").replace(/\s+/g, " ").trim();
    }
    // Clone or walk text nodes ignoring <svg> and hidden descendants
    let out = "";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest("svg, [aria-hidden='true']")) return NodeFilter.FILTER_REJECT;
        const st = window.getComputedStyle(parent);
        if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      out += " " + (n.nodeValue || "");
    }
    return out
      .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF]/g, "")
      .replace(/[▾▼▸►‹›«»⌄⌃↓↑→←↔⇄]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function hasValidTriggerText(el) {
    const visible = getVisibleButtonText(el);
    const norm = normalizeText(visible);
    if (norm.length < 2) return false;
    if (!/[\p{L}]/u.test(norm)) return false;
    return true;
  }

  function hasValidTriggerSize(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width >= 30 && r.height >= 20;
  }

  function getTriggerLabel(el) {
    if (!el) return "";
    return getVisibleButtonText(el);
  }

  function isVisible(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 6 && rect.height > 6;
  }

  function queryFirstVisible(selectors, requireText = false) {
    for (const sel of selectors) {
      if (!sel || !sel.trim()) continue;
      try {
        const list = document.querySelectorAll(sel.trim());
        for (const el of list) {
          if (!isVisible(el)) continue;
          if (requireText && (!hasValidTriggerText(el) || !hasValidTriggerSize(el))) continue;
          return el;
        }
      } catch {
        // Ignore invalid CSS selector
      }
    }
    return null;
  }

  function dispatchPointerSequence(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const opts = { bubbles: true, cancelable: true, view: window, clientX, clientY, button: 0 };

    if (typeof PointerEvent !== "undefined") {
      el.dispatchEvent(new PointerEvent("pointerdown", { ...opts, pointerType: "mouse" }));
    }
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    if (typeof PointerEvent !== "undefined") {
      el.dispatchEvent(new PointerEvent("pointerup", { ...opts, pointerType: "mouse" }));
    }
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
  }

  function setNativeInputValue(inputEl, text) {
    inputEl.focus();
    const proto = inputEl.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (nativeSetter) {
      nativeSetter.call(inputEl, text);
    } else {
      inputEl.value = text;
    }
    inputEl.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    inputEl.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function textMatchesLanguage(rawText, langCode) {
    const clean = normalizeText(rawText);
    if (!clean) return false;
    const aliases = LANG_ALIASES[langCode] || [langCode];
    return aliases.some((alias) => {
      const a = normalizeText(alias);
      if (!a) return false;
      if (clean === a) return true;
      if (a.length <= 2) {
        return new RegExp(`(^|\\s|\\(|\\)|-)${a}($|\\s|\\(|\\)|-)`, "i").test(clean);
      }
      return clean.includes(a);
    });
  }

  function scoreOptionMatch(rawText, langCode) {
    const clean = normalizeText(rawText);
    if (!clean) return 0;
    const aliases = (LANG_ALIASES[langCode] || [langCode]).map(normalizeText).filter(Boolean);
    let best = 0;
    for (const a of aliases) {
      if (clean === a) return 100;
      if (a.length >= 3 && clean.startsWith(a)) best = Math.max(best, 88);
      else if (a.length >= 3 && clean.includes(a)) best = Math.max(best, 70);
    }
    return best;
  }

  const EXCLUDED_ARIA_RE = /\b(swap|switch|reverse|exchange|copy|clear|listen|speak|mic|microphone|voice|audio|paste|share|menu|settings|close|model|profile|account|sidebar|toggle|collapse|expand)\b/i;

  function looksLikeExcludedButton(el, text) {
    const clean = normalizeText(text);
    const aria = normalizeText(el.getAttribute("aria-label") || "");
    const title = normalizeText(el.getAttribute("title") || "");
    const combined = `${clean} ${aria} ${title}`;

    if (el.closest("nav, aside, [data-testid*='sidebar'], [data-testid*='profile']")) {
      if (!/source|target|language|زبان/.test(aria)) return true;
    }

    if (EXCLUDED_ARIA_RE.test(aria) || EXCLUDED_ARIA_RE.test(title)) {
      return true;
    }

    if (
      /^(translate|copy|clear|share|listen|speak|swap|switch|paste|close|log in|sign up|sign in|retry|stop|submit|plus|pro|chatgpt|gpt|ترجمه|کپی|پاک کردن|جابه‌جایی)$/.test(clean)
    ) {
      return true;
    }

    if (/chatgpt|gpt-4|gpt-5|\bo1\b|\bo3\b|\bo4\b/.test(combined)) {
      return true;
    }

    return false;
  }

  function looksLikeLanguageButton(el) {
    if (!hasValidTriggerSize(el)) return false;
    if (!hasValidTriggerText(el)) return false;

    const text = getVisibleButtonText(el);
    const clean = normalizeText(text);

    if (looksLikeExcludedButton(el, text)) return false;
    if (!clean || clean.length > 48) return false;
    return ALL_KNOWN_LANG_TOKENS.some((tok) => clean === tok || clean.includes(tok));
  }

  function detectBlockingState() {
    const url = (window.location.href || "").toLowerCase();
    const title = (document.title || "").toLowerCase();
    const bodyText = (document.body?.innerText || "").slice(0, 2500).toLowerCase();

    if (
      title.includes("just a moment") ||
      title.includes("attention required") ||
      document.querySelector("#challenge-form, #cf-challenge-running, iframe[src*='challenges.cloudflare.com'], .cf-turnstile") ||
      bodyText.includes("verify you are human") ||
      bodyText.includes("checking your browser")
    ) {
      return {
        blocked: true,
        code: "CLOUDFLARE",
        message: "تب ChatGPT Translate نیاز به تأیید امنیتی (Cloudflare/CAPTCHA) دارد. روی «باز کردن ChatGPT Translate» کلیک کنید، تأیید را انجام دهید و دوباره امتحان کنید."
      };
    }

    const hasInput = Boolean(findSourceInput(""));
    if (
      url.includes("/auth/") ||
      url.includes("/login") ||
      (!hasInput && (bodyText.includes("log in") || bodyText.includes("sign in") || bodyText.includes("sign up")))
    ) {
      return {
        blocked: true,
        code: "LOGIN_REQUIRED",
        message: "ابتدا باید در تب ChatGPT وارد حساب کاربری خود شوید. روی «باز کردن ChatGPT Translate» بزنید، ورود کنید و سپس دوباره ترجمه را بزنید."
      };
    }

    if (
      bodyText.includes("too many requests") ||
      bodyText.includes("rate limit") ||
      bodyText.includes("you've reached your limit") ||
      bodyText.includes("try again later")
    ) {
      return {
        blocked: true,
        code: "RATE_LIMIT",
        message: "محدودیت نرخ درخواست در ChatGPT فعال شده است. کمی صبر کنید یا تب ChatGPT Translate را بررسی نمایید."
      };
    }

    return { blocked: false };
  }

  function findSourceInput(customSelector) {
    if (customSelector && customSelector.trim()) {
      const custom = queryFirstVisible([customSelector]);
      if (custom) return custom;
    }

    const candidates = [
      'textarea[data-testid*="source"]',
      'textarea[data-testid*="input"]',
      'textarea[aria-label*="source" i]',
      'textarea[aria-label*="translate" i]',
      'textarea[placeholder*="enter" i]',
      'textarea[placeholder*="text" i]',
      'textarea[placeholder*="type" i]',
      'textarea[placeholder*="وارد" i]',
      'textarea:not([readonly]):not([disabled])',
      '[contenteditable="true"][data-testid*="source"]',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]'
    ];

    return queryFirstVisible(candidates);
  }

  function findOutputContainer(sourceEl, customSelector) {
    if (customSelector && customSelector.trim()) {
      const custom = queryFirstVisible([customSelector]);
      if (custom && custom !== sourceEl) return custom;
    }

    const directCandidates = [
      '[data-testid*="translation-output"]',
      '[data-testid*="target-text"]',
      '[data-testid*="output"]',
      'textarea[readonly]',
      'textarea[data-testid*="target"]',
      '[aria-label*="translation" i]',
      '[aria-label*="translated" i]',
      '[aria-label*="target" i]',
      '[role="region"][aria-live]',
      '[aria-live="polite"]',
      '[aria-live="assertive"]',
      '.markdown',
      'article',
      'pre'
    ];

    for (const sel of directCandidates) {
      try {
        const list = document.querySelectorAll(sel);
        for (const el of list) {
          if (el === sourceEl) continue;
          if (sourceEl && (el.contains(sourceEl) || sourceEl.contains(el))) continue;
          if (isVisible(el)) return el;
        }
      } catch {
        // Ignore invalid selector
      }
    }

    const textareas = Array.from(document.querySelectorAll('textarea, [role="textbox"]'))
      .filter((el) => el !== sourceEl && isVisible(el));
    if (textareas.length > 0) {
      return textareas[0];
    }

    if (sourceEl) {
      let cur = sourceEl.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== document.body; depth++) {
        const next = cur.nextElementSibling;
        if (next && isVisible(next) && !next.contains(sourceEl)) {
          return next;
        }
        cur = cur.parentElement;
      }
    }

    return null;
  }

  function findLanguageTriggers(sourceEl, customSourceSel, customTargetSel) {
    let sourceTrigger = customSourceSel ? queryFirstVisible([customSourceSel], true) : null;
    let targetTrigger = customTargetSel ? queryFirstVisible([customTargetSel], true) : null;

    if (!sourceTrigger) {
      sourceTrigger = queryFirstVisible([
        '[data-testid*="source-lang"]',
        '[data-testid*="from-lang"]',
        '[aria-label*="source language" i]',
        '[aria-label*="from language" i]',
        '[aria-label*="select source" i]',
        '[aria-label*="زبان مبدأ" i]'
      ], true);
    }

    if (!targetTrigger) {
      targetTrigger = queryFirstVisible([
        '[data-testid*="target-lang"]',
        '[data-testid*="to-lang"]',
        '[aria-label*="target language" i]',
        '[aria-label*="to language" i]',
        '[aria-label*="select target" i]',
        '[aria-label*="زبان مقصد" i]'
      ], true);
    }

    // Native <select> elements
    if (!sourceTrigger || !targetTrigger) {
      const selects = Array.from(document.querySelectorAll("select")).filter(
        (el) => isVisible(el) && hasValidTriggerSize(el)
      );
      if (selects.length >= 2) {
        if (!sourceTrigger) sourceTrigger = selects[0];
        if (!targetTrigger) targetTrigger = selects[1];
      }
    }

    const isPageRtl =
      document.documentElement.getAttribute("dir") === "rtl" ||
      window.getComputedStyle(document.body || document.documentElement).direction === "rtl";

    // Helper: list all non-empty visible clickable elements on the same row as an anchor element
    function getRowButtons(anchorEl) {
      const ar = anchorEl.getBoundingClientRect();
      const anchorCenterY = ar.top + ar.height / 2;
      const all = Array.from(
        document.querySelectorAll(
          'button, [role="combobox"], [aria-haspopup], select, [role="button"]'
        )
      ).filter((el) => {
        if (el === anchorEl || anchorEl.contains(el) || el.contains(anchorEl)) return false;
        if (!isVisible(el) || !hasValidTriggerSize(el)) return false;
        if (!hasValidTriggerText(el)) return false;
        const txt = getVisibleButtonText(el);
        if (looksLikeExcludedButton(el, txt)) return false;
        const r = el.getBoundingClientRect();
        const cy = r.top + r.height / 2;
        return Math.abs(cy - anchorCenterY) <= 60;
      });
      // Keep innermost non-nested elements
      return all.filter((el) => !all.some((other) => other !== el && el.contains(other)));
    }

    // If we found sourceTrigger (e.g. "Detect language") but targetTrigger is missing,
    // anchor DIRECTLY on the sourceTrigger's horizontal row!
    let nearbyRowLabels = [];
    if (sourceTrigger && !targetTrigger) {
      const sr = sourceTrigger.getBoundingClientRect();
      const rowButtons = getRowButtons(sourceTrigger);
      nearbyRowLabels = rowButtons.slice(0, 8).map((b) => getVisibleButtonText(b));

      // Prefer buttons strictly to the right (or left in RTL)
      const downstream = rowButtons.filter((el) => {
        const r = el.getBoundingClientRect();
        return isPageRtl ? r.right <= sr.left + 12 : r.left >= sr.right - 12;
      });

      const langMatches = (downstream.length ? downstream : rowButtons).filter((el) =>
        looksLikeLanguageButton(el)
      );

      if (langMatches.length > 0) {
        // Pick the closest matching language button to the source trigger
        langMatches.sort((a, b) => {
          const da = Math.abs(a.getBoundingClientRect().left - sr.right);
          const db = Math.abs(b.getBoundingClientRect().left - sr.right);
          return da - db;
        });
        targetTrigger = langMatches[0];
        log("Anchored targetTrigger from source row:", getVisibleButtonText(targetTrigger));
      } else if (downstream.length === 1) {
        targetTrigger = downstream[0];
      }
    }

    // If neither (or only target) found yet, scan all non-empty language-matching buttons
    if (!sourceTrigger || !targetTrigger) {
      const rawCandidates = Array.from(
        document.querySelectorAll('button, [role="combobox"], [aria-haspopup], select, [role="button"]')
      ).filter((el) => isVisible(el) && looksLikeLanguageButton(el));

      let candidates = rawCandidates.filter(
        (el) => !rawCandidates.some((other) => other !== el && el.contains(other))
      );

      if (sourceEl && candidates.length > 2) {
        const inputRect = sourceEl.getBoundingClientRect();
        const above = candidates.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom <= inputRect.bottom + 40 && r.top >= Math.max(0, inputRect.top - 300);
        });
        if (above.length >= 2) {
          candidates = above;
        }
      }

      candidates.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        if (Math.abs(ra.top - rb.top) > 60) return ra.top - rb.top;
        return isPageRtl ? rb.left - ra.left : ra.left - rb.left;
      });

      let bestPair = null;
      for (let i = 0; i < candidates.length - 1; i++) {
        const ra = candidates[i].getBoundingClientRect();
        const rb = candidates[i + 1].getBoundingClientRect();
        const cyA = ra.top + ra.height / 2;
        const cyB = rb.top + rb.height / 2;
        if (Math.abs(cyA - cyB) <= 60) {
          bestPair = [candidates[i], candidates[i + 1]];
          break;
        }
      }

      if (nearbyRowLabels.length === 0) {
        nearbyRowLabels = candidates.slice(0, 8).map((c) => getVisibleButtonText(c));
      }

      log(
        "Non-empty language trigger candidates:",
        candidates.map((c) => ({
          tag: c.tagName,
          text: getVisibleButtonText(c),
          aria: c.getAttribute("aria-label")
        }))
      );

      if (bestPair) {
        if (!sourceTrigger) sourceTrigger = bestPair[0];
        if (!targetTrigger) targetTrigger = bestPair[1];
      } else if (candidates.length >= 2) {
        if (!sourceTrigger) sourceTrigger = candidates[0];
        if (!targetTrigger) targetTrigger = candidates[1];
      }
    }

    // Never allow sourceTrigger and targetTrigger to be the same element
    if (sourceTrigger && targetTrigger && sourceTrigger === targetTrigger) {
      targetTrigger = null;
    }

    return { sourceTrigger, targetTrigger, nearbyRowLabels };
  }

  function snapshotOpenPopovers() {
    return new Set(
      Array.from(
        document.querySelectorAll(
          '[role="listbox"], [role="menu"], [role="dialog"], [data-radix-popper-content-wrapper], [data-state="open"], [cmdk-list], [aria-modal="true"]'
        )
      ).filter(isVisible)
    );
  }

  function findFloatingLanguageContainer(excludeEl) {
    const all = Array.from(document.querySelectorAll("div, ul, section"));
    let best = null;
    let bestScore = 0;

    for (const el of all) {
      if (el === excludeEl || el === document.body || el === document.documentElement) continue;
      if (!isVisible(el)) continue;
      const style = window.getComputedStyle(el);
      if (style.position !== "fixed" && style.position !== "absolute") continue;

      const text = (el.innerText || "").slice(0, 3000).toLowerCase();
      if (!text || text.length < 25) continue;

      // Count how many distinct known language names appear inside this floating container
      let hits = 0;
      for (const lang of ["english", "spanish", "french", "german", "arabic", "persian", "japanese", "korean", "russian", "italian", "portuguese", "chinese"]) {
        if (text.includes(lang)) hits++;
      }

      if (hits >= 4) {
        const area = el.getBoundingClientRect().width * el.getBoundingClientRect().height;
        const score = hits * 10000 - Math.min(area, 500000) / 100;
        if (score > bestScore) {
          bestScore = score;
          best = el;
        }
      }
    }
    return best;
  }

  function findOpenPopover(previousSet, excludeEl) {
    const selectors = [
      '[data-radix-popper-content-wrapper]',
      '[role="listbox"]',
      '[cmdk-list]',
      '[role="menu"]',
      '[role="dialog"]',
      '[aria-modal="true"]',
      '[data-state="open"]'
    ];

    const newlyOpened = [];
    const alreadyOpen = [];

    for (const sel of selectors) {
      const nodes = Array.from(document.querySelectorAll(sel)).filter((el) => {
        if (el === excludeEl || !isVisible(el)) return false;
        // Skip tiny tooltip/chevron elements that also have data-state="open"
        if (sel === '[data-state="open"]' && el.getBoundingClientRect().height < 60) return false;
        return true;
      });
      for (const n of nodes) {
        if (previousSet && !previousSet.has(n)) newlyOpened.push(n);
        else alreadyOpen.push(n);
      }
    }

    if (newlyOpened.length > 0) return newlyOpened[newlyOpened.length - 1];
    if (alreadyOpen.length > 0) {
      const match = alreadyOpen.find((el) => {
        const txt = (el.innerText || "").toLowerCase();
        return txt.includes("spanish") || txt.includes("persian") || txt.includes("french") || txt.includes("english");
      });
      if (match) return match;
    }

    return findFloatingLanguageContainer(excludeEl);
  }

  async function openTriggerAndWaitPopover(trigger, previousSet, timeoutMs = 2000) {
    // Strategy 1: Plain .click() FIRST (prevents Radix/React double-toggle open-then-close bugs!)
    try {
      trigger.focus?.();
      trigger.click();
    } catch {
      // Fall through to pointer sequence
    }

    let start = Date.now();
    while (Date.now() - start < 350) {
      const pop = findOpenPopover(previousSet, trigger);
      if (pop) return { popover: pop, strategy: "plain_click" };
      await sleep(70);
    }

    // Strategy 2: Full pointer + mouse event sequence fallback
    log("Plain click did not open popover; trying pointer sequence fallback");
    dispatchPointerSequence(trigger);

    start = Date.now();
    while (Date.now() - start < Math.max(400, timeoutMs - 350)) {
      const pop = findOpenPopover(previousSet, trigger);
      if (pop) return { popover: pop, strategy: "pointer_sequence" };
      await sleep(80);
    }

    return { popover: null, strategy: "failed" };
  }

  function findBestOptionElement(searchRoot, langCode, trigger) {
    const selectors = '[role="option"], [role="menuitem"], [role="menuitemradio"], [cmdk-item], button, li, div[tabindex], label, span';
    const all = Array.from(searchRoot.querySelectorAll(selectors)).filter((el) => {
      if (el === trigger || !isVisible(el)) return false;
      const txt = (el.innerText || el.textContent || "").trim();
      if (!txt || txt.length > 64) return false;
      return true;
    });

    let bestEl = null;
    let bestRank = -1;
    let totalOptions = 0;

    for (const cand of all) {
      const role = cand.getAttribute("role");
      if (role === "option" || role === "menuitem" || role === "menuitemradio" || cand.hasAttribute("cmdk-item")) {
        totalOptions++;
      }

      const txt = (cand.innerText || cand.textContent || "").trim();
      const score = scoreOptionMatch(txt, langCode);
      if (score === 0) continue;

      // Prefer clickable role items & smaller/deeper elements over huge wrapper divs
      const isSemantic =
        role === "option" ||
        role === "menuitem" ||
        role === "menuitemradio" ||
        cand.hasAttribute("cmdk-item") ||
        cand.tagName === "BUTTON" ||
        cand.tagName === "LI";
      const depthBonus = Math.min(30, cand.querySelectorAll("*").length === 0 ? 30 : Math.max(0, 20 - cand.querySelectorAll("*").length * 3));
      const rank = score * 10 + (isSemantic ? 50 : 0) + depthBonus;

      if (rank > bestRank) {
        bestRank = rank;
        bestEl = cand;
      }
    }

    if (bestEl) {
      // Promote plain span/label inside a clickable option/button/li
      const clickableParent = bestEl.closest('[role="option"], [role="menuitem"], [role="menuitemradio"], [cmdk-item], button, li');
      if (clickableParent && clickableParent !== trigger && searchRoot.contains(clickableParent)) {
        bestEl = clickableParent;
      }
    }

    return { element: bestEl, candidateCount: totalOptions || all.length };
  }

  async function selectLanguageOnTrigger(trigger, langCode, roleLabel, isRequired, otherLabel, nearbyLabels = []) {
    const displayFa = LANG_DISPLAY_FA[langCode] || langCode;

    if (!trigger) {
      warn(`No trigger found for ${roleLabel} language (${langCode})`);
      return {
        ok: !isRequired,
        detectedText: "",
        error: `دکمه انتخاب زبان ${roleLabel} در صفحه ChatGPT Translate پیدا نشد (زبان مقابل: «${otherLabel || "نامشخص"}»، دکمه‌های این ردیف: ${nearbyLabels.length ? nearbyLabels.join(" | ") : "یافت نشد"}).`
      };
    }

    const beforeText = getTriggerLabel(trigger);
    log(`${roleLabel} trigger current label:`, beforeText, "-> requested:", langCode);

    // If user already chose this language manually, skip opening the dropdown completely!
    if (textMatchesLanguage(beforeText, langCode)) {
      log(`${roleLabel} already matches ${langCode}; skipping dropdown.`);
      return { ok: true, detectedText: beforeText, alreadySelected: true };
    }

    // Native <select>
    if (trigger.tagName === "SELECT") {
      let bestOpt = null;
      let bestScore = 0;
      for (const opt of Array.from(trigger.options)) {
        const s = Math.max(scoreOptionMatch(opt.value, langCode), scoreOptionMatch(opt.textContent, langCode));
        if (s > bestScore) {
          bestScore = s;
          bestOpt = opt;
        }
      }
      if (bestOpt) {
        trigger.value = bestOpt.value;
        trigger.dispatchEvent(new Event("input", { bubbles: true }));
        trigger.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(250);
        return { ok: true, detectedText: getTriggerLabel(trigger) };
      }
      return {
        ok: !isRequired,
        detectedText: beforeText,
        error: `گزینه ${displayFa} در منوی ${roleLabel} پیدا نشد (مقدار فعلی: «${beforeText}»).`
      };
    }

    // Modern React / Radix / Headless UI / custom dropdown
    const prevPopovers = snapshotOpenPopovers();
    const { popover, strategy } = await openTriggerAndWaitPopover(trigger, prevPopovers, 2000);
    const searchRoot = popover || document;

    log(`${roleLabel} popover opened:`, Boolean(popover), "via:", strategy);

    if (!popover) {
      return {
        ok: !isRequired,
        detectedText: beforeText,
        error: `منوی انتخاب زبان ${roleLabel} باز نشد (برچسب فعلی: «${beforeText}»، برچسب مقابل: «${otherLabel || "نامشخص"}»، وضعیت پاپ‌اور: باز نشد، دکمه‌های این ردیف: ${nearbyLabels.length ? nearbyLabels.join(" | ") : "نامشخص"}). لطفاً زبان مقصد را دستی روی ${displayFa} بگذارید و دوباره تلاش کنید.`
      };
    }

    // Check for search input inside popover or newly focused element
    let searchInput = popover.querySelector(
      'input[type="text"], input[type="search"], input:not([type]), [role="searchbox"]'
    );
    if (!searchInput && document.activeElement?.tagName === "INPUT" && isVisible(document.activeElement)) {
      searchInput = document.activeElement;
    }

    const filterTerm = (LANG_ALIASES[langCode] && LANG_ALIASES[langCode][0]) || langCode;
    if (searchInput && isVisible(searchInput)) {
      log("Filtering popover with search input:", filterTerm);
      setNativeInputValue(searchInput, filterTerm);
      await sleep(320);
    }

    let { element: optionEl, candidateCount } = findBestOptionElement(searchRoot, langCode, trigger);

    // Retry with Persian native name if filtering with English returned no match
    if (!optionEl && searchInput && isVisible(searchInput) && langCode === "fa") {
      setNativeInputValue(searchInput, "فارسی");
      await sleep(320);
      ({ element: optionEl, candidateCount } = findBestOptionElement(searchRoot, langCode, trigger));
    }

    if (!optionEl) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return {
        ok: !isRequired,
        detectedText: beforeText,
        error: `گزینه ${displayFa} در منوی زبان پیدا نشد (برچسب فعلی: «${beforeText}»، پاپ‌اور: باز شد، تعداد گزینه‌های بررسی‌شده: ${candidateCount}). لطفاً در تب ChatGPT Translate زبان را دستی روی ${displayFa} بگذارید و دوباره ترجمه را بزنید.`
      };
    }

    log(`Clicking option for ${langCode}:`, (optionEl.innerText || "").trim(), `(candidates: ${candidateCount})`);
    try {
      optionEl.scrollIntoView({ block: "center", inline: "nearest" });
    } catch {}
    await sleep(60);

    // Click option with plain .click() first
    try {
      optionEl.click();
    } catch {
      dispatchPointerSequence(optionEl);
    }

    // Verify trigger label updates (poll up to 2s)
    let afterText = beforeText;
    let retriedPointer = false;
    const verifyStart = Date.now();
    while (Date.now() - verifyStart < 2000) {
      await sleep(100);
      afterText = getTriggerLabel(trigger);
      if (textMatchesLanguage(afterText, langCode)) {
        log(`${roleLabel} successfully switched to:`, afterText);
        if (findOpenPopover(prevPopovers, trigger)) {
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        }
        await sleep(250);
        return { ok: true, detectedText: afterText };
      }
      // If after 700ms popover is still open and button didn't change, retry option click with pointer sequence
      if (!retriedPointer && Date.now() - verifyStart > 700 && findOpenPopover(prevPopovers, trigger)) {
        retriedPointer = true;
        log("Option did not react to plain click; retrying with pointer sequence");
        dispatchPointerSequence(optionEl);
      }
    }

    if (findOpenPopover(prevPopovers, trigger)) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }

    return {
      ok: !isRequired,
      detectedText: afterText,
      error: `انتخاب ${displayFa} تأیید نشد (برچسب فعلی: «${afterText}»، برچسب مقابل: «${otherLabel || "نامشخص"}»، پاپ‌اور: باز شد، تعداد گزینه‌ها: ${candidateCount}). لطفاً زبان مقصد را دستی روی ${displayFa} قرار دهید و دوباره ترجمه را بزنید.`
    };
  }

  function readElementText(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      return (el.value || "").trim();
    }
    return (el.innerText || el.textContent || "").trim();
  }

  function setElementValueReactSafe(el, text) {
    el.focus();

    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const proto = el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

      if (nativeSetter) {
        nativeSetter.call(el, text);
      } else {
        el.value = text;
      }

      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);

    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }

    if (!inserted) {
      el.textContent = text;
    }

    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findTranslateSubmitButton() {
    const buttons = Array.from(document.querySelectorAll("button")).filter(isVisible);
    return buttons.find((btn) => {
      const txt = normalizeText(btn.innerText || btn.getAttribute("aria-label") || "");
      return (
        txt === "translate" ||
        txt === "ترجمه" ||
        btn.getAttribute("data-testid")?.includes("translate")
      );
    }) || null;
  }

  function buildDelimiterPayload(texts) {
    return texts
      .map((t, i) => `[[[${i}]]] ${t.replace(/\s*\n+\s*/g, " ")}`)
      .join("\n");
  }

  function parseDelimiterOutput(rawOutput, expectedCount) {
    const cleaned = (rawOutput || "").trim();
    if (!cleaned) return null;

    if (expectedCount === 1) {
      const stripped = cleaned.replace(/^\s*\[\[\[\s*0\s*\]\]\]\s*/, "").trim();
      return [stripped || cleaned];
    }

    const markerRegex = /\[\s*\[\s*\[\s*(\d+)\s*\]\s*\]\s*\]/g;
    const matches = [];
    let m;
    while ((m = markerRegex.exec(cleaned)) !== null) {
      matches.push({
        index: parseInt(m[1], 10),
        start: m.index,
        end: m.index + m[0].length
      });
    }

    if (matches.length === 0) {
      const lines = cleaned.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      if (lines.length === expectedCount) {
        return lines;
      }
      return null;
    }

    const result = new Array(expectedCount).fill("");
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const nextStart = i + 1 < matches.length ? matches[i + 1].start : cleaned.length;
      if (cur.index >= 0 && cur.index < expectedCount) {
        result[cur.index] = cleaned.slice(cur.end, nextStart).trim();
      }
    }

    const filled = result.filter((s) => s.length > 0).length;
    if (filled === 0) return null;
    return result;
  }

  // Monotonic token so a newer request cleanly supersedes any stale in-flight wait
  let activeRequestId = 0;

  function findClearInputButton(sourceEl) {
    if (!sourceEl) return null;
    const clearLabelRe = /\b(clear|delete|remove|reset|erase)\b|پاک کردن|حذف/i;
    let container = sourceEl.parentElement;
    for (let depth = 0; depth < 5 && container && container !== document.body; depth++) {
      const buttons = Array.from(container.querySelectorAll("button")).filter(isVisible);
      for (const btn of buttons) {
        if (btn === sourceEl || btn.contains(sourceEl)) continue;
        const aria = (btn.getAttribute("aria-label") || "").trim();
        const title = (btn.getAttribute("title") || "").trim();
        const txt = (btn.innerText || btn.textContent || "").trim();
        if (clearLabelRe.test(aria) || clearLabelRe.test(title) || clearLabelRe.test(txt)) {
          return btn;
        }
        if (/^[×✕✖✗x]$/i.test(txt) && txt.length === 1) {
          return btn;
        }
      }
      container = container.parentElement;
    }
    return null;
  }

  async function clearSourceInputAndWait(sourceEl, outputCustomSel) {
    const clearBtn = findClearInputButton(sourceEl);
    if (clearBtn) {
      log("Clicking Clear/X button before new translation");
      try {
        clearBtn.click();
      } catch {
        dispatchPointerSequence(clearBtn);
      }
      await sleep(150);
    }

    // Always explicitly clear input with React-compatible events
    sourceEl.focus();
    if (sourceEl.tagName === "TEXTAREA" || sourceEl.tagName === "INPUT") {
      setNativeInputValue(sourceEl, "");
    } else {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(sourceEl);
      selection.removeAllRanges();
      selection.addRange(range);
      try {
        document.execCommand("selectAll", false, null);
        document.execCommand("delete", false, null);
      } catch {
        // Fallback below
      }
      sourceEl.textContent = "";
      sourceEl.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
      sourceEl.dispatchEvent(new Event("change", { bubbles: true }));
    }

    // Wait briefly (min 200ms, max 800ms) for output pane to clear/reset
    const start = Date.now();
    await sleep(200);
    while (Date.now() - start < 800) {
      const outEl = findOutputContainer(sourceEl, outputCustomSel);
      const txt = readElementText(outEl);
      if (!txt || txt.length === 0) {
        break;
      }
      await sleep(100);
    }
  }

  function waitForStableOutput(sourceEl, outputCustomSel, previousText, inputPayload, timeoutMs, requestId) {
    return new Promise((resolve, reject) => {
      const startTime = Date.now();
      const stabilityMs = 950;
      const minChangeWaitMs = 600;
      let lastObserved = previousText;
      let lastChangeAt = startTime;
      let hasChanged = false;
      let settled = false;

      function cleanup() {
        settled = true;
        observer.disconnect();
        clearInterval(intervalId);
      }

      function check() {
        if (settled) return;

        if (requestId && requestId !== activeRequestId) {
          cleanup();
          const cancelErr = new Error("درخواست جدیدتری آغاز شد.");
          cancelErr.aborted = true;
          reject(cancelErr);
          return;
        }

        const now = Date.now();
        if (now - startTime > timeoutMs) {
          cleanup();
          if (hasChanged && lastObserved && lastObserved !== inputPayload.trim()) {
            resolve(lastObserved);
          } else {
            reject(
              new Error(
                "زمان انتظار برای پاسخ ChatGPT Translate به پایان رسید. تب ChatGPT Translate را بررسی کنید."
              )
            );
          }
          return;
        }

        const block = detectBlockingState();
        if (block.blocked) {
          cleanup();
          reject(new Error(block.message));
          return;
        }

        const outputEl = findOutputContainer(sourceEl, outputCustomSel);
        const currentText = readElementText(outputEl);

        if (currentText !== lastObserved) {
          lastObserved = currentText;
          lastChangeAt = now;
          if (
            currentText &&
            currentText !== previousText &&
            currentText !== inputPayload.trim()
          ) {
            hasChanged = true;
          }
        }

        if (hasChanged && now - startTime >= minChangeWaitMs && now - lastChangeAt >= stabilityMs) {
          const lower = currentText.toLowerCase();
          if (lower === "translating..." || lower === "translating" || lower === "در حال ترجمه...") {
            return;
          }
          cleanup();
          resolve(currentText);
        }
      }

      const observer = new MutationObserver(() => check());
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true
      });

      const intervalId = setInterval(check, 250);
      check();
    });
  }

  async function handleTranslateBatch(message) {
    const { texts, sourceLang, targetLang, settings } = message;
    if (!Array.isArray(texts) || texts.length === 0) {
      return { ok: true, translations: [] };
    }

    const block = detectBlockingState();
    if (block.blocked) {
      return { ok: false, error: block.message, code: block.code };
    }

    const sourceEl = findSourceInput(settings?.chatgptInputSelector || "");
    if (!sourceEl) {
      return {
        ok: false,
        error: "کادر ورود متن در صفحه ChatGPT Translate پیدا نشد. تب را بررسی کنید یا CSS Selector کادر ورودی را در تنظیمات پیشرفته وارد کنید."
      };
    }

    const { sourceTrigger, targetTrigger, nearbyRowLabels } = findLanguageTriggers(
      sourceEl,
      settings?.chatgptSourceLangSelector || "",
      settings?.chatgptTargetLangSelector || ""
    );

    const srcLabel = getTriggerLabel(sourceTrigger);
    const tgtLabel = getTriggerLabel(targetTrigger);

    if (sourceLang) {
      await selectLanguageOnTrigger(sourceTrigger, sourceLang, "مبدأ", false, tgtLabel, nearbyRowLabels);
    }

    if (targetLang) {
      const targetResult = await selectLanguageOnTrigger(targetTrigger, targetLang, "مقصد", true, srcLabel, nearbyRowLabels);
      if (!targetResult.ok) {
        return {
          ok: false,
          code: "LANGUAGE_SWITCH_FAILED",
          error: targetResult.error
        };
      }
    }

    const myRequestId = ++activeRequestId;

    // Clear previous input and wait for output pane to reset so leftovers are never misread
    await clearSourceInputAndWait(sourceEl, settings?.chatgptOutputSelector || "");
    if (myRequestId !== activeRequestId) {
      return { ok: false, aborted: true, error: "درخواست ترجمه توسط درخواست جدیدتری لغو شد." };
    }

    const outputElBefore = findOutputContainer(sourceEl, settings?.chatgptOutputSelector || "");
    const previousOutput = readElementText(outputElBefore);

    const payload = buildDelimiterPayload(texts);
    setElementValueReactSafe(sourceEl, payload);

    await sleep(150);
    if (myRequestId !== activeRequestId) {
      return { ok: false, aborted: true, error: "درخواست ترجمه توسط درخواست جدیدتری لغو شد." };
    }
    const submitBtn = findTranslateSubmitButton();
    if (submitBtn && !submitBtn.disabled) {
      submitBtn.click();
    }

    const timeoutMs = Math.max(10, Math.min(180, Number(settings?.chatgptTimeoutSec) || 45)) * 1000;

    try {
      const rawOutput = await waitForStableOutput(
        sourceEl,
        settings?.chatgptOutputSelector || "",
        previousOutput,
        payload,
        timeoutMs,
        myRequestId
      );

      const parsed = parseDelimiterOutput(rawOutput, texts.length);
      if (!parsed) {
        return {
          ok: false,
          error: "خروجی ChatGPT Translate قابل تفکیک به بخش‌های متنی نبود. مقدار «تعداد بخش در هر دسته» را در تنظیمات پیشرفته کاهش دهید."
        };
      }

      const finalTranslations = parsed.map((val, idx) => (val && val.length > 0 ? val : texts[idx]));
      return { ok: true, translations: finalTranslations };
    } catch (err) {
      return {
        ok: false,
        aborted: Boolean(err?.aborted),
        error: err?.message || "خطا در دریافت پاسخ از ChatGPT Translate."
      };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === "BRIDGE_PING") {
      const block = detectBlockingState();
      const sourceEl = findSourceInput(message.inputSelector || "");
      const triggers = findLanguageTriggers(sourceEl, "", "");
      sendResponse({
        ok: true,
        version: "2.4.0",
        url: window.location.href,
        hasInput: Boolean(sourceEl),
        sourceLangLabel: getTriggerLabel(triggers.sourceTrigger) || null,
        targetLangLabel: getTriggerLabel(triggers.targetTrigger) || null,
        blocked: block.blocked,
        blockCode: block.code || null,
        blockMessage: block.message || null
      });
      return false;
    }

    if (message.type === "BRIDGE_TRANSLATE_BATCH") {
      handleTranslateBatch(message)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || "خطا در پل ارتباطی ChatGPT Translate." }));
      return true;
    }
  });

  log("Initialized v2.4.0 on", window.location.href);
})();
