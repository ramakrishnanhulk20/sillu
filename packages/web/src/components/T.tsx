import type { ReactNode } from "react";

/**
 * One piece of text in both languages. Both are in the HTML; the stylesheet shows the one named by
 * data-lang on the html element, so switching language needs no render and no request.
 */
export function T({ en, zh, as: Tag = "span", className }: { en: ReactNode; zh: ReactNode; as?: "span" | "p"; className?: string }) {
  return (
    <>
      <Tag data-l="en" lang="en" className={className}>
        {en}
      </Tag>
      <Tag data-l="zh" lang="zh-Hans" className={className}>
        {zh}
      </Tag>
    </>
  );
}
