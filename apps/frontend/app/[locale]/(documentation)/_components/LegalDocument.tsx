import { useLocale, useTranslations } from "next-intl";
import { SUPPORT_EMAIL } from "@/i18n/config";
import { Link } from "@/i18n/navigation";

const linkStyle = "font-medium text-[var(--color-action)] underline underline-offset-4";

export default function LegalDocument({
  document,
  updated,
}: {
  document: "privacy" | "terms";
  updated: string;
}) {
  const locale = useLocale();
  const t = useTranslations(`docs.${document}`);
  const common = useTranslations("docs.legal");
  const sections = Object.keys(t.raw("sections"));
  const updatedLabel = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(updated));

  return (
    <main id="main-content" className="pt-32">
      <header className="border-b border-[var(--color-border)]">
        <div className="cohere-container pb-10 pt-6 md:pb-14">
          <h1 className="font-display text-5xl leading-tight tracking-tight sm:text-6xl">
            {t("title")}
          </h1>
          <p className="mt-4 max-w-[65ch] text-lg leading-relaxed text-[var(--color-text-secondary)]">
            {t("summaryBody")}
          </p>
          <p className="mt-5 text-sm text-[var(--color-text-secondary)]">
            {common("updated")} <time dateTime={updated}>{updatedLabel}</time>
          </p>
        </div>
      </header>

      <div className="cohere-container grid items-start gap-10 py-10 md:py-14 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-16">
        <nav aria-labelledby="legal-contents" className="lg:sticky lg:top-28">
          <h2 id="legal-contents" className="mb-3 font-semibold">{common("contents")}</h2>
          <ul className="grid gap-x-6 sm:grid-cols-2 lg:block">
            {sections.map((id) => (
              <li key={id}>
                <a href={`#${id}`} className="block py-2 text-sm leading-relaxed text-[var(--color-text-secondary)] hover:underline">
                  {t(`sections.${id}.title`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <article aria-label={t("title")} className="min-w-0 max-w-[68ch] space-y-8">
          {sections.map((id) => (
            <section key={id} id={id} className="scroll-mt-28 border-t border-[var(--color-border)] pt-5">
              <h2 className="text-2xl font-semibold leading-snug">{t(`sections.${id}.title`)}</h2>
              <p className="mt-3 leading-7 text-[var(--color-text-secondary)]">
                {t.rich(`sections.${id}.content`, {
                  supportEmail: SUPPORT_EMAIL,
                  email: (text) => <a href={`mailto:${SUPPORT_EMAIL}`} className={linkStyle}>{text}</a>,
                  privacy: (text) => <Link href="/privacy-policy" className={linkStyle}>{text}</Link>,
                  limitations: (text) => <Link href="/how-it-works" className={linkStyle}>{text}</Link>,
                  googlePolicy: (text) => <a href="https://developers.google.com/terms/api-services-user-data-policy" className={linkStyle}>{text}</a>,
                  connections: (text) => <a href="https://myaccount.google.com/connections" className={linkStyle}>{text}</a>,
                })}
              </p>
            </section>
          ))}
        </article>
      </div>
    </main>
  );
}
