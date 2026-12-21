// Options page logic: saves translation preferences and advanced ChatGPT Translate selectors.

const el = {
  form: document.getElementById("settingsForm"),
  engine: document.getElementById("engine"),
  sourceLang: document.getElementById("sourceLang"),
  targetLang: document.getElementById("targetLang"),
  autoRtl: document.getElementById("autoRtl"),
  openChatGptTabBtn: document.getElementById("openChatGptTabBtn"),
  chatgptBatchItems: document.getElementById("chatgptBatchItems"),
  chatgptBatchChars: document.getElementById("chatgptBatchChars"),
  chatgptTimeoutSec: document.getElementById("chatgptTimeoutSec"),
  chatgptInputSelector: document.getElementById("chatgptInputSelector"),
  chatgptOutputSelector: document.getElementById("chatgptOutputSelector"),
  chatgptSourceLangSelector: document.getElementById("chatgptSourceLangSelector"),
  chatgptTargetLangSelector: document.getElementById("chatgptTargetLangSelector"),
  resetBtn: document.getElementById("resetBtn"),
  statusMsg: document.getElementById("statusMsg")
};

function populateLanguages() {
  el.sourceLang.innerHTML = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "auto";
  autoOpt.textContent = "تشخیص خودکار (Auto)";
  el.sourceLang.appendChild(autoOpt);

  el.targetLang.innerHTML = "";
  for (const lang of window.QPT_LANGUAGES) {
    const sOpt = document.createElement("option");
    sOpt.value = lang.code;
    sOpt.textContent = lang.name;
    el.sourceLang.appendChild(sOpt);

    const tOpt = document.createElement("option");
    tOpt.value = lang.code;
    tOpt.textContent = lang.name;
    el.targetLang.appendChild(tOpt);
  }
}

function showStatus(type, message) {
  el.statusMsg.classList.remove("hidden", "success", "error");
  el.statusMsg.classList.add(type);
  el.statusMsg.textContent = message;
}

function clampInt(raw, min, max, fallback) {
  const num = parseInt(raw, 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function readFormValues() {
  return {
    engine: el.engine.value,
    sourceLang: el.sourceLang.value,
    targetLang: el.targetLang.value,
    autoRtl: el.autoRtl.checked,
    chatgptBatchItems: clampInt(el.chatgptBatchItems.value, 1, 40, window.QPT_DEFAULTS.chatgptBatchItems),
    chatgptBatchChars: clampInt(el.chatgptBatchChars.value, 300, 4000, window.QPT_DEFAULTS.chatgptBatchChars),
    chatgptTimeoutSec: clampInt(el.chatgptTimeoutSec.value, 10, 180, window.QPT_DEFAULTS.chatgptTimeoutSec),
    chatgptInputSelector: el.chatgptInputSelector.value.trim(),
    chatgptOutputSelector: el.chatgptOutputSelector.value.trim(),
    chatgptSourceLangSelector: el.chatgptSourceLangSelector.value.trim(),
    chatgptTargetLangSelector: el.chatgptTargetLangSelector.value.trim()
  };
}

function fillFormValues(settings) {
  el.engine.value = settings.engine === "gpt" ? "chatgpt_web" : (settings.engine || window.QPT_DEFAULTS.engine);
  el.sourceLang.value = settings.sourceLang || window.QPT_DEFAULTS.sourceLang;
  el.targetLang.value = settings.targetLang || window.QPT_DEFAULTS.targetLang;
  el.autoRtl.checked = settings.autoRtl !== false;
  el.chatgptBatchItems.value = settings.chatgptBatchItems ?? window.QPT_DEFAULTS.chatgptBatchItems;
  el.chatgptBatchChars.value = settings.chatgptBatchChars ?? window.QPT_DEFAULTS.chatgptBatchChars;
  el.chatgptTimeoutSec.value = settings.chatgptTimeoutSec ?? window.QPT_DEFAULTS.chatgptTimeoutSec;
  el.chatgptInputSelector.value = settings.chatgptInputSelector || "";
  el.chatgptOutputSelector.value = settings.chatgptOutputSelector || "";
  el.chatgptSourceLangSelector.value = settings.chatgptSourceLangSelector || "";
  el.chatgptTargetLangSelector.value = settings.chatgptTargetLangSelector || "";
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(window.QPT_DEFAULTS);
  fillFormValues({ ...window.QPT_DEFAULTS, ...stored });
}

el.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const values = readFormValues();

  // Validate any non-empty custom CSS selectors
  for (const [label, sel] of [
    ["کادر ورودی", values.chatgptInputSelector],
    ["کادر خروجی", values.chatgptOutputSelector],
    ["زبان مبدأ", values.chatgptSourceLangSelector],
    ["زبان مقصد", values.chatgptTargetLangSelector]
  ]) {
    if (sel) {
      try {
        document.querySelector(sel);
      } catch {
        showStatus("error", `مقدار CSS Selector برای «${label}» معتبر نیست.`);
        return;
      }
    }
  }

  await chrome.storage.local.set(values);
  fillFormValues(values);
  showStatus("success", "تنظیمات با موفقیت ذخیره شد.");
});

el.openChatGptTabBtn.addEventListener("click", async () => {
  showStatus("success", "در حال باز کردن تب ChatGPT Translate...");
  try {
    const res = await chrome.runtime.sendMessage({ type: "OPEN_CHATGPT_TAB" });
    if (!res || !res.ok) {
      showStatus("error", res?.error || "خطا در باز کردن تب ChatGPT Translate.");
      return;
    }
    if (res.ping?.blocked) {
      showStatus("error", res.ping.blockMessage || "لطفاً در تب بازشده وارد حساب کاربری خود شوید.");
    } else if (!res.ping?.hasInput) {
      showStatus("error", "تب باز شد اما کادر ورود متن شناسایی نشد. در صورت تغییر ساختار صفحه، سلکتورها را در تنظیمات پیشرفته وارد کنید.");
    } else {
      showStatus("success", "تب ChatGPT Translate متصل و آماده ترجمه است!");
    }
  } catch (err) {
    showStatus("error", err?.message || "خطا در ارتباط با تب ChatGPT Translate.");
  }
});

el.resetBtn.addEventListener("click", async () => {
  await chrome.storage.local.set(window.QPT_DEFAULTS);
  fillFormValues(window.QPT_DEFAULTS);
  showStatus("success", "همه تنظیمات به حالت پیش‌فرض بازگردانده شد.");
});

document.addEventListener("DOMContentLoaded", () => {
  populateLanguages();
  loadSettings();
});
