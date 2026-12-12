"use client";

import { useState, type FormEvent } from "react";
import { SUPPORT_EMAIL } from "@/i18n/config";
import { Link } from "@/i18n/navigation";
import {
  ArrowRight,
  Linkedin,
  Mail,
  MessageCircle,
  X,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { Logo } from "@/components/ui/Logo";

const socialLinks: Array<
  | { kind: "static"; label: string; href: string; icon: LucideIcon }
  | { kind: "localized"; labelKey: "community"; href: string; icon: LucideIcon }
> = [
  { kind: "static", label: "LinkedIn", href: "https://www.linkedin.com", icon: Linkedin },
  { kind: "localized", labelKey: "community", href: "/research", icon: MessageCircle },
  { kind: "static", label: "X", href: "https://x.com", icon: X },
  { kind: "static", label: "Email", href: `mailto:${SUPPORT_EMAIL}`, icon: Mail },
];

export default function Footer() {
  const locale = useLocale();
  const navT = useTranslations("navigation");
  const linkT = useTranslations("navigation.footer.links");
  const socialT = useTranslations("navigation.footer.social");
  const [email, setEmail] = useState("");
  const [subscribeNotice, setSubscribeNotice] = useState<string | null>(null);
  const [cookieNoticeVisible, setCookieNoticeVisible] = useState(false);

  const handleSubscribe = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setSubscribeNotice(
        locale === "en"
          ? "Enter an email address to receive product updates."
          : "Masukkan alamat email terlebih dahulu untuk menerima pembaruan.",
      );
      return;
    }
    setEmail("");
    setSubscribeNotice(
      locale === "en"
        ? "Thank you — update notifications are currently announced via the Research page."
        : "Terima kasih — kabar pembaruan SignifyAI saat ini diumumkan melalui halaman Riset.",
    );
  };

  const footerGroups = [
    {
      heading: navT("footer.groups.products"),
      withArrow: true,
      links: [
        { label: navT("workspace.recognize"), href: "/recognize" },
        { label: navT("workspace.practice"), href: "/practice" },
        { label: navT("workspace.reference"), href: "/reference" },
        { label: linkT("gestureLibrary"), href: "/reference" },
        { label: linkT("learningPath"), href: "/practice" },
        { label: navT("workspace.history"), href: "/history" },
        { label: navT("workspace.profile"), href: "/profile" },
      ],
    },
    {
      heading: navT("footer.groups.solutions"),
      withArrow: true,
      links: [
        { label: linkT("education"), href: "/how-it-works" },
        { label: linkT("accessibility"), href: "/how-it-works" },
        { label: linkT("publicServices"), href: "/research" },
        { label: linkT("communityLearning"), href: "/practice" },
        { label: linkT("researchTeams"), href: "/research" },
        { label: linkT("browserDeployment"), href: "/how-it-works" },
        { label: linkT("localFirstAi"), href: "/research" },
        { label: linkT("signLanguageDataset"), href: "/research" },
      ],
    },
    {
      heading: navT("footer.groups.resources"),
      links: [
        { label: linkT("blog"), href: "/research" },
        { label: navT("public.research"), href: "/research" },
        { label: linkT("documentation"), href: "/how-it-works" },
        { label: linkT("releaseNotes"), href: "/research" },
        { label: linkT("modelOverview"), href: "/how-it-works" },
        { label: linkT("bisindoGuide"), href: "/reference" },
        { label: linkT("accessibilityNotes"), href: "/terms-condition" },
        { label: linkT("developerPreview"), href: "/research" },
      ],
    },
    {
      heading: navT("footer.groups.company"),
      links: [
        { label: linkT("about"), href: "/how-it-works" },
        { label: navT("public.research"), href: "/research" },
        { label: linkT("security"), href: "/terms-condition" },
        { label: linkT("trustCenter"), href: "/terms-condition" },
        { label: linkT("legalCenter"), href: "/terms-condition" },
        { label: linkT("contact"), href: `mailto:${SUPPORT_EMAIL}` },
      ],
    },
  ];

  return (
    <footer className="relative overflow-hidden bg-[#111116] text-white">
      <div className="cohere-container flex min-h-[680px] flex-col justify-between py-14 md:py-20">
        <div className="grid gap-14 lg:grid-cols-[0.95fr_2.45fr] lg:gap-24">
          <section className="max-w-[430px]">
            <Logo size="lg" className="text-white" />

            <div className="mt-10">
              <p className="text-[18px] font-medium tracking-[-0.02em] text-[#ff8b82]">
                {navT("footer.tagline")}
              </p>

              <h2 className="mt-2 max-w-sm text-[24px] font-semibold leading-[1.15] tracking-[-0.035em] text-white md:text-[28px]">
                {navT("footer.title")}
              </h2>

              <p className="mt-5 max-w-[380px] text-[14px] leading-[1.55] text-white/75">
                {navT("footer.description")}
              </p>

              <form className="mt-12 max-w-[430px]" onSubmit={handleSubscribe} noValidate>
                <label htmlFor="footer-email" className="sr-only">
                  {navT("footer.emailLabel")}
                </label>

                <div className="group flex items-center border-b border-white/65 pb-2 transition-colors duration-300 focus-within:border-white hover:border-white">
                  <input
                    id="footer-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    spellCheck={false}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder={navT("footer.emailPlaceholder")}
                    className="min-h-11 min-w-0 flex-1 rounded-xs bg-transparent text-[16px] font-medium text-white placeholder:text-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                  />

                  <button
                    type="submit"
                    aria-label={navT("footer.subscribe")}
                    className="ml-3 flex size-11 shrink-0 items-center justify-center rounded-xs text-white/75 transition-[transform,color] duration-300 group-hover:translate-x-1 group-hover:text-white"
                  >
                    <ArrowRight className="size-5" aria-hidden="true" />
                  </button>
                </div>
                {subscribeNotice ? (
                  <p role="status" aria-live="polite" className="mt-3 text-[13px] text-white/80">
                    {subscribeNotice}
                  </p>
                ) : null}
              </form>
            </div>
          </section>

          <nav
            aria-label={navT("aria.footer")}
            className="grid gap-10 sm:grid-cols-2 xl:grid-cols-4"
          >
            {footerGroups.map((group) => (
              <section key={group.heading}>
                <h3 className="flex items-center gap-1 text-[20px] font-semibold leading-none tracking-[-0.035em] text-white">
                  {group.heading}
                  {group.withArrow ? (
                    <ArrowRight aria-hidden="true" className="mt-0.5 size-4 transition-transform duration-300 group-hover:translate-x-1" />
                  ) : null}
                </h3>

                <ul className="mt-9 space-y-3">
                  {group.links.map((link) => (
                    <li key={`${group.heading}-${link.label}`}>
                      <Link
                        href={link.href}
                        className="group inline-flex min-h-9 items-center text-[16px] font-medium leading-none tracking-[-0.025em] text-white/85 transition-colors duration-300 hover:text-white"
                      >
                        <span className="relative">
                          {link.label}
                          <span className="absolute -bottom-1 left-0 h-px w-full origin-left scale-x-0 bg-white/70 transition-transform duration-300 group-hover:scale-x-100" />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </nav>
        </div>

        <div className="mt-24 flex flex-col gap-8 md:mt-28 lg:mt-36">
          <div className="flex items-center justify-end gap-2">
            {socialLinks.map((item) => {
              const Icon = item.icon;
              const label =
                item.kind === "localized" ? socialT(item.labelKey) : item.label;

              return (
                <Link
                  key={label}
                  href={item.href}
                  aria-label={label}
                  className="flex size-11 items-center justify-center rounded-full text-white/85 transition-[transform,color] duration-300 hover:-translate-y-0.5 hover:text-white"
                >
                  <Icon className="size-[18px]" aria-hidden="true" />
                </Link>
              );
            })}
          </div>

          <div className="flex flex-col gap-4 text-[13px] font-medium text-white/75 md:flex-row md:items-center md:justify-end md:gap-8">
            <p>
              <span translate="no">SignifyAI</span> © 2026
            </p>

            <Link href="/privacy-policy" className="inline-flex min-h-11 items-center transition-colors hover:text-white md:min-h-0">
              {navT("footer.privacy")}
            </Link>

            <Link href="/terms-condition" className="inline-flex min-h-11 items-center transition-colors hover:text-white md:min-h-0">
              {navT("footer.terms")}
            </Link>

            <button
              type="button"
              aria-expanded={cookieNoticeVisible}
              onClick={() => setCookieNoticeVisible((prev) => !prev)}
              className="inline-flex min-h-11 items-center text-left transition-colors hover:text-white md:min-h-0"
            >
              {navT("footer.cookies")}
            </button>

            <LanguageSwitcher variant="footer" />
          </div>
          {cookieNoticeVisible ? (
            <p role="status" aria-live="polite" className="text-right text-[12px] text-white/75">
              {locale === "en"
                ? "SignifyAI uses only essential authentication and local theme preference cookies; no third-party advertising cookies are set."
                : "SignifyAI hanya menggunakan cookie esensial untuk autentikasi dan preferensi tema lokal; tidak ada cookie iklan pihak ketiga."}
            </p>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
