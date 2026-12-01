import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  Camera,
  Compass,
  Database,
  FileText,
  HelpCircle,
  Menu,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { IntegrationStatus, MissionSummary, PageId } from '@/types/disaster';
import { FiveStageLoopBar } from '@/components/UiPrimitives';

interface NavGroup {
  stage: string;
  items: {
    id: PageId;
    label: string;
    icon: typeof Activity;
  }[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    stage: '1 · Situation',
    items: [{ id: 'mission-control', label: 'Mission Control', icon: Activity }],
  },
  {
    stage: '2 · Evidence',
    items: [
      { id: 'image-intelligence', label: 'Image Intelligence', icon: Camera },
      { id: 'disaster-memory', label: 'Disaster Memory', icon: Database },
    ],
  },
  {
    stage: '3 · Confidence',
    items: [{ id: 'uncertainty-intelligence', label: 'Uncertainty Intelligence', icon: HelpCircle }],
  },
  {
    stage: '4 · Investigation',
    items: [{ id: 'next-best-view', label: 'Next-Best-View Planning', icon: Compass }],
  },
  {
    stage: '5 · Response',
    items: [
      { id: 'rescue-intelligence', label: 'Rescue Intelligence', icon: ShieldAlert },
      { id: 'resource-simulator', label: 'Resource Simulator', icon: SlidersHorizontal },
      { id: 'assessment-reports', label: 'Assessment Reports', icon: FileText },
    ],
  },
];

interface CommandShellProps {
  activePage: PageId;
  onSelectPage: (page: PageId) => void;
  mission: MissionSummary;
  integrationStatus: IntegrationStatus;
  isRefreshingIntegrations?: boolean;
  onRefreshIntegrations: () => void;
  children: ReactNode;
}

export const CommandShell = memo(function CommandShell({
  activePage,
  onSelectPage,
  mission,
  integrationStatus,
  isRefreshingIntegrations = false,
  onRefreshIntegrations,
  children,
}: CommandShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  const mobileCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const wasMobileNavOpenRef = useRef(false);
  const closedViaNavSelectionRef = useRef(false);

  useEffect(() => {
    if (!mobileNavOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        closedViaNavSelectionRef.current = false;
        setMobileNavOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (mobileNavOpen && !wasMobileNavOpenRef.current) {
      closedViaNavSelectionRef.current = false;
      mobileCloseBtnRef.current?.focus();
    } else if (!mobileNavOpen && wasMobileNavOpenRef.current) {
      if (closedViaNavSelectionRef.current) {
        mainRef.current?.focus();
      } else {
        mobileMenuTriggerRef.current?.focus();
      }
      closedViaNavSelectionRef.current = false;
    }
    wasMobileNavOpenRef.current = mobileNavOpen;
  }, [mobileNavOpen]);

  const handleDrawerKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !mobileDrawerRef.current) return;
    const focusable = Array.from(
      mobileDrawerRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const handleNavClick = (page: PageId) => {
    onSelectPage(page);
    if (mobileNavOpen) {
      closedViaNavSelectionRef.current = true;
      setMobileNavOpen(false);
    }
  };

  const geminiStateLabel = integrationStatus.geminiConfigured
    ? 'READY'
    : integrationStatus.geminiBackendReachable
      ? 'NO API KEY'
      : 'OFFLINE';

  const memoryStateLabel = integrationStatus.firebaseConfigured ? 'FIRESTORE' : 'SAMPLE';

  const renderNavContent = (idPrefix: 'desktop' | 'mobile') => (
    <div className="flex min-h-full flex-col justify-between bg-[#090E18] text-slate-300">
      <div>
        {/* Brand Header */}
        <div className="flex items-center gap-3 border-b border-[#1B2538] px-4 py-4">
          <svg
            viewBox="0 0 32 32"
            className="h-6 w-6 shrink-0 text-cyan-400"
            aria-hidden="true"
            fill="none"
          >
            <circle cx="16" cy="16" r="12.5" stroke="currentColor" strokeWidth="1.5" opacity="0.35" />
            <circle cx="16" cy="16" r="7" stroke="currentColor" strokeWidth="1.5" opacity="0.75" />
            <path
              d="M16 3.5v4.5M16 24v4.5M3.5 16H8M24 16h4.5"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle cx="16" cy="16" r="2" fill="currentColor" />
          </svg>
          <div className="min-w-0">
            <span className="text-sm font-semibold tracking-[0.14em] text-slate-100">LIFELINE</span>
            <p className="truncate text-[11px] text-slate-400">Disaster Intelligence</p>
          </div>
        </div>

        {/* Mission Scope */}
        <div className="border-b border-[#1B2538] px-4 py-3">
          <div className="font-mono text-[11px] font-medium text-slate-200">{mission.missionId}</div>
          <div className="mt-0.5 truncate text-xs text-slate-400">{mission.region}</div>
        </div>

        {/* 5-Stage Operational Navigation */}
        <nav aria-label="Primary operational stages" className="space-y-4 px-2.5 py-4">
          {NAV_GROUPS.map((group, groupIdx) => {
            const groupHeadingId = `${idPrefix}-nav-group-${groupIdx}`;
            return (
              <div key={group.stage}>
                <h2
                  id={groupHeadingId}
                  className="px-3 pb-1 font-mono text-[10px] font-medium uppercase tracking-wider text-slate-400"
                >
                  {group.stage}
                </h2>
                <ul aria-labelledby={groupHeadingId} className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = item.id === activePage;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => handleNavClick(item.id)}
                          aria-current={isActive ? 'page' : undefined}
                          className={`flex w-full items-center gap-2.5 rounded border-l-2 px-3 py-1.5 text-left text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                            isActive
                              ? 'border-l-cyan-400 bg-[#121A2A] font-medium text-slate-50'
                              : 'border-l-transparent text-slate-400 hover:bg-[#0E1523] hover:text-slate-200'
                          }`}
                        >
                          <Icon
                            className={`h-4 w-4 shrink-0 ${isActive ? 'text-cyan-400' : 'text-slate-400'}`}
                            aria-hidden="true"
                          />
                          <span className="flex-1 truncate">{item.label}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </div>

      {/* System Integration Footer */}
      <div className="border-t border-[#1B2538] p-3.5 text-xs">
        <div className="space-y-2 rounded border border-[#1B2538] bg-[#0D131F] p-3">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Gemini Proxy</span>
            <span
              className={`font-mono text-[11px] ${
                integrationStatus.geminiConfigured ? 'text-cyan-300' : 'text-slate-300'
              }`}
            >
              {geminiStateLabel}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Memory Store</span>
            <span
              className={`font-mono text-[11px] ${
                integrationStatus.firebaseConfigured ? 'text-emerald-300' : 'text-slate-300'
              }`}
            >
              {memoryStateLabel}
            </span>
          </div>
          <div aria-live="polite" className="sr-only">
            {isRefreshingIntegrations
              ? 'Verifying backend and memory store connections.'
              : `Gemini Proxy ${geminiStateLabel}, Memory Store ${memoryStateLabel}.`}
          </div>
          <button
            type="button"
            disabled={isRefreshingIntegrations}
            aria-busy={isRefreshingIntegrations}
            onClick={onRefreshIntegrations}
            className="w-full rounded border border-[#283650] bg-[#121A2A] py-1.5 text-[11px] font-medium text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isRefreshingIntegrations ? 'Verifying Connections...' : 'Verify Connections'}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#070B12] text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[1200] focus:rounded focus:border focus:border-cyan-400 focus:bg-[#0D131F] focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-cyan-100"
      >
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside
        aria-label="Command navigation sidebar"
        className="hidden w-60 shrink-0 border-r border-[#1B2538] lg:block"
      >
        <div className="sticky top-0 h-screen overflow-y-auto">{renderNavContent('desktop')}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen ? (
        <div
          id="mobile-nav-drawer"
          className="fixed inset-0 z-[1100] flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          onKeyDown={handleDrawerKeyDown}
        >
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => {
              closedViaNavSelectionRef.current = false;
              setMobileNavOpen(false);
            }}
            aria-hidden="true"
          />
          <aside
            ref={mobileDrawerRef}
            aria-label="Mobile navigation sidebar"
            className="relative z-10 h-full w-64 max-w-[85vw] overflow-y-auto border-r border-[#1B2538] bg-[#090E18]"
          >
            <button
              ref={mobileCloseBtnRef}
              type="button"
              onClick={() => {
                closedViaNavSelectionRef.current = false;
                setMobileNavOpen(false);
              }}
              aria-label="Close navigation menu"
              className="absolute right-2.5 top-3 rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {renderNavContent('mobile')}
          </aside>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#1B2538] bg-[#070B12]/95 px-4 py-2.5 lg:px-8">
          <div className="mx-auto flex max-w-[1520px] flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                ref={mobileMenuTriggerRef}
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                aria-expanded={mobileNavOpen}
                aria-controls="mobile-nav-drawer"
                className="rounded border border-[#1B2538] bg-[#0D131F] p-1.5 text-slate-300 hover:border-cyan-500/60 lg:hidden"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono font-medium text-slate-200">{mission.codename}</span>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span className="text-slate-400">
                  {integrationStatus.geminiConfigured
                    ? 'Gemini Vision Ready + Demo Scenario'
                    : 'Demonstration Scenario'}
                </span>
              </div>
            </div>

            <FiveStageLoopBar activePage={activePage} onSelectPage={onSelectPage} />
          </div>
        </header>

        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 py-6 focus:outline-none lg:px-8"
        >
          <div className="mx-auto max-w-[1520px]">{children}</div>
        </main>
      </div>
    </div>
  );
});
