import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet } from "react-router";
import type { Permission } from "@server/types";
import { Button } from "@shared/ui/Button";
import { classnames } from "@shared/ui/controls";
import { CloseIcon, MenuIcon } from "@shared/ui/icons";
import { RoleTag } from "@features/auth/components/RoleTag";
import { OfflineNotice } from "@features/offline/components/OfflineNotice";
import { useRemoteControlContext } from "../providers/RemoteControlContext";
import styles from "./AppShell.module.scss";

const STATUS_LABEL: Record<string, string> = {
  live: "streaming",
  connecting: "connecting",
  reconnecting: "reconnecting",
  offline: "offline",
  "needs-account": "signed out",
};

interface NavItem {
  to: string;
  label: string;
  permission: Permission;
  end?: boolean;
}

const NAV: NavItem[] = [
  { to: "/", label: "Dashboard", permission: "services:view", end: true },
  { to: "/monitor", label: "Monitor", permission: "metrics:view" },
  { to: "/users", label: "Accounts", permission: "users:manage" },
  { to: "/settings", label: "Settings", permission: "update:view" },
];

function statusLabel(rc: ReturnType<typeof useRemoteControlContext>): string {
  return STATUS_LABEL[rc.status] ?? rc.status;
}

/**
 * Offline the client holds no permissions, so the nav cannot be filtered by them. It shows every
 * destination instead - each one renders its own empty state, which is more honest than a menu that
 * looks like the account lost its rights.
 */
function visibleNav(rc: ReturnType<typeof useRemoteControlContext>): NavItem[] {
  return rc.stale ? NAV : NAV.filter((item) => rc.can(item.permission));
}

export function AppShell() {
  const rc = useRemoteControlContext();
  const account = rc.session?.user ?? null;
  const [menuOpen, setMenuOpen] = useState(false);
  const items = visibleNav(rc);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const menuCloseRef = useRef<HTMLButtonElement>(null);
  const topbarRef = useRef<HTMLElement | null>(null);

  /* The sticky headers of details/edit pages pin under this bar; its height changes when
     the nav wraps on narrow screens, so it is measured rather than hardcoded. */
  useEffect(() => {
    const topbar = topbarRef.current;
    if (topbar === null) {
      return;
    }
    const publish = (): void => {
      document.documentElement.style.setProperty("--app-topbar-h", `${topbar.offsetHeight}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuToggleRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";
    menuCloseRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      root.style.overflow = previousOverflow;
    };
  }, [menuOpen]);

  return (
    <div className={styles.shell}>
      <header ref={topbarRef} className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true">
            RC
          </span>
          <div className={styles.brandText}>
            <span className={styles.brandName}>RemoteControl</span>
            <span className={styles.brandSub}>service console</span>
          </div>
        </div>

        <nav className={styles.nav}>
          {items.map((item) => (
            <NavLink
              key={item.to}
              className={({ isActive }) => classnames(styles.navLink, isActive && styles.navActive)}
              to={item.to}
              end={item.end}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className={styles.topbarRight}>
          <span className={classnames(styles.link, styles["link-" + rc.status])}>
            <span className={styles.dot} />
            <span className={styles.linkLabel}>{statusLabel(rc)}</span>
          </span>
          {account !== null ? (
            <span className={styles.account} title={"signed in as " + account.login}>
              <span className={styles.accountLogin}>{account.login}</span>
              <RoleTag role={account.role} />
            </span>
          ) : null}
          <Button className={styles.signOutDesktop} onClick={() => void rc.signOut()}>
            sign out
          </Button>
          <Button
            variant="icon"
            className={styles.menuToggle}
            ref={menuToggleRef}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label="menu"
            glyph={menuOpen ? <CloseIcon /> : <MenuIcon />}
            onClick={() => setMenuOpen((open) => !open)}
          />
        </div>
      </header>

      <div
        className={classnames(styles.menuBackdrop, menuOpen && styles.menuOpen)}
        aria-hidden="true"
        onClick={() => setMenuOpen(false)}
      />

      <div
        id="mobile-menu"
        role="dialog"
        aria-modal="true"
        aria-label="menu"
        aria-hidden={!menuOpen}
        className={classnames(styles.mobileMenu, menuOpen && styles.menuOpen)}
      >
        <div className={styles.menuHeader}>
          <span className={styles.menuTitle}>Menu</span>
          <Button
            variant="icon"
            ref={menuCloseRef}
            className={styles.menuClose}
            aria-label="close menu"
            glyph={<CloseIcon />}
            onClick={() => {
              setMenuOpen(false);
              menuToggleRef.current?.focus();
            }}
          />
        </div>
        <nav className={styles.mobileNav}>
          {items.map((item) => (
            <NavLink
              key={item.to}
              className={({ isActive }) => classnames(styles.navLink, isActive && styles.navActive)}
              to={item.to}
              end={item.end}
              onClick={() => setMenuOpen(false)}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className={styles.menuFooter}>
          {account !== null ? (
            <span className={styles.account} title={"signed in as " + account.login}>
              <span className={styles.accountLogin}>{account.login}</span>
              <RoleTag role={account.role} />
            </span>
          ) : null}
          <Button
            className={styles.signOut}
            onClick={() => {
              setMenuOpen(false);
              void rc.signOut();
            }}
          >
            Sign Out
          </Button>
        </div>
      </div>

      {rc.stale ? (
        <OfflineNotice />
      ) : rc.error !== null ? (
        <div className={styles.banner}>
          <span>{rc.error}</span>
          <Button onClick={rc.reconnect}>retry</Button>
        </div>
      ) : null}

      <Outlet />
    </div>
  );
}
