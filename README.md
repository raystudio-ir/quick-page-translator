# Quick Page Translator (v2.4.1) — مترجم سریع صفحه وب

A clean, zero-key **Manifest V3** browser extension for **Google Chrome** and **Microsoft Edge** that translates the currently open webpage in one click using either **Google Translate** or **ChatGPT Translate** (`https://chatgpt.com/translate` via your logged-in browser session).

> [English Guide](#english) · [راهنمای فارسی](#persian)

---

<a id="english"></a>
## English

### Features
- **Two Zero-Key Translation Engines**:
  - **Google Translate** — Fast, deduplicated sequential `POST` batching with exponential backoff and a 3-tier endpoint fallback chain (`clients5.google.com/translate_a/t` → `translate.googleapis.com/translate_a/single` → `translate.google.com/m`).
  - **ChatGPT Translate (Web Tab Bridge)** — Uses your own logged-in `https://chatgpt.com/translate` tab automatically (no OpenAI API key required), with resilient React/Radix/ARIA language-picker automation, full pointer/mouse fallback, and strict verification.
- **Language Selection**: Source auto-detect (`auto`) + 19 common languages including **Persian (`fa`, default)**, English, German, French, Spanish, Arabic, Chinese, Japanese, Korean, Russian, Turkish, Italian, Portuguese, Dutch, Hindi, Urdu, Swedish, Polish, and Ukrainian.
- **Clear Before Send & Request Cancellation**: Automatically clicks the Clear/`×` button, empties the input box using React-safe events, waits for the output pane to reset, and uses a monotonic request ID so newer requests supersede stale in-flight waits.
- **Realtime Dynamic Mode (`MutationObserver`)**: Optional toggle right in the popup that watches newly added DOM nodes (infinite scroll, modals, dropdowns, SPA navigation), deduplicates and queues them serially, translates them live, and applies RTL alignment automatically.
- **Instant Restore**: Original text nodes are stored in memory (`WeakMap`) so **Restore Original** reverts both initial and dynamically translated nodes without reloading.
- **Automatic RTL Layout**: Applies `dir="rtl"` and `unicode-bidi: plaintext` when translating into Persian, Arabic, or Urdu while keeping code blocks and inputs `ltr`.
- **Advanced Settings**: Collapsible options panel for custom CSS selector overrides, batch sizes, and timeout controls.
- **Localized RTL Persian UI**: Compact, modern popup and full settings page stored locally via `chrome.storage.local`.

### Installation (Chrome & Edge)
1. Download `quick-page-translator-mv3.zip` from the [Releases](../../releases) page and extract it into a folder (it contains `manifest.json` directly at the root).
2. Open `chrome://extensions` (Google Chrome) or `edge://extensions` (Microsoft Edge).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder.
5. Pin the extension icon to your toolbar.

### How to Use ChatGPT Translate Mode
1. Click the extension icon and select **ChatGPT ترنسلیت**.
2. Click **«باز کردن ChatGPT Translate»** once to sign in to `https://chatgpt.com/translate` if you haven't already.
3. Switch back to any webpage tab and click **«ترجمه صفحه»**.

> **Note on DOM Automation**: ChatGPT Translate mode interacts with OpenAI's live `chatgpt.com/translate` web interface. If OpenAI updates the page layout or CSS attributes in the future, you can override the input, output, and language-picker CSS selectors directly under **Settings → تنظیمات پیشرفته (Advanced Settings)**.

### Repository Structure
```text
quick-page-translator/
├── manifest.json       # Manifest V3 configuration (v2.4.1)
├── background.js       # Service worker: Google 3-tier fallback & ChatGPT tab bridge
├── chatgpt-bridge.js   # Content script for chatgpt.com/translate automation
├── content.js          # DOM extraction, deduplication, live replace, RTL, Realtime mode
├── languages.js        # Language definitions & default settings
├── popup.html / .css / .js
├── options.html / .css / .js
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── LICENSE             # MIT License
├── .gitignore
└── README.md
```

### Privacy
No analytics, no tracking, no external backend servers. Preferences are saved exclusively in `chrome.storage.local`.

---

<a id="persian"></a>
## راهنمای فارسی

افزونه‌ای سبک و **بدون نیاز به کلید API** با ساختار **Manifest V3** برای مرورگرهای **Google Chrome** و **Microsoft Edge** که صفحه وب فعلی را با یک کلیک از طریق **گوگل ترنسلیت** یا **ChatGPT Translate وب** (`https://chatgpt.com/translate`) ترجمه می‌کند.

### ویژگی‌ها
- **دو موتور ترجمه بدون نیاز به API Key:**
  - **گوگل ترنسلیت:** ارسال دسته‌ای ترتیبی (`POST`) همراه با حذف رشته‌های تکراری، تلاش مجدد خودکار (Backoff) و زنجیره سه‌مرحله‌ای سرورهای پشتیبان (`clients5.google.com/translate_a/t` ← `translate.googleapis.com/translate_a/single` ← `translate.google.com/m`).
  - **ChatGPT Translate وب:** استفاده مستقیم از تب واردشده `https://chatgpt.com/translate` در مرورگر شما با تغییر خودکار زبان مبدأ و مقصد (پیش‌فرض: فارسی).
- **پاک‌سازی ورودی پیش از هر درخواست:** کلیک روی دکمه پاک‌سازی (`Clear`/`×`) و تخلیه ایمن کادر ورودی پیش از درج متن جدید برای جلوگیری از خواندن خروجی قدیمی.
- **حالت لحظه‌ای (Realtime):** کلید اختصاصی داخل پاپ‌آپ برای ترجمه خودکار و صف‌بندی‌شده بخش‌هایی که هنگام اسکرول بی‌نهایت، باز کردن منوها یا تغییر مسیر در SPA اضافه می‌شوند.
- **بازگردانی متن اصلی بدون رفرش:** نگهداری متن اصلی تمام گره‌های متنی در حافظه و بازگردانی کامل (شامل متن‌های اولیه و لحظه‌ای) با یک کلیک.
- **چیدمان خودکار راست‌به‌چپ (RTL):** اعمال خودکار `dir="rtl"` برای زبان‌های فارسی، عربی و اردو با حفظ جهت چپ‌به‌راست بلوک‌های کد و فیلدهای ورودی.
- **تنظیمات پیشرفته:** امکان تعریف CSS Selector دلخواه، اندازه دسته و مهلت انتظار در صفحه تنظیمات.

### راهنمای نصب در Chrome و Edge
1. فایل `quick-page-translator-mv3.zip` را از بخش [Releases](../../releases) دانلود و در یک پوشه استخراج (Extract) کنید (فایل `manifest.json` مستقیماً در ریشه پوشه قرار دارد).
2. در کروم به `chrome://extensions` یا در اج به `edge://extensions` بروید.
3. گزینه **Developer mode** (حالت برنامه‌نویس) را فعال کنید.
4. روی **Load unpacked** کلیک کرده و پوشه استخراج‌شده را انتخاب کنید.

### نحوه استفاده از ChatGPT Translate
1. روی آیکون افزونه کلیک کرده و موتور **ChatGPT ترنسلیت** را انتخاب کنید.
2. اگر هنوز وارد حساب خود نشده‌اید، روی **«باز کردن ChatGPT Translate»** بزنید تا تب `chatgpt.com/translate` باز شود و ورود کنید.
3. به تب صفحه مقصد برگردید و دکمه **«ترجمه صفحه»** را بزنید.

> **یادداشت مهم درباره ساختار صفحه:** حالت ChatGPT Translate بر پایه رابط وب زنده OpenAI (`chatgpt.com/translate`) کار می‌کند. اگر در آینده ساختار ظاهری یا ویژگی‌های HTML آن تغییر کند، می‌توانید سلکتورهای CSS کادر ورودی، خروجی و منوهای زبان را از مسیر **تنظیمات ← تنظیمات پیشرفته** اصلاح کنید.

### مجوز
منتشرشده تحت مجوز **MIT** — © 2026 [amohajer-svg](https://github.com/amohajer-svg) (RAY Studio).

---

Made with ❤️ at [RAY Studio](https://raystudio.ir) — ساخته شده با ❤️ در [رای استودیو](https://raystudio.ir)
