"use client";

type Language = "en" | "zh";

function choose(language: Language) {
  const root = document.documentElement;
  root.dataset.lang = language;
  root.lang = language === "zh" ? "zh-Hans" : "en";
  try {
    localStorage.setItem("sillu-lang", language);
  } catch {
    // Storage can be blocked; the choice then lasts for this page only.
  }
}

export function LanguageSwitch() {
  return (
    <div className="lang label" role="group" aria-label="Language">
      <button type="button" data-set="en" onClick={() => choose("en")}>
        EN
      </button>
      <span aria-hidden="true">/</span>
      <button type="button" data-set="zh" lang="zh-Hans" onClick={() => choose("zh")}>
        中文
      </button>
    </div>
  );
}
