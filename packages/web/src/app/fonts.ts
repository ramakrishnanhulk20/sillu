import { Anek_Latin, IBM_Plex_Mono, Noto_Sans_SC } from "next/font/google";

// Anek's width axis gives the wide title and the normal text from one file.
export const anekLatin = Anek_Latin({
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
  variable: "--font-anek-latin",
});

export const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-plex-mono",
});

// Chinese glyphs arrive in small slices by character range, only for the characters a page uses.
export const notoSansSC = Noto_Sans_SC({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  display: "swap",
  preload: false,
  variable: "--font-noto-sc",
});
