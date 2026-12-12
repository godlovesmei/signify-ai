import type { Metadata } from "next";
import WordEvalLabContent from "./_content";

export const metadata: Metadata = {
  title: "Lab Uji AI Kamera Live · Signify AI",
  description:
    "Pengujian kamera langsung terpandu untuk OOD (U-01), gerakan terpotong (U-02), oklusi (U-03), pemeraga baru, dan stream kontinu 40 kata BISINDO.",
};

export default function WordEvalLabPage() {
  return <WordEvalLabContent />;
}
