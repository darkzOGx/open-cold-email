"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  LayoutDashboard,
  Inbox,
  Send,
  Settings2,
  Users,
  ChartNoAxesCombined,
  Mailbox,
  LogOut,
  CircleHelp,
  X,
} from "lucide-react";
import { Brand } from "./Brand";
import { useWorkspace } from "./LayoutWrapper";

export const links = [
  { label: "Overview", href: "/", icon: LayoutDashboard },
  { label: "Mailboxes", href: "/mailboxes", icon: Mailbox },
  { label: "Campaigns", href: "/campaigns", icon: Send },
  { label: "Leads", href: "/leads", icon: Users },
  { label: "Unibox", href: "/unibox", icon: Inbox },
  { label: "Analytics", href: "/analytics", icon: ChartNoAxesCombined },
  { label: "Settings", href: "/settings", icon: Settings2 },
];

export function Sidebar({ help, close, unread }: { help: () => void; close: () => void; unread: number }) {
  const path = usePathname();
  const { name, demo } = useWorkspace();
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();

  function item({ label, href, icon: Icon }: (typeof links)[number]) {
    const active = href === path || (href !== "/" && path.startsWith(href + "/"));
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className="nav-link"
        onClick={close}
        title={label}
      >
        <Icon size={18} strokeWidth={1.8} />
        <span>{label}</span>
        {href === "/unibox" && unread > 0 && (
          <b>
            {" "}
            {unread > 99 ? "99+" : unread}
            <span className="sr-only"> unread</span>
          </b>
        )}
      </Link>
    );
  }
  return (
    <aside className="sidebar">
      <div className="side-brand">
        <Link href="/" onClick={close} aria-label="Open Cold Email home">
          <Brand />
        </Link>
        <button className="round-control mobile-only" aria-label="Close navigation" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <nav aria-label="Main navigation">
        <div className="nav-group">
          <h2>Workspace</h2>
          {links.slice(0, -1).map(item)}
        </div>
        <div className="nav-landscape" aria-hidden="true" />
        <div className="nav-group nav-bottom">
          {item(links[links.length - 1])}
          <button className="nav-link" title="Help & shortcuts" aria-label="Help & shortcuts" onClick={help}>
            <CircleHelp size={18} strokeWidth={1.8} />
            <span>Help & shortcuts</span>
          </button>
        </div>
      </nav>
      <footer>
        <button className="profile" title={demo ? "About demo mode" : "Workspace help"} onClick={help}>
          <span>{initials}</span>
          <span>
            <strong>{name}</strong>
            <small>{demo ? "Demo workspace" : "Administrator"}</small>
          </span>
        </button>
        {!demo && (
          <button
            title="Sign out"
            aria-label="Sign out"
            className="round-control"
            onClick={async () => {
              await signOut({ redirect: false });
              location.replace("/login");
            }}
          >
            <LogOut size={17} />
          </button>
        )}
      </footer>
    </aside>
  );
}
