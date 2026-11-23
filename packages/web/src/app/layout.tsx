import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { anekLatin, anekTamil, notoSansSC, plexMono } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sillu: design real chips on TapeOut",
  description:
    "A course where you design real chips, from one gate to a working computer. Each lesson ends with a chip you made, live on X Layer.",
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
};

// Runs before the first paint, so a reader who chose Chinese, or whose browser asks for it, never
// sees the English flash by. The choice is kept in this browser only.
const pickLanguage = `(function(){try{var s=localStorage.getItem("sillu-lang");var l=s==="zh"||s==="en"?s:((navigator.language||"").toLowerCase().indexOf("zh")===0?"zh":"en");var d=document.documentElement;d.dataset.lang=l;d.lang=l==="zh"?"zh-Hans":"en";}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-lang="en"
      className={`${anekLatin.variable} ${anekTamil.variable} ${plexMono.variable} ${notoSansSC.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: pickLanguage }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
