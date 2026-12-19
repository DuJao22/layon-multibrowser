import { Bot, Globe, ScrollText, SlidersHorizontal, X } from 'lucide-react';
import type { NavSection } from '../types/browser';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeCount: number;
  maxSessions: number | null;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: typeof Globe;
}> = [
  { id: 'central', label: 'Central de navegadores', icon: Globe },
  { id: 'controles', label: 'Controles', icon: SlidersHorizontal },
  { id: 'agente', label: 'Agente de IA', icon: Bot },
  { id: 'logs', label: 'Logs de eventos', icon: ScrollText },
];

function BrandMark() {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#5ea8ff]/35 bg-[#1a2947] text-[#5ea8ff]">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="3"
            y="4"
            width="13"
            height="10"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <rect
            x="8"
            y="10"
            width="13"
            height="10"
            rx="2"
            fill="#0e1626"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path d="M10.5 13.5H18.5" stroke="#3ddc84" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>
      <div className="min-w-0">
        <p className="truncate text-[15px] font-bold tracking-tight text-white">
          Layon MultiBrowser
        </p>
        <p className="truncate text-xs font-medium text-[#7f96bf]">
          MultiBrowser Cloud
        </p>
      </div>
    </div>
  );
}

function SidebarContent({
  activeSection,
  onSelectSection,
  onCloseMobile,
  activeCount,
  maxSessions,
  showCloseButton,
}: SidebarProps & { showCloseButton?: boolean }) {
  return (
    <div className="flex h-full flex-col justify-between bg-[#0e1626] p-5">
      <div>
        <div className="flex items-center justify-between gap-2 pb-6">
          <BrandMark />
          {showCloseButton ? (
            <button
              type="button"
              onClick={onCloseMobile}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#24385f] text-[#b3c2dd] transition-colors hover:bg-[#1a2947] hover:text-white"
              aria-label="Fechar menu"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          ) : null}
        </div>

        <nav aria-label="Navegação principal" className="space-y-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  onCloseMobile();
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition-colors duration-150 ${
                  isActive
                    ? 'border border-[#5ea8ff]/35 bg-[#1a2947] text-white'
                    : 'border border-transparent text-[#9fb2d3] hover:bg-[#131f36] hover:text-white'
                }`}
              >
                <Icon
                  className={`h-4.5 w-4.5 shrink-0 ${
                    isActive ? 'text-[#5ea8ff]' : 'text-[#748cb5]'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-[#1e2f4f] pt-4 text-xs text-[#8aa0c7]">
        <div className="flex items-center justify-between gap-2">
          <span>Sessões ativas</span>
          <span className="font-mono font-medium tabular-nums text-white">
            {maxSessions !== null ? `${activeCount} / ${maxSessions}` : activeCount}
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span>Ambiente</span>
          <span className="font-medium text-[#b9c9e4]">Nuvem</span>
        </div>
      </div>
    </div>
  );
}

export function Sidebar(props: SidebarProps) {
  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-64 lg:border-r lg:border-[#1c2c4a]">
        <SidebarContent {...props} />
      </aside>

      {/* Mobile slide-over drawer */}
      {props.mobileOpen ? (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="fixed inset-0 bg-[#04070d]/70 backdrop-blur-xs"
            onClick={props.onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] border-r border-[#1c2c4a] shadow-2xl shadow-black/60">
            <SidebarContent {...props} showCloseButton />
          </aside>
        </div>
      ) : null}
    </>
  );
}
