import {
  BookOpen,
  Camera,
  FileVideo,
  Hand,
  History,
  Target,
  User,
  Video,
  type LucideIcon,
} from "lucide-react";
import { stripLocalePrefix } from "@/i18n/config";

export type WorkspaceNavKey = 'translate' | 'words' | 'practice' | 'history' | 'reference' | 'contributions' | 'collection' | 'profile';
export type WorkspaceNavIcon = 'translate' | 'words' | 'practice' | 'history' | 'reference' | 'contributions' | 'collection' | 'user';

export interface WorkspaceNavItem {
  key: WorkspaceNavKey;
  href: string;
  icon: WorkspaceNavIcon;
}

export const WORKSPACE_NAV_ICONS: Record<WorkspaceNavIcon, LucideIcon> = {
  translate: Camera,
  words: Hand,
  practice: Target,
  history: History,
  reference: BookOpen,
  contributions: Video,
  collection: FileVideo,
  user: User,
};

export const WORKSPACE_NAV_ITEMS: readonly WorkspaceNavItem[] = [
  { key: 'translate', href: '/translate', icon: 'translate' },
  { key: 'words', href: '/words', icon: 'words' },
  { key: 'practice', href: '/practice', icon: 'practice' },
  { key: 'history', href: '/history', icon: 'history' },
  { key: 'reference', href: '/reference', icon: 'reference' },
  { key: 'contributions', href: '/contributions/new', icon: 'contributions' },
  { key: 'collection', href: '/contributions', icon: 'collection' },
  { key: 'profile', href: '/profile', icon: 'user' },
] as const;

export const MOBILE_PRIMARY_NAV_KEYS: readonly WorkspaceNavKey[] = [
  'translate',
  'words',
  'practice',
  'contributions',
] as const;

export const MOBILE_OVERFLOW_NAV_KEYS: readonly WorkspaceNavKey[] = [
  'collection',
  'history',
  'reference',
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
