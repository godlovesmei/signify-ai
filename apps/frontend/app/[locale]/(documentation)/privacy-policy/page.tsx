import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import LegalDocument from "../_components/LegalDocument";
import { buildPageMetadata } from "@/i18n/metadata";
import type { Locale } from "@/i18n/config";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "seo" });

  return buildPageMetadata({
    locale,
    pathname: "/privacy-policy",
    title: t("pages.privacy.title"),
    description: t("pages.privacy.description"),
    keywords: t.raw("keywords") as string[],
    imageAlt: t("imageAlt"),
  });
}

export default function PrivacyPolicyPage() {
  return <LegalDocument document="privacy" updated="2026-12-12" />;
}
