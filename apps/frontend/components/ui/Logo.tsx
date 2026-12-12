import { Link } from "@/i18n/navigation";
import Image from 'next/image';
import { useTranslations } from "next-intl";

/**
 * Logo — Not explicitly defined as a component in DESIGN.md.
 * Aligned to documented tokens:
 *   - font-display (CohereText) for wordmark — DESIGN.md display font
 *   - font-weight: 400 — DESIGN.md: display type is always weight 400
 *   - letter-spacing: 0 — DESIGN.md: feature-heading and body use tracking 0
 *   - sizing via sizeMap: sm=28, md=34, lg=40 — within DESIGN.md spacing system
 */

type LogoSize = 'sm' | 'md' | 'lg';

interface LogoProps {
  href?: string | false;
  size?: LogoSize;
  showWordmark?: boolean;
  priority?: boolean;
  className?: string;
  ariaLabel?: string;
  title?: string;
  onClick?: () => void;
}

const sizeMap: Record<LogoSize, number> = {
  sm: 32,
  md: 48,
  lg: 48,
};

function LogoContent({
  size = 'md',
  showWordmark = true,
  priority = false,
}: Pick<LogoProps, 'size' | 'showWordmark' | 'priority'>) {
  const t = useTranslations("common");
  const iconWidth = sizeMap[size];

  return (
    <span className="flex items-center gap-2">
      <span className="relative flex shrink-0 items-center justify-center">
        {/* Light mode logo */}
        <Image
          src="/nobackground-logo.png"
          alt={t("logoAlt")}
          width={iconWidth}
          height={Math.round((iconWidth * 182) / 135)}
          style={{ width: iconWidth, height: 'auto' }}
          className="block shrink-0 dark:hidden object-contain"
          priority={priority}
          loading="eager"
        />
        {/* Dark mode logo */}
        <Image
          src="/nobackground-logoo.png"
          alt={t("logoAlt")}
          width={iconWidth}
          height={Math.round((iconWidth * 157) / 124)}
          style={{ width: iconWidth, height: 'auto' }}
          className="hidden shrink-0 dark:block object-contain"
          priority={priority}
          loading="eager"
        />
      </span>

      {showWordmark && (
        <span
          translate="no"
          className="font-display font-normal tracking-normal text-current leading-none"
          style={{ fontSize: size === 'lg' ? '1.75rem' : size === 'md' ? '1.5rem' : '1.25rem' }}
        >
          Signify<span className="brand-ai-gradient">AI</span>
        </span>
      )}
    </span>
  );
}

export function Logo({
  href = '/',
  size = 'md',
  showWordmark = true,
  priority = false,
  className = '',
  ariaLabel,
  title,
  onClick,
}: LogoProps) {
  const content = <LogoContent size={size} showWordmark={showWordmark} priority={priority} />;

  if (href === false) {
    return <div className={`group inline-flex ${className}`}>{content}</div>;
  }

  return (
    <Link
      href={href}
      aria-label={ariaLabel}
      title={title}
      onClick={onClick}
      className={`group inline-flex rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus ${className}`}
    >
      {content}
    </Link>
  );
}
