// Popup controller: manages preferences, opens/focuses ChatGPT Translate tab,
// triggers live translation/restore, and shows Persian progress updates.

const RESTRICTED_PREFIXES = [
  "chrome://",
  "edge://",
  "about:",
  "chrome-extension://",
  "moz-extension://",
  "view-source:",
  "chrome-search://",
  "devtools://"
];

const RESTRICTED_HOSTS = [
  "chrome.google.com/webstore",
  "chromewebstore.google.com",
  "microsoftedge.microsoft.com/addons"
];

let currentSettings = { ...window.QPT_DEFAULTS };
let activeTabId = null;

const el = {
  engineGoogleBtn: document.getElementById("engineGoogleBtn"),
  engineChatGptBtn: document.getElementById("engineChatGptBtn"),
  chatGptHint: document.getElementById("chatGptHint"),
  openChatGptBtn: document.getElementById("openChatGptBtn"),
  sourceLang: document.getElementById("sourceLang"),
  targetLang: document.getElementById("targetLang"),
  swapLangBtn: document.getElementById("swapLangBtn"),
  translateBtn: document.getElementById("translateBtn"),
  restoreBtn: document.getElementById("restoreBtn"),
  realtimeToggle: document.getElementById("realtimeToggle"),
  realtimeBadge: document.getElementById("realtimeBadge"),
  openOptionsBtn: document.getElementById("openOptionsBtn"),
  footerOptionsLink: document.getElementById("footerOptionsLink"),
  activeModelBadge: document.getElementById("activeModelBadge"),
  statusBox: document.getElementById("statusBox"),
  statusText: document.getElementById("statusText"),
  statusPercent: document.getElementById("statusPercent"),
  progressTrack: document.getElementById("progressTrack"),
  progressBar: document.getElementById("progressBar")
};

function isRestrictedUrl(url) {
  if (!url) return true;
  if (RESTRICTED_PREFIXES.some((prefix) => url.startsWith(prefix))) return true;
  if (RESTRICTED_HOSTS.some((host) => url.includes(host))) return true;
  return false;
}

function populateLanguageSelects() {
  el.sourceLang.innerHTML = "";
  const autoOption = document.createElement("option");
  autoOption.value = "auto";
  autoOption.textContent = "تشخیص خودکار (Auto)";
  el.sourceLang.appendChild(autoOption);

  el.targetLang.innerHTML = "";

  for (const lang of window.QPT_LANGUAGES) {
    const srcOpt = document.createElement("option");
    srcOpt.value = lang.code;
    srcOpt.textContent = lang.name;
    el.sourceLang.appendChild(srcOpt);

    const tgtOpt = document.createElement("option");
    tgtOpt.value = lang.code;
    tgtOpt.textContent = lang.name;
    el.targetLang.appendChild(tgtOpt);
  }
}

function updateEngineUI() {
  const isChatGpt = currentSettings.engine === "chatgpt_web";
  el.engineGoogleBtn.classList.toggle("active", !isChatGpt);
  el.engineChatGptBtn.classList.toggle("active", isChatGpt);
  el.chatGptHint.classList.toggle("hidden", !isChatGpt);

  if (isChatGpt) {
    el.activeModelBadge.textContent = "ChatGPT Translate وب (بدون کلید API)";
  } else {
    el.activeModelBadge.textContent = "گوگل (رایگان، بدون کلید API)";
  }
}

function setStatus(type, message, progress = null) {
  el.statusBox.classList.remove("hidden", "status-info", "status-success", "status-error");
  if (type === "error") {
    el.statusBox.classList.add("status-error");
  } else if (type === "success") {
    el.statusBox.classList.add("status-success");
  } else {
    el.statusBox.classList.add("status-info");
  }

  el.statusText.textContent = message;

  if (progress && progress.total > 0) {
    const pct = Math.min(100, Math.round((progress.current / progress.total) * 100));
    el.progressTrack.classList.remove("hidden");
    el.progressBar.style.width = `${pct}%`;
    el.statusPercent.textContent = `${pct}%`;
  } else {
    el.progressTrack.classList.add("hidden");
    el.progressBar.style.width = "0%";
    el.statusPercent.textContent = "";
  }
}

async function savePreferences(partial) {
  currentSettings = { ...currentSettings, ...partial };
  await chrome.storage.local.set(partial);
  updateEngineUI();
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(window.QPT_DEFAULTS);
  currentSettings = { ...window.QPT_DEFAULTS, ...stored };

  // Migrate old "gpt" engine value cleanly if present in existing storage
  if (currentSettings.engine === "gpt") {
    currentSettings.engine = "chatgpt_web";
    await chrome.storage.local.set({ engine: "chatgpt_web" });
  }

  el.sourceLang.value = currentSettings.sourceLang || "auto";
  el.targetLang.value = currentSettings.targetLang || "fa";
  el.realtimeToggle.checked = currentSettings.realtimeMode !== false;
  updateEngineUI();
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function ensureContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
}

function openOptionsPage() {
  if (chrome.runtime.openOptionsPage) {
    chrome.runtime.openOptionsPage();
  } else {
    window.open(chrome.runtime.getURL("options.html"));
  }
}

function applyProgressPayload(payload) {
  if (!payload) return;

  if (typeof payload.isTranslated === "boolean") {
    el.restoreBtn.disabled = !payload.isTranslated;
  }
  if (typeof payload.realtimeActive === "boolean") {
    el.realtimeBadge.classList.toggle("hidden", !payload.realtimeActive);
  }

  if (payload.status === "translating") {
    el.translateBtn.disabled = true;
    setStatus("info", payload.message || "در حال ترجمه...", {
      current: payload.current || 0,
      total: payload.total || 0
    });
  } else if (payload.status === "done") {
    el.translateBtn.disabled = false;
    setStatus("success", payload.message || "ترجمه صفحه با موفقیت انجام شد.");
  } else if (payload.status === "restored") {
    el.translateBtn.disabled = false;
    el.restoreBtn.disabled = true;
    setStatus("info", payload.message || "متن اصلی صفحه بازگردانی شد.");
  } else if (payload.status === "error") {
    el.translateBtn.disabled = false;
    setStatus("error", payload.message || "خطا در ترجمه صفحه.");
  }
}

async function handleOpenChatGptTab() {
  setStatus("info", "در حال باز کردن تب ChatGPT Translate...");
  try {
    const res = await chrome.runtime.sendMessage({ type: "OPEN_CHATGPT_TAB" });
    if (!res || !res.ok) {
      setStatus("error", res?.error || "خطا در باز کردن تب ChatGPT Translate.");
      return;
    }
    if (res.ping?.blocked) {
      setStatus("error", res.ping.blockMessage || "لطفاً در تب بازشده وارد حساب کاربری خود شوید.");
    } else {
      setStatus("success", "تب ChatGPT Translate آماده است.");
    }
  } catch (err) {
    setStatus("error", err?.message || "خطا در باز کردن تب ChatGPT Translate.");
  }
}

async function handleTranslateClick() {
  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    setStatus("error", "تب فعالی پیدا نشد.");
    return;
  }

  if (isRestrictedUrl(tab.url)) {
    setStatus(
      "error",
      "ترجمه این صفحه مجاز نیست (صفحات سیستمی مرورگر مانند chrome://، edge:// یا فروشگاه افزونه‌ها)."
    );
    return;
  }

  if (tab.url.startsWith("https://chatgpt.com/translate")) {
    setStatus("error", "لطفاً تب صفحه مقصد را فعال کنید و سپس ترجمه را بزنید.");
    return;
  }

  activeTabId = tab.id;
  el.translateBtn.disabled = true;
  setStatus("info", "در حال بررسی محتوای صفحه...");

  try {
    await ensureContentScript(tab.id);
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "START_TRANSLATION",
      payload: {
        engine: currentSettings.engine,
        sourceLang: currentSettings.sourceLang,
        targetLang: currentSettings.targetLang,
        settings: currentSettings,
        realtimeMode: el.realtimeToggle.checked
      }
    });

    el.translateBtn.disabled = false;

    if (!response || !response.ok) {
      setStatus("error", response?.error || "ترجمه صفحه با خطا مواجه شد.");
      return;
    }

    el.restoreBtn.disabled = response.count === 0;
    el.realtimeBadge.classList.toggle("hidden", !response.realtimeActive);
    setStatus("success", response.message || "ترجمه با موفقیت انجام شد.");
  } catch {
    el.translateBtn.disabled = false;
    setStatus(
      "error",
      "امکان دسترسی به این صفحه وجود ندارد. اگر صفحه به‌تازگی باز شده یا PDF داخلی است، آن را رفرش کنید."
    );
  }
}

async function handleRestoreClick() {
  const tab = await getActiveTab();
  if (!tab || !tab.id) return;

  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: "RESTORE_ORIGINAL" });
    if (response && response.ok) {
      el.restoreBtn.disabled = true;
      el.realtimeBadge.classList.add("hidden");
      el.translateBtn.disabled = false;
      setStatus("info", "متن اصلی صفحه بازگردانی شد.");
    }
  } catch {
    setStatus("error", "متنی برای بازگردانی در این صفحه پیدا نشد.");
  }
}

async function syncCurrentTabState() {
  const tab = await getActiveTab();
  if (!tab || !tab.id) return;
  activeTabId = tab.id;

  if (isRestrictedUrl(tab.url)) {
    setStatus("error", "این صفحه قابل ترجمه نیست (صفحه داخلی مرورگر یا فروشگاه افزونه‌ها).");
    el.translateBtn.disabled = true;
    return;
  }

  try {
    const pageStatus = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_STATUS" });
    if (pageStatus && pageStatus.ok) {
      el.restoreBtn.disabled = !pageStatus.isTranslated;
      el.realtimeBadge.classList.toggle("hidden", !pageStatus.realtimeActive);
      if (pageStatus.isTranslating) {
        el.translateBtn.disabled = true;
      } else if (pageStatus.isTranslated) {
        setStatus("success", `این صفحه ترجمه شده است (${pageStatus.translatedCount} بخش متنی).`);
      }
    }
  } catch {
    // Content script not injected yet
  }

  try {
    const bgRes = await chrome.runtime.sendMessage({ type: "GET_TAB_STATE", tabId: tab.id });
    if (bgRes?.ok && bgRes.state && bgRes.state.status === "translating") {
      applyProgressPayload(bgRes.state);
    }
  } catch {
    // Ignore
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (!message || message.type !== "PROGRESS_UPDATE") return;
  if (sender?.tab?.id && activeTabId && sender.tab.id !== activeTabId) return;
  applyProgressPayload(message.payload);
});

el.engineGoogleBtn.addEventListener("click", () => savePreferences({ engine: "google" }));
el.engineChatGptBtn.addEventListener("click", () => savePreferences({ engine: "chatgpt_web" }));
el.openChatGptBtn.addEventListener("click", handleOpenChatGptTab);

el.sourceLang.addEventListener("change", () => savePreferences({ sourceLang: el.sourceLang.value }));
el.targetLang.addEventListener("change", () => savePreferences({ targetLang: el.targetLang.value }));

el.swapLangBtn.addEventListener("click", () => {
  const src = el.sourceLang.value;
  const tgt = el.targetLang.value;
  if (src === "auto") {
    el.sourceLang.value = tgt;
    el.targetLang.value = tgt === "en" ? "fa" : "en";
  } else {
    el.sourceLang.value = tgt;
    el.targetLang.value = src;
  }
  savePreferences({
    sourceLang: el.sourceLang.value,
    targetLang: el.targetLang.value
  });
});

el.translateBtn.addEventListener("click", handleTranslateClick);
el.restoreBtn.addEventListener("click", handleRestoreClick);
el.realtimeToggle.addEventListener("change", async () => {
  const enabled = el.realtimeToggle.checked;
  await savePreferences({ realtimeMode: enabled });
  const tab = await getActiveTab();
  if (tab && tab.id && !isRestrictedUrl(tab.url)) {
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: "SET_REALTIME_MODE", enabled });
      if (res && res.ok) {
        el.realtimeBadge.classList.toggle("hidden", !res.realtimeActive);
      }
    } catch {
      el.realtimeBadge.classList.add("hidden");
    }
  }
});
el.openOptionsBtn.addEventListener("click", openOptionsPage);
el.footerOptionsLink.addEventListener("click", openOptionsPage);

document.addEventListener("DOMContentLoaded", async () => {
  populateLanguageSelects();
  await loadSettings();
  await syncCurrentTabState();
});
