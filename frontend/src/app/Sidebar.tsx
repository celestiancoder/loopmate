// Collapsible sidebar. Expanded: icon and label. Collapsed: icon only, and the label moves to a tooltip.
// The label stays in the DOM when collapsed, so screen readers still hear it.
import type { MouseEvent, ReactNode } from 'react';
import { CompassIcon, FolderIcon, HomeIcon, SparkIcon, StudioIcon, UserIcon } from '../ui/Icons';
import { VIEW_HASH, type PageView, type View } from './useHashRoute';

export const SIDEBAR_ID = 'app-sidebar';

interface Props {
  collapsed: boolean;
  view: View;
  onNavigate: (view: PageView) => void;
  onOpenProjects: () => void;
  onOpenDemo: () => void;
  onOpenProfile: () => void;
}

function ItemBody({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <>
      {icon}
      <span className="sidebar-label">{label}</span>
    </>
  );
}

// [56.6] The song page and the bookmarks page belong to the Discover section, so its link stays marked there.
const SECTION: Record<View, PageView> = {
  home: 'home',
  studio: 'studio',
  discover: 'discover',
  bookmarks: 'discover',
  song: 'discover',
};

export function Sidebar({ collapsed, view, onNavigate, onOpenProjects, onOpenDemo, onOpenProfile }: Props) {
  const tip = (label: string) => (collapsed ? label : undefined);

  const link = (target: PageView, label: string, icon: ReactNode) => (
    <a
      href={VIEW_HASH[target]}
      className="sidebar-item"
      aria-current={SECTION[view] === target ? 'page' : undefined}
      title={tip(label)}
      onClick={(e: MouseEvent) => {
        e.preventDefault();
        onNavigate(target);
      }}
    >
      <ItemBody icon={icon} label={label} />
    </a>
  );

  const action = (label: string, icon: ReactNode, onClick: () => void) => (
    <button type="button" className="sidebar-item btn-ghost" title={tip(label)} onClick={onClick}>
      <ItemBody icon={icon} label={label} />
    </button>
  );

  return (
    <div id={SIDEBAR_ID} className="sidebar" data-collapsed={collapsed}>
      <nav aria-label="Main" className="sidebar-nav">
        <ul className="sidebar-list">
          <li>{link('home', 'Home', <HomeIcon />)}</li>
          <li>{link('studio', 'Studio', <StudioIcon />)}</li>
          {/* [56.6] the public feed of published songs */}
          <li>{link('discover', 'Discover', <CompassIcon />)}</li>
          <li>{action('Projects', <FolderIcon />, onOpenProjects)}</li>
          <li>{action('Demo', <SparkIcon />, onOpenDemo)}</li>
        </ul>
        <ul className="sidebar-list sidebar-bottom">
          <li>{action('Profile', <UserIcon />, onOpenProfile)}</li>
        </ul>
      </nav>
    </div>
  );
}
