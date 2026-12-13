"use client";

import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, CheckCircle2, Info, Sparkles } from "lucide-react";
import type { QualityTier } from "@/lib/dataset/assessmentTypes";
import type { Contribution } from "@/lib/dataset/types";

const QUALITY_STYLES: Record<QualityTier, { className: string; Icon: typeof CheckCircle2 }> = {
  high: {
    className: "border-emerald-600/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
    Icon: CheckCircle2,
  },
  acceptable: {
    className: "border-cohere-hairline bg-cohere-stone/70 text-cohere-ink",
    Icon: CheckCircle2,
  },
  challenging_usable: {
    className: "border-sky-600/35 bg-sky-500/10 text-sky-900 dark:text-sky-200",
    Icon: Sparkles,
  },
  needs_review: {
    className: "border-amber-600/40 bg-amber-500/15 text-amber-950 dark:text-amber-200",
    Icon: AlertTriangle,
  },
};

export function QualityTierBadge({ tier }: { tier?: QualityTier | null }) {
  const t = useTranslations("workspace.contributions");
  if (!tier || !(tier in QUALITY_STYLES)) return null;
  const { className, Icon } = QUALITY_STYLES[tier];
  return (
    <span
      className={
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium " +
        className
      }
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{t("assessment.qualityTier." + tier)}</span>
    </span>
  );
}

function ConditionChip({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-cohere-hairline bg-cohere-stone/60 px-2 py-0.5 text-xs">
      <span className="text-cohere-body-muted">{label}:</span>
      <span className="font-medium text-cohere-ink">{value}</span>
    </span>
  );
}

export default function ContributionAssessmentBadges({
  contribution,
}: {
  contribution: Contribution;
}) {
  const t = useTranslations("workspace.contributions");
  const locale = useLocale();
  const numFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const pctFmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });

  const server = contribution.server_media_metrics ?? null;
  const hasServerMetrics =
    contribution.frame_count != null ||
    contribution.frame_orientation != null ||
    server != null;
  const hasClientAssessment = contribution.client_assessment_status != null;

  if (!hasServerMetrics && !hasClientAssessment) return null;

  return (
    <section
      aria-label={t("assessment.sectionTitle")}
      className="space-y-3 rounded-sm border border-cohere-hairline bg-cohere-stone/30 p-3.5 text-xs"
    >
      {hasServerMetrics && (
        <div className="space-y-1.5">
          <p className="font-medium text-cohere-ink">{t("assessment.serverHeading")}</p>
          <div className="flex flex-wrap gap-1.5">
            {contribution.frame_orientation && (
              <ConditionChip
                label={t("assessment.frameOrientationLabel")}
                value={t("assessment.frameOrientation." + contribution.frame_orientation)}
              />
            )}
            {contribution.fps != null && (
              <ConditionChip
                label={t("assessment.fpsLabel")}
                value={`${numFmt.format(contribution.fps)} fps`}
              />
            )}
            {contribution.frame_count != null && (
              <ConditionChip
                label={t("assessment.framesLabel")}
                value={numFmt.format(contribution.frame_count)}
              />
            )}
            {typeof server?.frame_drop_ratio === "number" && (
              <ConditionChip
                label={t("assessment.frameDropLabel")}
                value={`${numFmt.format(server.frame_drop_ratio * 100)}%`}
              />
            )}
            {typeof server?.bitrate_kbps === "number" && (
              <ConditionChip
                label={t("assessment.bitrateLabel")}
                value={`${pctFmt.format(server.bitrate_kbps)} kbps`}
              />
            )}
          </div>
        </div>
      )}

      {hasClientAssessment && (
        <div className="space-y-1.5 border-t border-cohere-hairline pt-2.5 first:border-t-0 first:pt-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-cohere-ink">{t("assessment.clientHeading")}</p>
            <QualityTierBadge tier={contribution.quality_tier} />
          </div>

          {contribution.client_assessment_status === "unavailable" ? (
            <p className="flex items-center gap-1.5 text-cohere-body-muted">
              <Info aria-hidden="true" className="size-3.5 shrink-0" />
              <span>{t("assessment.unavailableNote")}</span>
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {contribution.distance_bucket && (
                <ConditionChip
                  label={t("assessment.distanceLabel")}
                  value={t("assessment.distance." + contribution.distance_bucket)}
                />
              )}
              {contribution.lighting_bucket && (
                <ConditionChip
                  label={t("assessment.lightingLabel")}
                  value={t("assessment.lighting." + contribution.lighting_bucket)}
                />
              )}
              {contribution.orientation_bucket && (
                <ConditionChip
                  label={t("assessment.orientationLabel")}
                  value={t("assessment.orientation." + contribution.orientation_bucket)}
                />
              )}
              {contribution.background_bucket && (
                <ConditionChip
                  label={t("assessment.backgroundLabel")}
                  value={t("assessment.background." + contribution.background_bucket)}
                />
              )}
              {contribution.device_category && (
                <ConditionChip
                  label={t("assessment.deviceLabel")}
                  value={t("assessment.device." + contribution.device_category)}
                />
              )}
              {typeof contribution.hand_visibility_ratio === "number" && (
                <ConditionChip
                  label={t("assessment.handVisibilityLabel")}
                  value={`${pctFmt.format(contribution.hand_visibility_ratio * 100)}%`}
                />
              )}
              {typeof contribution.shoulder_visibility_ratio === "number" && (
                <ConditionChip
                  label={t("assessment.shoulderVisibilityLabel")}
                  value={`${pctFmt.format(contribution.shoulder_visibility_ratio * 100)}%`}
                />
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
