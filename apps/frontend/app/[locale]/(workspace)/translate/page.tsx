import { redirect } from "next/navigation";
import { localizePathname, type Locale } from "@/i18n/config";

export default async function TranslateRedirectPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  redirect(localizePathname("/recognize", locale));
}
