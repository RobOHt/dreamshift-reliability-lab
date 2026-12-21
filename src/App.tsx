import { useEffect, useMemo, useState, type ComponentType } from 'react';
import {
  Activity,
  ExternalLink,
  FileDiff,
  GitCommitHorizontal,
  GlobeLock,
  HardDrive,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import ConnectorsLab from './components/ConnectorsLab';
import LifecycleLab from './components/LifecycleLab';
import PatchesEvalLab from './components/PatchesEvalLab';
import SiteFilterLab from './components/SiteFilterLab';
import UsageLedgerLab from './components/UsageLedgerLab';
import { runEvalSuite } from './engine/evals';

type TabId = 'connectors' | 'usagelog' | 'sitefilter' | 'lifecycle' | 'patches';

interface NavTab {
  id: TabId;
  shortcut: string;
  label: string;
  heading: string;
  description: string;
  icon: ComponentType<{ size?: number; className?: string }>;
}

const NAV_TABS: NavTab[] = [
  {
    id: 'connectors',
    shortcut: '1',
    label: 'Connectors Guard',
    heading: 'Connector Accounts & Registry Keys',
    description:
      'Prevent silent connector overwrites, shared OAuth token caches, and colliding registry env keys.',
    icon: ShieldAlert,
  },
  {
    id: 'usagelog',
    shortcut: '2',
    label: 'Usage Ledger Chaos',
    heading: 'Byte-Counted Usage Ledger Durability',
    description:
      'Simulate ENOSPC and partial short writes across every UTF-8 byte offset with zero data loss or duplication.',
    icon: HardDrive,
  },
  {
    id: 'sitefilter',
    shortcut: '3',
    label: 'PSL Site Filter',
    heading: 'Public Suffix Guard for Send-Login & Site Approvals',
    description:
      'Reject bare public suffixes like .github.io and .co.uk while preserving legitimate tenant subdomains.',
    icon: GlobeLock,
  },
  {
    id: 'lifecycle',
    shortcut: '4',
    label: 'Web Lifecycle Leaks',
    heading: 'Welcome Demo Browser & Catalog Polling Cleanup',
    description:
      'Inspect background request leaks across onboarding routes and component unmounts against live captures.',
    icon: Activity,
  },
  {
    id: 'patches',
    shortcut: '5',
    label: 'Patches & Evals',
    heading: 'Conformance Eval Matrix & Verified Patch Diffs',
    description:
      'Audit all 60 deterministic eval checks and inspect or download the four verified unified git patches.',
    icon: FileDiff,
  },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('connectors');
  const evalSummary = useMemo(() => runEvalSuite(), []);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeTab]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const match = NAV_TABS.find((t) => t.shortcut === e.key);
      if (match) {
        e.preventDefault();
        setActiveTab(match.id);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const currentTab =
    NAV_TABS.find((tab) => tab.id === activeTab) ?? NAV_TABS[0];

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Lab navigation">
        <div className="sidebar-brand">
          <div className="brand-mark" aria-hidden="true">
            <Layers size={16} />
          </div>
          <div>
            <div className="brand-name">Dreamshift</div>
            <div className="brand-sub">Reliability Lab</div>
          </div>
        </div>

        <nav className="nav-list">
          <div className="sidebar-section-label">Verification Labs</div>
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-item ${active ? 'nav-item-active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
                aria-current={active ? 'page' : undefined}
              >
                <span className="nav-item-left">
                  <Icon size={15} className="nav-icon" />
                  <span className="nav-label">{tab.label}</span>
                </span>
                <kbd className="nav-kbd">{tab.shortcut}</kbd>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-commit">
            <GitCommitHorizontal size={14} className="text-amber" />
            <span>dreamshift @ 66388f5</span>
          </div>
          <div>Press keys 1 through 5 to switch labs</div>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <div className="topbar-title-group">
            <h1 className="topbar-title">{currentTab.heading}</h1>
            <p className="topbar-desc">{currentTab.description}</p>
          </div>
          <div className="commit-pill">
            <span className="commit-dot" aria-hidden="true" />
            <span>dreamshiftdev/dreamshift @ 66388f5</span>
          </div>
        </header>

        <main className="workspace-body">
          <section className="metrics-strip" aria-label="Verification summary">
            <div className="metric-card">
              <div className="metric-value text-amber">4</div>
              <div className="metric-label">Unclaimed patch sets</div>
            </div>
            <div className="metric-card">
              <div className="metric-value text-emerald">104/104</div>
              <div className="metric-label">Upstream Dreamshift tests green</div>
            </div>
            <div className="metric-card">
              <div className="metric-value text-emerald">
                {evalSummary.patchedPassed}/{evalSummary.total}
              </div>
              <div className="metric-label">Lab conformance evals green</div>
            </div>
            <div className="metric-card">
              <div className="metric-value">0</div>
              <div className="metric-label">Open PR duplicates</div>
            </div>
          </section>

          {activeTab === 'connectors' && <ConnectorsLab />}
          {activeTab === 'usagelog' && <UsageLedgerLab />}
          {activeTab === 'sitefilter' && <SiteFilterLab />}
          {activeTab === 'lifecycle' && <LifecycleLab />}
          {activeTab === 'patches' && <PatchesEvalLab evalSummary={evalSummary} />}
        </main>

        <footer className="app-footer">
          <span>
            Dreamshift Reliability Lab verified against dreamshiftdev/dreamshift commit 66388f5
          </span>
          <div className="footer-links">
            <a
              href="https://github.com/RobOHt/dreamshift-reliability-lab"
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link"
            >
              <span>RobOHt/dreamshift-reliability-lab</span>
              <ExternalLink size={12} />
            </a>
            <a
              href="https://github.com/dreamshiftdev/dreamshift"
              target="_blank"
              rel="noopener noreferrer"
              className="footer-link"
            >
              <span>dreamshiftdev/dreamshift</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </footer>
      </div>
    </div>
  );
}
