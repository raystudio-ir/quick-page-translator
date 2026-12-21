// Shared language definitions and default settings for popup, options, and bridge.
(function (global) {
  const QPT_LANGUAGES = [
    { code: "fa", name: "فارسی (Persian)", en: "Persian", native: "فارسی", rtl: true },
    { code: "en", name: "انگلیسی (English)", en: "English", native: "English", rtl: false },
    { code: "de", name: "آلمانی (German)", en: "German", native: "Deutsch", rtl: false },
    { code: "fr", name: "فرانسوی (French)", en: "French", native: "Français", rtl: false },
    { code: "es", name: "اسپانیایی (Spanish)", en: "Spanish", native: "Español", rtl: false },
    { code: "ar", name: "عربی (Arabic)", en: "Arabic", native: "العربية", rtl: true },
    { code: "zh-CN", name: "چینی ساده (Chinese)", en: "Chinese", native: "中文", rtl: false },
    { code: "ja", name: "ژاپنی (Japanese)", en: "Japanese", native: "日本語", rtl: false },
    { code: "ko", name: "کره‌ای (Korean)", en: "Korean", native: "한국어", rtl: false },
    { code: "ru", name: "روسی (Russian)", en: "Russian", native: "Русский", rtl: false },
    { code: "tr", name: "ترکی استانبولی (Turkish)", en: "Turkish", native: "Türkçe", rtl: false },
    { code: "it", name: "ایتالیایی (Italian)", en: "Italian", native: "Italiano", rtl: false },
    { code: "pt", name: "پرتغالی (Portuguese)", en: "Portuguese", native: "Português", rtl: false },
    { code: "nl", name: "هلندی (Dutch)", en: "Dutch", native: "Nederlands", rtl: false },
    { code: "hi", name: "هندی (Hindi)", en: "Hindi", native: "हिन्दी", rtl: false },
    { code: "ur", name: "اردو (Urdu)", en: "Urdu", native: "اردو", rtl: true },
    { code: "sv", name: "سوئدی (Swedish)", en: "Swedish", native: "Svenska", rtl: false },
    { code: "pl", name: "لهستانی (Polish)", en: "Polish", native: "Polski", rtl: false },
    { code: "uk", name: "اوکراینی (Ukrainian)", en: "Ukrainian", native: "Українська", rtl: false }
  ];

  const QPT_DEFAULTS = {
    engine: "google", // "google" | "chatgpt_web"
    sourceLang: "auto",
    targetLang: "fa",
    autoRtl: true,
    realtimeMode: true,
    // Advanced ChatGPT Translate web-bridge controls
    chatgptBatchItems: 12,
    chatgptBatchChars: 1400,
    chatgptTimeoutSec: 45,
    chatgptInputSelector: "",
    chatgptOutputSelector: "",
    chatgptSourceLangSelector: "",
    chatgptTargetLangSelector: ""
  };

  global.QPT_LANGUAGES = QPT_LANGUAGES;
  global.QPT_DEFAULTS = QPT_DEFAULTS;
})(typeof window !== "undefined" ? window : self);
