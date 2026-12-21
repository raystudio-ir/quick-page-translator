// Service worker v2.1.0:
// - Google Translate with POST batching, sequential throttling, exponential backoff,
//   and 3-tier endpoint fallback (translate_a/single -> clients5 dict-chrome-ex -> translate.google.com/m).
// - ChatGPT Translate web tab-bridge routing.

const CHATGPT_TRANSLATE_URL = "https://chatgpt.com/translate";
const CHATGPT_TAB_PATTERN = "https://chatgpt.com/translate*";

const tabStates = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function unescapeHtmlEntities(str) {
  return (str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

async function fetchWithBackoff(url, options, maxRetries = 3) {
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, options);
      if (response.status === 429 || response.status === 503 || (response.status >= 500 && response.status < 600)) {
        if (attempt < maxRetries) {
          const retryAfter = parseFloat(response.headers.get("retry-after"));
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 8000)
            : 1000 * Math.pow(2, attempt); // 1s, 2s, 4s
          await sleep(waitMs);
          continue;
        }
      }
      return response;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(1000 * Math.pow(2, attempt));
        continue;
      }
    }
  }
  throw lastError || new Error("خطا در اتصال شبکه به سرور ترجمه.");
}

// --- Google Translate Endpoint 1: translate.googleapis.com (POST form-urlencoded) ---
async function googleSingleEndpoint(text, sl, tl) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl || "auto")}&tl=${encodeURIComponent(tl || "fa")}&dt=t`;
  const body = new URLSearchParams({ q: text }).toString();
  const response = await fetchWithBackoff(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body
    },
    2
  );

  if (!response.ok) {
    const err = new Error(
      response.status === 429
        ? "محدودیت موقت نرخ درخواست در گوگل ترنسلیت (HTTP 429)."
        : `خطای سرویس گوگل ترنسلیت (کد ${response.status}).`
    );
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error("پاسخ نامعتبر از سرویس اصلی گوگل ترنسلیت.");
  }

  return data[0].map((part) => (Array.isArray(part) && part[0] ? part[0] : "")).join("");
}

// --- Google Translate Endpoint 2: clients5.google.com (native Chrome extension array endpoint) ---
async function googleClients5Batch(texts, sl, tl) {
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl || "auto")}&tl=${encodeURIComponent(tl || "fa")}`;
  const params = new URLSearchParams();
  for (const t of texts) {
    params.append("q", t);
  }

  const response = await fetchWithBackoff(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: params.toString()
    },
    2
  );

  if (!response.ok) {
    const err = new Error(
      response.status === 429
        ? "محدودیت نرخ درخواست در سرور پشتیبان گوگل (HTTP 429)."
        : `خطای سرور پشتیبان گوگل (کد ${response.status}).`
    );
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  // Response format varies slightly: ["tr1", "tr2"] or [["tr1", "en"], ["tr2", "en"]] or "tr1"
  if (typeof data === "string" && texts.length === 1) {
    return [data];
  }
  if (Array.isArray(data) && data.length === texts.length) {
    return data.map((item) => (Array.isArray(item) ? String(item[0] ?? "") : String(item ?? "")));
  }
  throw new Error("فرمت پاسخ سرور پشتیبان گوگل با تعداد ورودی‌ها مطابقت ندارد.");
}

// --- Google Translate Endpoint 3: translate.google.com/m (mobile HTML fallback) ---
async function googleMobileFallbackSingle(text, sl, tl) {
  const params = new URLSearchParams({
    sl: sl || "auto",
    tl: tl || "fa",
    q: text
  });
  const url = `https://translate.google.com/m?${params.toString()}`;
  const response = await fetchWithBackoff(url, { method: "GET" }, 1);
  if (!response.ok) {
    const err = new Error(`خطای نسخه وب موبایل گوگل ترنسلیت (کد ${response.status}).`);
    err.status = response.status;
    throw err;
  }
  const html = await response.text();
  const match = html.match(/<div[^>]*class="result-container"[^>]*>([\s\S]*?)<\/div>/i);
  if (!match) {
    throw new Error("متن ترجمه‌شده در نسخه موبایل گوگل پیدا نشد.");
  }
  return unescapeHtmlEntities(match[1]).trim();
}

// --- Combined resilient sequential batch translator for Google ---
async function translateBatchGoogle(texts, sl, tl) {
  if (!texts.length) return [];

  // 1) Try clients5 array endpoint first when batching multiple items (exact 1-to-1, zero delimiter corruption)
  try {
    return await googleClients5Batch(texts, sl, tl);
  } catch (err1) {
    console.warn("[QPT Google] clients5 batch failed, falling back to translate_a/single:", err1.message);
  }

  // 2) Try translate_a/single POST with reliable separator
  if (texts.length === 1) {
    try {
      return [await googleSingleEndpoint(texts[0], sl, tl)];
    } catch (err2) {
      console.warn("[QPT Google] translate_a/single failed, falling back to /m:", err2.message);
      return [await googleMobileFallbackSingle(texts[0], sl, tl)];
    }
  }

  const delimiter = "\n[[#QPT#]]\n";
  const joined = texts.join(delimiter);
  if (joined.length <= 2200) {
    try {
      const translatedJoined = await googleSingleEndpoint(joined, sl, tl);
      const parts = translatedJoined.split(/\s*\[\[\s*#\s*QPT\s*#\s*\]\]\s*/i);
      if (parts.length === texts.length) {
        return parts.map((p) => p.trim());
      }
    } catch (err2) {
      console.warn("[QPT Google] joined POST failed:", err2.message);
    }
  }

  // 3) Sequential fallback (concurrency = 1 with polite delay to avoid 429)
  const results = [];
  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    try {
      results.push(await googleSingleEndpoint(t, sl, tl));
    } catch (errSingle) {
      try {
        results.push(await googleMobileFallbackSingle(t, sl, tl));
      } catch (errMobile) {
        if (errSingle.status === 429 || errMobile.status === 429) {
          throw new Error("گوگل ترنسلیت موقتاً درخواست‌ها را محدود کرده است (خطای 429). لطفاً چند دقیقه صبر کنید یا موتور ChatGPT Translate را انتخاب کنید.");
        }
        throw new Error(errSingle.message || "خطا در برقراری ارتباط با گوگل ترنسلیت.");
      }
    }
    if (i < texts.length - 1) {
      await sleep(300);
    }
  }
  return results;
}

// --- ChatGPT Translate Web Tab Bridge ---
function waitForTabComplete(tabId, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    let done = false;

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("بارگذاری صفحه ChatGPT Translate بیش از حد طول کشید. لطفاً اتصال اینترنت خود را بررسی کنید."));
    }, timeoutMs);

    function onUpdated(updatedTabId, changeInfo, tab) {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === "complete") {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tab);
      }
    }

    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error("تب ChatGPT Translate بسته شد."));
        return;
      }
      if (tab.status === "complete") {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(tab);
      } else {
        chrome.tabs.onUpdated.addListener(onUpdated);
      }
    });
  });
}

async function ensureChatGptBridgeTab(activate = false) {
  const existingTabs = await chrome.tabs.query({ url: CHATGPT_TAB_PATTERN });
  let tab = existingTabs[0] || null;

  if (!tab) {
    tab = await chrome.tabs.create({
      url: CHATGPT_TRANSLATE_URL,
      active: activate
    });
    await waitForTabComplete(tab.id);
    await sleep(1500);
  } else {
    if (activate) {
      await chrome.tabs.update(tab.id, { active: true });
      if (typeof tab.windowId === "number") {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
    }
    if (tab.status !== "complete") {
      await waitForTabComplete(tab.id);
      await sleep(900);
    }
  }

  let ping = null;
  try {
    ping = await chrome.tabs.sendMessage(tab.id, { type: "BRIDGE_PING" });
    if (ping?.version !== "2.4.0") {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["chatgpt-bridge.js"]
      });
      await sleep(200);
      ping = await chrome.tabs.sendMessage(tab.id, { type: "BRIDGE_PING" });
    }
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["chatgpt-bridge.js"]
    });
    await sleep(200);
    ping = await chrome.tabs.sendMessage(tab.id, { type: "BRIDGE_PING" });
  }

  return { tab, ping };
}

async function translateBatchChatGptWeb(texts, sl, tl, settings) {
  const { tab, ping } = await ensureChatGptBridgeTab(false);

  if (ping && ping.blocked) {
    throw new Error(ping.blockMessage || "تب ChatGPT Translate نیاز به ورود یا تأیید امنیتی دارد.");
  }

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "BRIDGE_TRANSLATE_BATCH",
    texts,
    sourceLang: sl,
    targetLang: tl,
    settings
  });

  if (!response || !response.ok) {
    throw new Error(response?.error || "خطا در ترجمه از طریق تب ChatGPT Translate.");
  }

  return response.translations;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === "TRANSLATE_BATCH") {
    const { texts, engine, sourceLang, targetLang, settings } = message;
    const task = engine === "chatgpt_web"
      ? translateBatchChatGptWeb(texts, sourceLang, targetLang, settings || {})
      : translateBatchGoogle(texts, sourceLang, targetLang);

    task
      .then((translations) => sendResponse({ ok: true, translations }))
      .catch((error) => sendResponse({ ok: false, error: error?.message || "خطای ناشناخته در ترجمه." }));
    return true;
  }

  if (message.type === "OPEN_CHATGPT_TAB") {
    ensureChatGptBridgeTab(true)
      .then(({ tab, ping }) => sendResponse({ ok: true, tabId: tab.id, ping }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || "خطا در باز کردن تب ChatGPT Translate." }));
    return true;
  }

  if (message.type === "PROGRESS_UPDATE") {
    const tabId = sender?.tab?.id ?? message.tabId;
    if (typeof tabId === "number") {
      tabStates.set(tabId, {
        ...message.payload,
        updatedAt: Date.now()
      });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "GET_TAB_STATE") {
    const state = tabStates.get(message.tabId) || null;
    sendResponse({ ok: true, state });
    return false;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
});
