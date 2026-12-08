import { redirect } from "@/i18n/navigation";
import type { Locale } from "@/i18n/config";

// Preserve old bookmarks inside the ordinary curator workspace.
export default async function LegacyDatasetPage({ params }: { params: Promise<{ locale: Locale }> }) {
  const { locale } = await params;
  redirect({ href: "/curator/dataset", locale });
}
