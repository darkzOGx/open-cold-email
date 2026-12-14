"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Users, Compass, ShieldBan } from "lucide-react";

export function LeadTabs() {
  const path = usePathname();
  return (
    <nav className="subnav" aria-label="Lead tools">
      {(
        [
          ["/leads", "Contacts", Users],
          ["/leads/discovery", "Discovery", Compass],
          ["/leads/blocked", "Blocklist", ShieldBan],
        ] as const
      ).map(([href, label, Icon]) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
          <Icon size={15} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
