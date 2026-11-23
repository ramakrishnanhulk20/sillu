import { Grain } from "@/components/Grain";

// Holds the address until the first screen is approved on /lab and moves here.
export default function Home() {
  return (
    <>
      <Grain />
      <main className="flex min-h-svh flex-col items-center justify-center gap-3 bg-ink">
        <h1 className="hero-title" style={{ fontSize: "clamp(4rem, 12vw, 9rem)" }}>
          Sillu
        </h1>
        <p className="hero-tamil-word" lang="ta">
          சில்லு
        </p>
      </main>
    </>
  );
}
