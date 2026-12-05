"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter, usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Contact,
  KeyRound,
  Bookmark,
  Search,
  Settings,
  Shield,
  Upload,
  LogOut,
  ChevronRight,
} from "lucide-react";
import { searchRecords } from "../lib/api-client/search";
import type { Profile } from "../types/api";
import { signOut } from "../lib/auth/form-actions";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarTrigger,
  useSidebar,
} from "./ui/sidebar";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme";
import { UserAvatar } from "./records";
import { CommandPalette } from "./command-palette";
const main = [
  ["Dashboard", "/", LayoutDashboard],
  ["Actors", "/actors", Users],
  ["Personas", "/personas", Contact],
  ["PGP keys", "/pgp-keys", KeyRound],
  ["Watchlist", "/watchlist", Bookmark],
  ["Search", "/search", Search],
] as const;
const admin = [
  ["Overview", "/admin", Shield],
  ["Import", "/admin/import", Upload],
] as const;
function ShellBody({
  profile,
  children,
  breadcrumb,
}: {
  profile: Profile;
  children: ReactNode;
  breadcrumb?: ReactNode;
}) {
  const path = usePathname(),
    { setOpenMobile } = useSidebar(),
    [palette, setPalette] = useState(false);
  useEffect(() => {
    document.documentElement.dataset.mac = String(
      /Mac|iPhone|iPad/.test(navigator.platform),
    );
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const router = useRouter();
  useEffect(() => {
    if (!profile.avatar_url) return;
    const interval = window.setInterval(() => router.refresh(), 240_000);
    const refresh = () => {
      if (!document.hidden) router.refresh();
    };
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, profile.avatar_url]);
  const active = (href: string) =>
    path === href ||
    (href !== "/" && href !== "/admin" && path.startsWith(href + "/"));
  const label =
    [...main, ...admin].reverse().find((x) => active(x[1]))?.[0] ??
    (path === "/settings" ? "Settings" : "Styleguide");
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-background focus:p-2"
      >
        Skip to content
      </a>
      <Sidebar collapsible="icon">
        <SidebarHeader className="h-14 justify-center border-b px-2.5">
          <Link
            href="/"
            aria-label="Intelosint dashboard"
            onClick={() => setOpenMobile(false)}
          >
            <Brand />
          </Link>
        </SidebarHeader>
        <SidebarContent>
          {[
            ["Workspace", main],
            ...(profile.is_admin ? [["Admin", admin] as const] : []),
          ].map((group) => {
            const [title, raw] = group;
            const items = raw as typeof main | typeof admin;
            return (
              <SidebarGroup key={String(title)}>
                <SidebarGroupLabel>{String(title)}</SidebarGroupLabel>
                <SidebarMenu>
                  {items.map(([name, href, Icon]) => (
                    <SidebarMenuItem key={href}>
                      <SidebarMenuButton
                        asChild
                        tooltip={name}
                        isActive={active(href)}
                      >
                        <Link
                          href={href}
                          aria-label={name}
                          aria-current={active(href) ? "page" : undefined}
                          onClick={() => setOpenMobile(false)}
                        >
                          <Icon />
                          <span>{name}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            );
          })}
        </SidebarContent>
        <SidebarFooter className="border-t">
          <div className="flex items-center gap-2">
            <UserAvatar username={profile.username} src={profile.avatar_url} />
            <span className="min-w-0 flex-1 truncate text-sm group-data-[collapsible=icon]:hidden">
              {profile.username}
            </span>
            {profile.is_admin && (
              <Badge
                variant="outline"
                className="group-data-[collapsible=icon]:hidden"
              >
                Admin
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col">
            <ThemeToggle />
            <Button size="icon-sm" variant="ghost" asChild>
              <Link
                href="/settings"
                aria-label="Settings"
                onClick={() => setOpenMobile(false)}
              >
                <Settings />
              </Link>
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Sign out"
              onClick={async () => {
                await signOut();
              }}
            >
              <LogOut />
            </Button>
          </div>
        </SidebarFooter>
      </Sidebar>
      <div className="min-w-0 flex-1">
        <header className="flex h-14 items-center gap-3 border-b px-3 sm:px-6">
          <SidebarTrigger />
          <span className="hidden text-sm text-muted-foreground sm:inline">
            Workspace
          </span>
          <ChevronRight className="hidden size-3 text-muted-foreground sm:block" />
          <span className="truncate text-sm">{breadcrumb ?? label}</span>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => setPalette(true)}
          >
            <Search />
            Search
            <kbd className="ml-3 font-mono text-xs text-muted-foreground">
              <span className="hidden [html[data-mac=true]_&]:inline">⌘K</span>
              <span className="[html[data-mac=true]_&]:hidden">Ctrl K</span>
            </kbd>
          </Button>
        </header>
        <main
          id="main"
          className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8"
        >
          {children}
        </main>
      </div>
      {palette && (
        <CommandPalette open onOpenChange={setPalette} search={searchRecords} />
      )}
    </>
  );
}
export function AppShell(props: Parameters<typeof ShellBody>[0]) {
  return (
    <SidebarProvider>
      <ShellBody {...props} />
    </SidebarProvider>
  );
}
