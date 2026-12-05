"use client";
import { useTranslations } from "next-intl";
import ContributionRecorder from "@/components/features/dataset/ContributionRecorder";

export default function NewContributionContent() {
  const t = useTranslations("workspace.contributions");
  return <div className="dataset-page dataset-surface dataset-workflow w-full max-w-[84rem] px-4 py-3 md:px-5">
    <h1 className="sr-only">{t("newTitle")}</h1>
    <ContributionRecorder />
  </div>;
}
