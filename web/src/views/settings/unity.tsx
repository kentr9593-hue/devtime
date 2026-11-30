// Settings → Unity: the editor bridge package.
import { Bug } from 'lucide-react';
import { isDesktop } from '../../platform';
import { UNITY_PACKAGE_URL, useUnityStatus } from '../../unity';
import { setSettings, useSettings } from '../../settings';
import { api, currentProjectId, mutate, useStore } from '../../store';
import { CopyCommand, OnOff, Panel } from '../../ui';
import { Row } from './shared';
import { Desktop } from './tracking';

// ---------- Unity ----------
export function UnityPage() {
  const s = useSettings();
  const st = useStore();
  const bridge = useUnityStatus();
  const project = st.projects.find((p) => p.id === currentProjectId());
  const isOwner = !!project && !!st.user && (project.owner_id === st.user.id || st.user.is_admin);
  if (!isDesktop) return <Panel title="Unity"><p className="dim">The Unity package talks to the Logbook app on the same computer, so set it up there.</p></Panel>;
  const connected = !!bridge && bridge.last_seen !== null && bridge.last_seen < 90;
  const ed = bridge?.editor ?? null;
  return (
    <>
      <Panel title="Unity editor">
        <p className="desc">
          A small Unity package that tells Logbook what the editor is doing: play mode (counted as Testing), how long you wait for scripts to compile, domain reloads and entering play mode, every build
          (platform, size, how long it took), console errors, and which scene and assets you worked on. It only talks to Logbook on this computer and doesn’t change your project or game builds.
        </p>
        {connected ? (
          <p className="ok">
            Connected{ed?.project ? ` to ${ed.project}` : ''}
            {ed?.unity ? ` (Unity ${ed.unity})` : ''}.
          </p>
        ) : (
          <p className="dim">{bridge?.listening ? 'Not connected. Open your project in Unity after installing the package below.' : 'Starting…'}</p>
        )}
        <details className="howto" open={!connected}>
          <summary>Install the package (1 minute, once per Unity project)</summary>
          <ol>
            <li>
              Open your project in Unity and go to <b>Window</b> → <b>Package Manager</b>.
            </li>
            <li>
              Click the <b>+</b> button (top left) → <b>Add package from git URL…</b>
            </li>
            <li>Paste this link and click <b>Add</b>:</li>
          </ol>
          <CopyCommand text={UNITY_PACKAGE_URL} />
          <ol start={4}>
            <li>Wait for Unity to finish importing. This page then says Connected. Unity needs Git installed for git URLs (it is if you use GitHub Desktop or the git command).</li>
            <li>
              Optional: <b>Edit</b> → <b>Preferences</b> → <b>Logbook</b> shows the connection and lets you pause it.
            </li>
          </ol>
          <p className="dim small">To update the package later: Package Manager → Logbook Bridge → Update (or remove and add it again).</p>
        </details>
        <Row k="Play mode counts as Testing" sub="While the game is running in the editor, the timer switches to Testing, and back when you stop.">
          <OnOff value={s.unityPlayTesting} onChange={(unityPlayTesting) => setSettings({ unityPlayTesting })} />
        </Row>
        <Row k="Note scenes and assets" sub="Adds the open scene and the assets you save to the session’s “worked on” list.">
          <OnOff value={s.unityWorkedOn} onChange={(unityWorkedOn) => setSettings({ unityWorkedOn })} />
        </Row>
        <Row k="Notify when a build finishes" sub="A notification with the size and how long it took, so you can do something else while it builds.">
          <OnOff value={s.unityBuildNotify} onChange={(unityBuildNotify) => setSettings({ unityBuildNotify })} />
        </Row>
        {project?.discord_set && isOwner && (
          <Row k="Post builds to Discord" sub="“📦 Bob built Asteroid Miner for Windows: 142 MB in 3m”">
            <OnOff value={project.discord_builds ?? true} onChange={(v) => void mutate('PATCH', `/api/projects/${project.id}`, { discord_builds: v })} />
          </Row>
        )}
        <p className="dim small">Wait times, play testing, builds and errors are in Stats → Unity. Builds also show up in History.</p>
      </Panel>
      <Panel title="Bug reports from playtesters">
        <p className="desc">
          The same package includes <b>Logbook Bug Reporter</b>, a component you add to your game. When a playtester presses <b>F8</b>, a small window opens; they type what went wrong and click Send. The
          report goes to a Discord channel with a screenshot, the scene, the game version, platform, FPS and the last console messages. Playtesters don’t need Logbook, an account, or anything else.
        </p>
        <details className="howto">
          <summary>Set it up</summary>
          <ol>
            <li>
              In Discord, make a channel for reports (e.g. #bug-reports). Right-click it → <b>Edit Channel</b> → <b>Integrations</b> → <b>Webhooks</b> → <b>New Webhook</b> → <b>Copy Webhook URL</b>.
            </li>
            <li>Install the Logbook package in your Unity project (steps above).</li>
            <li>
              In your first scene, make an empty GameObject (right-click in the Hierarchy → <b>Create Empty</b>), name it “Bug Reporter”, then <b>Add Component</b> → <b>Logbook Bug Reporter</b>.
            </li>
            <li>Paste the webhook link into its <b>Webhook Url</b> field. Optionally change the key (F8), turn off screenshots, or pause the game while the window is open.</li>
            <li>Build your game and send it to playtesters. It keeps working when scenes change.</li>
          </ol>
          <p className="desc">
            Heads up: the webhook link is inside the game files, so someone who digs through them could post to that channel. Use a channel that’s only for reports, and if it ever gets spammed, delete the
            webhook in Discord and make a new one. Turn on <b>Only In Development Builds</b> on the component if you don’t want it in public releases.
          </p>
        </details>
      </Panel>
    </>
  );
}
