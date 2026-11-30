import { AppWindow, Boxes, Bug, Clapperboard, Film, FolderGit2, GitBranch, Heart, MessageSquare, Info, Server, SunMedium, Timer, User } from 'lucide-react';
import { useState } from 'react';
import { featureOn, useSettings } from '../settings';
import type { FeatureId } from '../presets';
import { BugReportsPage } from './BugReport';
import { About } from './settings/about';
import { Account } from './settings/account';
import { Appearance } from './settings/appearance';
import { ClipsPage } from './settings/clips';
import { DiscordSettings } from './settings/discord';
import { GithubNotes } from './settings/github';
import { ProjectFolders } from './settings/projects';
import { RecordingSettings } from './settings/recordings';
import { ServerPage } from './settings/server';
import { SteamSettings } from './settings/steam';
import { Tracking, Apps } from './settings/tracking';
import { UnityPage } from './settings/unity';

type Page = 'account' | 'tracking' | 'apps' | 'projects' | 'unity' | 'clips' | 'github' | 'discord' | 'steam' | 'recordings' | 'server' | 'appearance' | 'bugs' | 'about';

export function SettingsView() {
  const [page, setPage] = useState<Page>('tracking');
  const settings = useSettings();
  const pages: { id: Page; label: string; icon: typeof User; feature?: FeatureId }[] = [
    { id: 'tracking', label: 'Tracking', icon: Timer },
    { id: 'apps', label: 'Focus apps', icon: AppWindow },
    { id: 'projects', label: 'Projects', icon: FolderGit2 },
    { id: 'unity', label: 'Unity', icon: Boxes, feature: 'unity' },
    { id: 'recordings', label: 'Recordings', icon: Clapperboard, feature: 'recordings' },
    { id: 'clips', label: 'Clips', icon: Film, feature: 'clips' },
    { id: 'github', label: 'GitHub & notes', icon: GitBranch },
    { id: 'discord', label: 'Discord', icon: MessageSquare },
    { id: 'steam', label: 'Steam', icon: Heart, feature: 'steam' },
    { id: 'account', label: 'Account', icon: User },
    { id: 'server', label: 'Server', icon: Server },
    { id: 'appearance', label: 'Appearance', icon: SunMedium },
    { id: 'bugs', label: 'Bug reports', icon: Bug },
    { id: 'about', label: 'About', icon: Info },
  ];
  return (
    <>
      <nav className="sidebar">
        {pages.filter((p) => !p.feature || featureOn(settings, p.feature)).map((p) => (
          <button key={p.id} className={page === p.id ? 'on' : ''} onClick={() => setPage(p.id)}>
            <p.icon size={18} />
            {p.label}
          </button>
        ))}
      </nav>
      <div className="sidepane">
        <div className="stack">
          {page === 'tracking' && <Tracking />}
          {page === 'apps' && <Apps />}
          {page === 'projects' && <ProjectFolders />}
          {page === 'unity' && <UnityPage />}
          {page === 'clips' && <ClipsPage />}
          {page === 'recordings' && <RecordingSettings />}
          {page === 'github' && <GithubNotes />}
          {page === 'discord' && <DiscordSettings />}
          {page === 'steam' && <SteamSettings />}
          {page === 'bugs' && <BugReportsPage />}
          {page === 'account' && <Account />}
          {page === 'server' && <ServerPage />}
          {page === 'appearance' && <Appearance />}
          {page === 'about' && <About />}
        </div>
      </div>
    </>
  );
}
