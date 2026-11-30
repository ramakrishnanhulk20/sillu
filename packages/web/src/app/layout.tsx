import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { anekLatin, notoSansSC, plexMono } from "./fonts";
import "./globals.css";

const title = "Sillu: design real chips on TapeOut";
const description = "A course where you design real chips, from one gate to a working computer. Each lesson ends with a chip you made, live on X Layer.";

// A link to any page shows the same picture (src/app/opengraph-image.jpg), named by its full address
// on sillu.dev, so that the copy read from X Layer points previews at the same file.
export const metadata: Metadata = {
  metadataBase: new URL("https://sillu.dev"),
  title,
  description,
  openGraph: { type: "website", siteName: "Sillu", title, description, url: "/" },
  twitter: { card: "summary_large_image", title, description },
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
      className={`dark ${anekLatin.variable} ${plexMono.variable} ${notoSansSC.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: pickLanguage }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
