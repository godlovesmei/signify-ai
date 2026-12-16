import { describe, expect, it } from "vitest";
import modelManifest from "@/public/models/bisindo-words/manifest.json";
import referenceManifest from "@/public/models/bisindo-words/reference-manifest.json";
import {
  BISINDO_WORD_LABELS,
  DEFAULT_WORD_MODEL_VERSION,
  WORD_REFERENCE_VIDEO_VERSION,
  WORD_SLUG_MAP,
  categorizeBisindoWord,
  getWordReferenceVideoUrl,
  parseBisindoMode,
  resolveAlphabetLetter,
  resolveWordLabel,
  wordLabelToSlug,
} from "./wordCatalog";

describe("wordCatalog", () => {
  it("stays in exact parity with the temporal-v3-bigru model and reference manifests", () => {
    expect(DEFAULT_WORD_MODEL_VERSION).toBe("temporal-v3-bigru");
    expect(WORD_REFERENCE_VIDEO_VERSION).toBe(referenceManifest.modelVersion);
    expect(modelManifest.model_version).toBe(DEFAULT_WORD_MODEL_VERSION);
    expect(BISINDO_WORD_LABELS).toHaveLength(40);
    expect([...BISINDO_WORD_LABELS]).toEqual(modelManifest.labels);
    expect(referenceManifest.clipCount).toBe(40);
    expect(referenceManifest.items.map((item) => item.label)).toEqual(
      modelManifest.labels,
    );
  });

  it("maps every word label to a unique safe kebab-case slug", () => {
    const slugs = BISINDO_WORD_LABELS.map((label) => wordLabelToSlug(label));
    expect(slugs.every((slug) => slug !== null && /^[a-z0-9-]+$/.test(slug))).toBe(true);
    expect(new Set(slugs).size).toBe(40);
    expect(Object.keys(WORD_SLUG_MAP)).toHaveLength(40);
    expect(wordLabelToSlug("Terima Kasih")).toBe("terima-kasih");
    expect(wordLabelToSlug("../etc/passwd")).toBeNull();
  });

  it("builds Supabase Storage public video URLs strictly from the allow-list", () => {
    expect(
      getWordReferenceVideoUrl("Terima Kasih", {
        supabaseUrl: "https://demo.supabase.co/",
        mediaBaseUrl: "",
      }),
    ).toBe(
      "https://demo.supabase.co/storage/v1/object/public/word-reference-videos/temporal-v2/terima-kasih.mp4",
    );

    expect(
      getWordReferenceVideoUrl("Halo", {
        mediaBaseUrl: "/kata",
      }),
    ).toBe("/kata/halo.mp4");

    // Reject unknown label, traversal, and insecure non-local http origins.
    expect(
      getWordReferenceVideoUrl("../../secret", {
        supabaseUrl: "https://demo.supabase.co",
      }),
    ).toBeNull();
    expect(
      getWordReferenceVideoUrl("Halo", {
        supabaseUrl: "http://evil.example",
        mediaBaseUrl: "javascript:alert(1)",
      }),
    ).toBeNull();
    expect(
      getWordReferenceVideoUrl("Halo", {
        supabaseUrl: "",
        mediaBaseUrl: "//evil.example/videos",
      }),
    ).toBeNull();
    expect(
      getWordReferenceVideoUrl("Halo", {
        supabaseUrl: "https://demo.supabase.co",
        mediaBaseUrl: "",
        modelVersion: "../bad",
      }),
    ).toBeNull();
  });

  it("categorizes all 40 labels and resolves query parameters safely", () => {
    for (const label of BISINDO_WORD_LABELS) {
      expect(categorizeBisindoWord(label)).not.toBe("other");
    }
    expect(categorizeBisindoWord("UnknownWord")).toBe("other");

    expect(parseBisindoMode("words")).toBe("words");
    expect(parseBisindoMode("kata")).toBe("words");
    expect(parseBisindoMode("alphabet")).toBe("alphabet");
    expect(parseBisindoMode("invalid", "alphabet")).toBe("alphabet");

    expect(resolveWordLabel("  terima   kasih ")).toBe("Terima Kasih");
    expect(resolveWordLabel("<script>alert(1)</script>")).toBeNull();

    expect(resolveAlphabetLetter("m")).toBe("M");
    expect(resolveAlphabetLetter("AB")).toBeNull();
    expect(resolveAlphabetLetter("1")).toBeNull();
  });
});
