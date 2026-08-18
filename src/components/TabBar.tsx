import { NavLink } from 'react-router-dom';
import { ArrowRightLeft, ChartLine, House, Landmark, PiggyBank, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

interface TabDef {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Exact-match only (needed for '/', which would otherwise match everything). */
  end?: boolean;
}

const TABS: TabDef[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/activity', label: 'Activity', icon: ArrowRightLeft },
  { to: '/budget', label: 'Budget', icon: PiggyBank },
  // No `end` → NavLink prefix matching keeps Insights active on /insights/* too
  // (e.g. /insights/recurring).
  { to: '/insights', label: 'Insights', icon: ChartLine },
  { to: '/ask', label: 'Ask', icon: Sparkles },
];

/**
 * Fixed bottom tab bar: 49px content height + home-indicator safe area, iOS
 * blur chrome, five tabs with 24px icons and 10px labels. Active tab renders
 * in the accent coral.
 */
export default function TabBar() {
  return (
    <nav
      aria-label="Primary"
      className="chrome blur-chrome safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-hairline"
    >
      <div className="mx-auto flex h-[49px] max-w-lg items-stretch">
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex flex-1 flex-col items-center justify-center gap-1 transition-colors duration-150 active:opacity-60 ${
                isActive ? 'text-accent' : 'text-muted'
              }`
            }
          >
            <Icon size={24} strokeWidth={2} aria-hidden />
            <span className="text-[10px] font-medium leading-none">{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
