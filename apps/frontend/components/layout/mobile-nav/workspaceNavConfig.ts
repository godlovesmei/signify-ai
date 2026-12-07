import {
  BookOpen,
  Camera,
  FileVideo,
  History,
  Target,
  User,
  Video,
  type LucideIcon,
} from "lucide-react";
import { stripLocalePrefix } from "@/i18n/config";

export type WorkspaceNavKey = 'recognize' | 'practice' | 'history' | 'reference' | 'contributions' | 'collection' | 'profile';
export type WorkspaceNavIcon = 'recognize' | 'practice' | 'history' | 'reference' | 'contributions' | 'collection' | 'user';

export interface WorkspaceNavItem {
  key: WorkspaceNavKey;
  href: string;
  icon: WorkspaceNavIcon;
}

export const WORKSPACE_NAV_ICONS: Record<WorkspaceNavIcon, LucideIcon> = {
  recognize: Camera,
  practice: Target,
  history: History,
  reference: BookOpen,
  contributions: Video,
  collection: FileVideo,
  user: User,
};

export const WORKSPACE_NAV_ITEMS: readonly WorkspaceNavItem[] = [
  { key: 'recognize', href: '/recognize', icon: 'recognize' },
  { key: 'practice', href: '/practice', icon: 'practice' },
  { key: 'history', href: '/history', icon: 'history' },
  { key: 'reference', href: '/reference', icon: 'reference' },
  { key: 'contributions', href: '/contributions/new', icon: 'contributions' },
  { key: 'collection', href: '/contributions', icon: 'collection' },
  { key: 'profile', href: '/profile', icon: 'user' },
] as const;

export const MOBILE_PRIMARY_NAV_KEYS: readonly WorkspaceNavKey[] = [
  'recognize',
  'practice',
  'reference',
  'contributions',
] as const;

export const MOBILE_OVERFLOW_NAV_KEYS: readonly WorkspaceNavKey[] = [
  'collection',
  'history',
  'profile',
] as const;

export const MOBILE_PRIMARY_NAV_ITEMS: readonly WorkspaceNavItem[] =
  MOBILE_PRIMARY_NAV_KEYS.map((key) => WORKSPACE_NAV_ITEMS.find((item) => item.key === key)!);

export const MOBILE_OVERFLOW_NAV_ITEMS: readonly WorkspaceNavItem[] =
  MOBILE_OVERFLOW_NAV_KEYS.map((key) => WORKSPACE_NAV_ITEMS.find((item) => item.key === key)!);

function normalizePath(input: string): string {
  const value = input.trim();
  if (!value) return '/';

  let pathOnly = value;
  const protocolIndex = value.indexOf('://');
  if (protocolIndex !== -1) {
    try {
      pathOnly = new URL(value).pathname;
    } catch {
      pathOnly = value.slice(protocolIndex + 3);
      const slashIndex = pathOnly.indexOf('/');
      pathOnly = slashIndex === -1 ? '/' : pathOnly.slice(slashIndex);
    }
  }

  const withoutHash = pathOnly.split('#')[0] ?? '/';
  const withoutQuery = withoutHash.split('?')[0] ?? '/';
  const withLeadingSlash = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  const trimmedTrailing = withLeadingSlash.replace(/\/+$/, '');
  return stripLocalePrefix(trimmedTrailing || '/').pathname;
}

export function isWorkspaceNavActive(href: string, currentPath: string): boolean {
  const target = normalizePath(href);
  const current = normalizePath(currentPath);
  if (
    target === '/recognize' &&
    (current === '/translate' ||
      current.startsWith('/translate/') ||
      current === '/words' ||
      current.startsWith('/words/'))
  ) {
    return true;
  }
  if (target === '/contributions' && current === '/contributions/review') return false;
  if (target === '/contributions' && (current === '/contributions/new' || current.startsWith('/contributions/new/'))) return false;
  return current === target || current.startsWith(`${target}/`);
}

export function getActiveWorkspaceNavItem(pathname: string): WorkspaceNavItem | null {
  return WORKSPACE_NAV_ITEMS.find((item) => isWorkspaceNavActive(item.href, pathname)) ?? null;
}

export function isWorkspaceRoute(pathname: string): boolean {
  const path = normalizePath(pathname);
  return getActiveWorkspaceNavItem(pathname) !== null || path === "/contributions/review" || path === "/curator" || path.startsWith("/curator/") || path === "/admin/curators";
}
