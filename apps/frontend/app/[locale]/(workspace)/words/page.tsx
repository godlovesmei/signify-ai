import { redirect } from "next/navigation";
import { localizePathname, type Locale } from "@/i18n/config";

const SAFE_CONTRIBUTION_ID = /^[a-zA-Z0-9_-]{1,80}$/;

export default async function WordsRedirectPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<{ contributed?: string | string[] }>;
}) {
  const { locale } = await params;
  const resolvedSearch = await searchParams;
  const rawContributed = Array.isArray(resolvedSearch.contributed)
    ? resolvedSearch.contributed[0]
    : resolvedSearch.contributed;

  const query = new URLSearchParams({ mode: "words" });
  if (rawContributed && SAFE_CONTRIBUTION_ID.test(rawContributed.trim())) {
    query.set("contributed", rawContributed.trim());
  }

  redirect(`${localizePathname("/recognize", locale)}?${query.toString()}`);
}
