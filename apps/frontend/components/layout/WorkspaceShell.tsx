"use client";

import { useState, useCallback, useEffect } from "react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "@/i18n/navigation";
import { toast } from "sonner";
import DatasetRoleNavigation from "./DatasetRoleNavigation";
import { datasetApi } from "@/lib/dataset/api";
import type { DatasetAccess } from "@/lib/dataset/types";
import AppSidebar from "@/components/layout/AppSidebar";
import type { SidebarUser } from "@/components/layout/AppSidebar";
import MobileBottomNav from "./mobile-nav/MobileBottomNav";
import SettingsDrawer from "./SettingsDrawer";
import { useTheme } from "@/hooks/useTheme";
import { useAccessibilityPrefs } from "@/hooks/useAccessibilityPrefs";
import {
  CameraPreferencesProvider,
  useCameraPreferences,
} from "@/components/providers/CameraPreferencesProvider";
import { getAccountProfile } from "@/lib/accountData";
import { localizePathname, type Locale } from "@/i18n/config";
import { createClient } from "@/utils/supabase/client";

const FALLBACK_WORKSPACE_EMAIL = "account@signify.ai";

/**
 * WorkspaceShell — full-viewport two-column layout.
 *
 * Mobile and tablet navigation lives in MobileBottomNav; desktop uses AppSidebar.
 */
export default function WorkspaceShell({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <CameraPreferencesProvider>
      <WorkspaceShellInner>{children}</WorkspaceShellInner>
    </CameraPreferencesProvider>
  );
}

function WorkspaceShellInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const locale = useLocale() as Locale;
  const t = useTranslations("auth.errors");
  const commonT = useTranslations("common");
  const [datasetAccess, setDatasetAccess] = useState<DatasetAccess | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { theme, setTheme } = useTheme();
  const fallbackWorkspaceUser: SidebarUser = {
    name: commonT("userAccount"),
    email: FALLBACK_WORKSPACE_EMAIL,
    avatarUrl: null,
  };
  const [user, setUser] = useState<SidebarUser>(fallbackWorkspaceUser);
  const activeUser =
    user.email === FALLBACK_WORKSPACE_EMAIL ? fallbackWorkspaceUser : user;

  const handleLogout = useCallback(() => {
    void createClient()
      .auth.signOut()
      .then(({ error }) => {
        if (error) throw error;
        window.location.href = localizePathname("/", locale);
      })
      .catch(() => toast.error(t("signOut")));
  }, [locale, t]);

  useEffect(() => {
    let active = true;
    void getAccountProfile()
      .then((profile) => {
        if (!active || !profile) return;
        setUser({
          name: profile.displayName,
          email: profile.email,
          avatarUrl: profile.avatarUrl,
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refreshAccess = () => {
      void datasetApi.access(controller.signal).then(value => { if (!controller.signal.aborted) setDatasetAccess(value); })
        .catch(() => { if (!controller.signal.aborted) setDatasetAccess(null); });
    };
    refreshAccess();
    window.addEventListener("focus", refreshAccess);
    return () => { controller.abort(); window.removeEventListener("focus", refreshAccess); };
  }, []);

  const {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    isMirrored,
    toggleMirrored,
  } = useCameraPreferences();
  const prefs = useAccessibilityPrefs();

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-cohere-canvas text-cohere-ink antialiased">
      <a
        href="#workspace-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[120] focus:rounded-sm focus:bg-cohere-primary focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-white"
      >
        {commonT("skipToContent")}
      </a>
      {/* Sidebar: desktop only. Mobile/tablet use the bottom nav. */}
      <AppSidebar
        pathname={pathname}
        onSettingsClick={() => setSettingsOpen(true)}
        onLogout={handleLogout}
        user={activeUser}
        datasetAccess={datasetAccess}
      />

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <main
          id="workspace-main"
          className="min-h-0 flex-1 min-w-0 overflow-auto bg-cohere-canvas"
        >
          {(datasetAccess?.is_admin || datasetAccess?.is_curator) && <div className="px-4 py-3 lg:hidden"><DatasetRoleNavigation access={datasetAccess} pathname={pathname} /></div>}
          {children}
        </main>
      </div>

      {/* Mobile bottom nav (renders only on workspace routes) */}
      <MobileBottomNav onSettingsClick={() => setSettingsOpen(true)} />

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        onThemeChange={setTheme}
        devices={devices}
        selectedDeviceId={selectedDeviceId}
        onDeviceChange={setSelectedDeviceId}
        isMirrored={isMirrored}
        onMirrorToggle={toggleMirrored}
        highContrast={prefs.highContrast}
        onHighContrastToggle={() => prefs.setHighContrast(!prefs.highContrast)}
        textScale={prefs.textScale}
        onTextScaleChange={prefs.setTextScale}
        ttsSpeed={prefs.ttsSpeed}
        onTtsSpeedChange={prefs.setTtsSpeed}
        ttsVolume={prefs.ttsVolume}
        onTtsVolumeChange={prefs.setTtsVolume}
        user={user}
        onLogout={handleLogout}
      />
    </div>
  );
}
