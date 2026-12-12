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
    pathname: "/terms-condition",
    title: t("pages.terms.title"),
    description: t("pages.terms.description"),
    keywords: t.raw("keywords") as string[],
    imageAlt: t("imageAlt"),
  });
}

export default function TermsConditionPage() {
  return <LegalDocument document="terms" updated="2026-12-12" />;
}
