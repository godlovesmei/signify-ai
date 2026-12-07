"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";
import { ChevronRight, Home, Menu, Settings } from "lucide-react";
import { Link, usePathname } from "@/i18n/navigation";
import { Logo } from "@/components/ui/Logo";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import MobileNavItem, { MobileNavActionItem } from "./MobileNavItem";
import {
  getActiveWorkspaceNavItem,
  isWorkspaceRoute,
  MOBILE_OVERFLOW_NAV_ITEMS,
  MOBILE_PRIMARY_NAV_ITEMS,
  WORKSPACE_NAV_ICONS,
} from "./workspaceNavConfig";

interface MobileBottomNavProps {
  onSettingsClick: () => void;
  reserveSpace?: boolean;
}

const BOTTOM_NAV_HEIGHT_PX = 64;
const BOTTOM_NAV_OFFSET_VALUE = `calc(${BOTTOM_NAV_HEIGHT_PX}px + env(safe-area-inset-bottom, 0px))`;

export default function MobileBottomNav({
  onSettingsClick,
  reserveSpace = true,
}: MobileBottomNavProps) {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  const [moreOpen, setMoreOpen] = useState(false);
  const t = useTranslations("navigation.aria");
  const navT = useTranslations("navigation.workspace");
  const commonT = useTranslations("common");

  const activeItem = getActiveWorkspaceNavItem(pathname);
  const isWorkspace = isWorkspaceRoute(pathname);
  const isOverflowActive = Boolean(
    activeItem &&
      MOBILE_OVERFLOW_NAV_ITEMS.some((item) => item.key === activeItem.key),
  );

  useEffect(() => {
    if (!isWorkspace) return;
    const root = document.documentElement;
    const media = window.matchMedia("(max-width: 1023px)");
    const syncOffset = () => {
      root.style.setProperty(
        "--workspace-mobile-nav-offset",
        media.matches ? BOTTOM_NAV_OFFSET_VALUE : "0px",
      );
    };

    syncOffset();
    media.addEventListener("change", syncOffset);

    return () => {
      media.removeEventListener("change", syncOffset);
      root.style.setProperty("--workspace-mobile-nav-offset", "0px");
    };
  }, [isWorkspace]);

  if (!isWorkspace) return null;

  return (
    <>
      {/* Space reservation: mobile bottom nav only */}
      {reserveSpace && (
        <div
          aria-hidden="true"
          className="lg:hidden"
          style={{ height: BOTTOM_NAV_OFFSET_VALUE }}
        />
      )}

      {/* Mobile and tablet use the 5-slot bottom nav + More sheet; desktop uses the sidebar. */}
      <motion.nav
        aria-label={t("workspace")}
        className="fixed inset-x-0 bottom-0 z-40 lg:hidden"
        initial={reduceMotion ? undefined : { y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={
          reduceMotion
            ? { duration: 0 }
            : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
        }
      >
        <div className="border-t border-cohere-hairline bg-cohere-canvas pb-[env(safe-area-inset-bottom,0px)] pt-1">
          <ul className="grid grid-cols-5 gap-1 px-1.5 sm:px-2">
            {MOBILE_PRIMARY_NAV_ITEMS.map((item) => (
              <MobileNavItem
                key={item.key}
                item={item}
                isActive={item.key === activeItem?.key}
                reduceMotion={reduceMotion}
              />
            ))}
            <MobileNavActionItem
              label={navT("more")}
              icon={Menu}
              isActive={isOverflowActive}
              ariaExpanded={moreOpen}
              reduceMotion={reduceMotion}
              onClick={() => setMoreOpen(true)}
            />
          </ul>
        </div>
      </motion.nav>

      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent
          className="top-auto bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] translate-y-0 w-[calc(100vw-1.5rem)] max-w-md overscroll-contain rounded-md border border-cohere-hairline bg-cohere-canvas p-0 text-cohere-ink shadow-none"
          aria-label={t("moreMenu")}
        >
          <DialogHeader className="border-b border-cohere-hairline px-5 py-4 pr-12 text-left">
            <div className="flex items-center justify-between gap-3">
              <Logo
                href="/"
                size="sm"
                ariaLabel={t("home")}
                title={t("home")}
                onClick={() => setMoreOpen(false)}
              />
              <DialogTitle className="text-mono-label text-[11px] font-medium text-cohere-slate">
                {navT("more")}
              </DialogTitle>
            </div>
            <DialogDescription className="sr-only">
              {t("moreMenu")}
            </DialogDescription>
          </DialogHeader>
          <div className="p-2">
            <ul className="space-y-1">
              {MOBILE_OVERFLOW_NAV_ITEMS.map((item) => {
                const Icon = WORKSPACE_NAV_ICONS[item.icon];
                const active = item.key === activeItem?.key;
                const label = navT(item.key);
                return (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        "flex min-h-11 items-center gap-3 rounded-sm px-3 py-2.5 text-sm font-medium transition-colors",
                        active
                          ? "bg-cohere-primary text-white dark:bg-cohere-ink dark:text-cohere-canvas"
                          : "text-cohere-ink hover:bg-cohere-stone",
                      )}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      <ChevronRight className="size-4 opacity-50" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="my-2 h-px bg-cohere-hairline" />
            <Link
              href="/"
              onClick={() => setMoreOpen(false)}
              className="flex min-h-11 w-full items-center gap-3 rounded-sm px-3 py-2.5 text-sm font-medium text-cohere-ink transition-colors hover:bg-cohere-stone"
            >
              <Home className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-left">{navT("landingHome")}</span>
              <ChevronRight className="size-4 opacity-50" aria-hidden="true" />
            </Link>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => {
                setMoreOpen(false);
                onSettingsClick();
              }}
              className="flex min-h-11 w-full items-center gap-3 rounded-sm px-3 py-2.5 text-sm font-medium text-cohere-ink transition-colors hover:bg-cohere-stone"
            >
              <Settings className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-left">{commonT("settings")}</span>
              <ChevronRight className="size-4 opacity-50" aria-hidden="true" />
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
