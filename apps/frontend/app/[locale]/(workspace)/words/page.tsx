"use client";

import AuthGuard from "@/components/auth/AuthGuard";
import WordsPageContent from "./_content";

export default function WordsPage() {
  return (
    <AuthGuard>
      <WordsPageContent />
    </AuthGuard>
  );
}
