// Project folders: git branch, words that pick the project, board files and folder scans.
import { useEffect, useState } from 'react';
import { boardFind, folderInfo, type FolderInfo } from '../../platform';
import { syncBoard, useBoardSync } from '../../board';
import { syncTodos, useTodoSync } from '../../todos';
import { scanArt, useStaleExports } from '../../art';
import { featureOn, setSettings, useSettings } from '../../settings';
import { PresetPanel } from './presets';
import { currentProjectId, useStore } from '../../store';
import { matchProject, projectWords, useTracker } from '../../tracker';
import { OnOff, Panel } from '../../ui';
import { Row } from './shared';

/** Per project, on this computer: its folder (for the git branch) and words that identify its windows. */
export function ProjectFolders() {
  const s = useSettings();
  const st = useStore();
  const tr = useTracker();
  const cur = currentProjectId();
  return (
    <>
    <PresetPanel />
    <Panel title="Projects on this computer">
      <p className="desc">
        Tell Logbook where each project lives on this computer. The folder is used for <b>Task from git branch</b>, and its name (plus any extra words) for <b>Switch project by window</b>. These
        settings are only for this computer.
      </p>
      <Row k="Sync with task board" sub="Keeps an Obsidian Kanban board (like GDD/09 Tasks/Board.md) and Logbook’s tasks in step: new cards become tasks, moving a card moves the task, and finishing a task moves its card to Done. Set the board file per project below.">
        <OnOff value={s.boardSync} onChange={(boardSync) => setSettings({ boardSync })} />
      </Row>
      {featureOn(s, 'todos') && (<Row k="TODO comments become tasks" sub="TODO, FIXME, HACK and BUG comments in the project’s code (e.g. // TODO: tune laser overheating) show up as tasks with their file and line. Delete the comment and the task is marked done. FIXME and BUG go under Testing.">
        <OnOff value={s.todoSync} onChange={(todoSync) => setSettings({ todoSync })} />
      </Row>)}
      {featureOn(s, 'artExports') && (<Row k="Remind me to re-export art" sub="While you track Art, a notification when an .aseprite/.psd/.kra/.blend file you edited is newer than its exported .png/.gif/.fbx.">
        <OnOff value={s.staleExportReminder} onChange={(staleExportReminder) => setSettings({ staleExportReminder })} />
      </Row>)}
      {st.projects.length === 0 && <p className="dim">No projects yet.</p>}
      {st.projects.map((p) => (
        <ProjectFolderRow key={p.id} id={p.id} name={p.name} current={p.id === cur} folder={s.projectFolders[p.id] ?? ''} words={s.projectWords[p.id] ?? ''} branch={p.id === cur ? tr.branch : null} matchWords={projectWords(p)} />
      ))}
      <ScanStatus />
      {tr.app && (
        <p className="desc" style={{ marginTop: 10 }}>
          Window in front right now: <b>{tr.app}</b>
          {matchProject(tr.app) ? <> → <b>{st.projects.find((p) => p.id === matchProject(tr.app))?.name}</b></> : ' (no project)'}
        </p>
      )}
    </Panel>
    </>
  );
}

function ProjectFolderRow(props: { id: string; name: string; current: boolean; folder: string; words: string; branch: string | null; matchWords: string[] }) {
  const s = useSettings();
  const [folder, setFolder] = useState(props.folder);
  const [words, setWords] = useState(props.words);
  const [info, setInfo] = useState<FolderInfo | null>(null);
  useEffect(() => {
    const t = setTimeout(() => void folderInfo(folder).then(setInfo), 300);
    return () => clearTimeout(t);
  }, [folder]);
  const save = () => setSettings({ projectFolders: { ...s.projectFolders, [props.id]: folder.trim() }, projectWords: { ...s.projectWords, [props.id]: words.trim() } });
  const status = !folder.trim()
    ? { cls: 'dim', text: 'No folder set' }
    : !info
      ? { cls: 'dim', text: 'Checking…' }
      : !info.exists
        ? { cls: 'err', text: 'Folder not found' }
        : !info.is_git
          ? { cls: 'dim', text: 'Found, but it isn’t a git repo (no branch to read)' }
          : { cls: 'ok', text: info.branch ? `Git repo · on branch ${info.branch}` : 'Git repo · no branch checked out' };
  return (
    <div className="projfolder">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>{props.name}</b>
        {props.current && <span className="badge" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>current</span>}
      </div>
      <label className="dim small">Folder</label>
      <input className="field" value={folder} placeholder={`~/${props.name.replace(/\s+/g, '-')}`} onChange={(e) => setFolder(e.target.value)} onBlur={save} />
      <span className={`small ${status.cls}`}>{status.text}</span>
      <BoardPicker id={props.id} folder={folder} current={props.current} />
      <label className="dim small">Extra window words (optional, comma-separated)</label>
      <input className="field" value={words} placeholder="e.g. AsteroidMiner, AM" onChange={(e) => setWords(e.target.value)} onBlur={save} />
      <span className="dim small">Windows match when their title contains: {props.matchWords.length ? props.matchWords.join(', ') : '—'} (spaces, dashes and capitals ignored)</span>
    </div>
  );
}

/** Current project: TODO scan result and art files that need re-exporting. */
function ScanStatus() {
  const todo = useTodoSync();
  const art = useStaleExports();
  const st = useStore();
  const pid = currentProjectId();
  const s = useSettings();
  const folder = pid ? s.projectFolders[pid] : '';
  useEffect(() => {
    if (folder) void scanArt();
  }, [folder]);
  if (!folder) return null;
  const stale = art.list.filter((x) => x.export);
  const never = art.list.filter((x) => !x.export);
  const gap = (x: { source_changed: number; exported: number | null }) => {
    const m = Math.round((x.source_changed - (x.exported ?? x.source_changed)) / 60_000);
    return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)} days`;
  };
  return (
    <div className="projfolder">
      <b>{st.projects.find((p) => p.id === pid)?.name}: code and art</b>
      <div className="row between">
        <span className={`small ${todo.error ? 'err' : 'dim'}`}>
          {todo.error ? todo.error : todo.lastScan ? `${todo.found} TODO comments in the code · scanned ${new Date(todo.lastScan).toLocaleTimeString()}${todo.lastChange ? ` · last change: ${todo.lastChange}` : ''}` : 'TODO comments: not scanned yet'}
        </span>
        <button className="btn" onClick={() => void syncTodos(true)}>
          Scan now
        </button>
      </div>
      <div className="row between" style={{ marginTop: 6 }}>
        <span className="small">{stale.length ? <b className="err">{stale.length} art file{stale.length === 1 ? '' : 's'} changed since the last export</b> : <span className="ok">All exported art is up to date</span>}{never.length ? <span className="dim"> · {never.length} never exported</span> : null}</span>
        <button className="btn" onClick={() => void scanArt()}>
          Check art
        </button>
      </div>
      {stale.slice(0, 8).map((x) => (
        <div key={x.source} className="dim small mono">
          {x.source} → {x.export} (edited {gap(x)} after it was exported)
        </div>
      ))}
    </div>
  );
}

function BoardPicker({ id, folder, current }: { id: string; folder: string; current: boolean }) {
  const s = useSettings();
  const sync = useBoardSync();
  const [rel, setRel] = useState(s.projectBoards[id] ?? '');
  const [found, setFound] = useState<string[] | null>(null);
  const save = (v: string) => {
    setRel(v);
    setSettings({ projectBoards: { ...s.projectBoards, [id]: v.trim() } });
  };
  const status = !rel.trim()
    ? null
    : !current
      ? { cls: 'dim', text: 'Syncs while this is the current project.' }
      : sync.error
        ? { cls: 'err', text: sync.error }
        : sync.lastSync
          ? { cls: 'ok', text: `${sync.cards} cards · synced ${new Date(sync.lastSync).toLocaleTimeString()}${sync.lastChange ? ` · last change: ${sync.lastChange}` : ''}` }
          : { cls: 'dim', text: 'Waiting for the first sync…' };
  return (
    <>
      <label className="dim small">Task board file (inside the folder, optional)</label>
      <div className="row">
        <input className="field" style={{ flex: 1 }} value={rel} placeholder="Docs/GDD/09 Tasks/Board.md" onChange={(e) => setRel(e.target.value)} onBlur={() => save(rel)} />
        <button className="btn" disabled={!folder.trim()} onClick={() => void boardFind(folder).then(setFound)}>
          Find
        </button>
        {current && rel.trim() && (
          <button className="btn" onClick={() => void syncBoard(true)}>
            Sync now
          </button>
        )}
      </div>
      {found && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {found.length === 0 ? (
            <span className="dim small">No Kanban boards found in that folder.</span>
          ) : (
            found.map((f) => (
              <button
                key={f}
                className="btn"
                onClick={() => {
                  save(f);
                  setFound(null);
                }}
              >
                {f}
              </button>
            ))
          )}
        </div>
      )}
      {status && <span className={`small ${status.cls}`}>{status.text}</span>}
    </>
  );
}
