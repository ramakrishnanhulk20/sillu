import { Anek_Latin, Anek_Tamil, IBM_Plex_Mono, Noto_Sans_SC } from "next/font/google";

// Anek is one family drawn for India's scripts, so the name is set in Latin and in Tamil from the
// same hand. Its width axis gives the wide title and the normal text from one file.
export const anekLatin = Anek_Latin({
  subsets: ["latin"],
  axes: ["wdth"],
  display: "swap",
  variable: "--font-anek-latin",
});

export const anekTamil = Anek_Tamil({
  subsets: ["tamil"],
  display: "swap",
  variable: "--font-anek-tamil",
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
