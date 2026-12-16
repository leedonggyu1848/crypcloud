import { useRef } from "react";
import { motion } from "motion/react";
import {
  CircleUserRound,
  ChevronUp,
  Layers,
  LogOut,
  Menu,
  PanelLeft,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { useDisclosure } from "./useDisclosure";
import { VideoSettings } from "../media/VideoSettings";
import type { usePreferences } from "../media/preferences";
import type { sidebarProps } from "./viewProps";
import { useLayout } from "./library";
import { sections, trashSection } from "./sections";

type SidebarProps = ReturnType<typeof sidebarProps> & {
  admin: boolean;
  preferences: ReturnType<typeof usePreferences>;
};

export function Sidebar(state: SidebarProps) {
  const { compact, filter, nav, folder } = state;
  const { panelId, expanded, collapse, toggle } = useDisclosure();
  return (
    <aside>
      <h1>
        <button className="nav-toggle" title="저장소 메뉴" {...toggle}>
          {expanded ? <X /> : <Menu />}
        </button>
        <Layers />
        <span>CrypCloud</span>
        <button
          className="sidebar-toggle"
          title="사이드바 전환"
          aria-expanded={!compact}
          onClick={() => useLayout.setState({ compact: !compact })}
        >
          <PanelLeft />
        </button>
      </h1>
      <nav id={panelId} data-expanded={expanded} aria-label="저장소 메뉴">
        {sections.map((section) => {
          const { icon: Icon, title, id } = section;
          const current = id === filter.id;
          return (
            <button
              key={id}
              title={title}
              aria-label={title}
              aria-current={current ? "page" : undefined}
              className={current ? "active" : ""}
              onClick={() => {
                nav(id === trashSection.id ? "" : folder, section);
                if (expanded) collapse();
              }}
            >
              {current && (
                <motion.i
                  layoutId="active-section"
                  aria-hidden="true"
                  transition={{ duration: 0.2, ease: "easeOut" }}
                />
              )}
              <Icon />
              <span>{title}</span>
            </button>
          );
        })}
      </nav>
      <AccountMenu {...state} />
    </aside>
  );
}

function AccountMenu({
  admin,
  preferences,
  uploadQueue,
  busy,
  control,
  logout,
}: SidebarProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dismiss = {
    popoverTarget: "account-actions",
    popoverTargetAction: "hide",
  } as const;
  return (
    <>
      <button
        ref={trigger}
        className="account-trigger"
        title="계정 및 설정"
        aria-label="계정 및 설정"
        popoverTarget="account-actions"
      >
        <CircleUserRound />
        <span>계정 및 설정</span>
        <ChevronUp />
      </button>
      <section
        id="account-actions"
        className="account-actions"
        popover="auto"
        aria-label="계정 및 설정"
      >
        <button {...dismiss} onClick={() => preferences.setOpen(true)}>
          <Settings />
          동영상 설정
        </button>
        {admin && (
          <button
            {...dismiss}
            disabled={busy}
            title="관리 콘솔"
            onClick={() => {
              if (uploadQueue.hasJobs())
                window.open("#admin", "_blank", "noopener");
              else location.hash = "admin";
            }}
          >
            <ShieldCheck />
            관리 콘솔
          </button>
        )}
        <button
          {...dismiss}
          title="로그아웃"
          onClick={() => {
            control.current.abort();
            void logout().catch(() => location.reload());
          }}
        >
          <LogOut />
          로그아웃
        </button>
      </section>
      <VideoSettings
        {...preferences}
        restoreFocus={() => trigger.current?.focus({ preventScroll: true })}
      />
    </>
  );
}
