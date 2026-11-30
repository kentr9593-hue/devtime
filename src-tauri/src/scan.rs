//! Looking through a project folder:
//!   - TODO / FIXME / HACK / BUG comments in code (they become tasks)
//!   - art source files changed since they were last exported (.aseprite newer than its .png)

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Folders that are never the project's own work.
const SKIP: &[&str] = &[
    ".git", ".obsidian", ".vs", ".idea", ".vscode", "Library", "Temp", "Logs", "obj", "bin", "Build", "Builds", "UserSettings", "MemoryCaptures",
    "node_modules", "target", "dist", "Packages", "PackageCache", "Plugins", "ThirdParty", "TextMesh Pro", "Samples",
];

const CODE_EXT: &[&str] = &["cs", "shader", "hlsl", "cginc", "compute", "gd", "gdshader", "ts", "tsx", "js", "jsx", "py", "rs", "cpp", "cc", "c", "h", "hpp", "lua", "uss", "glsl"];
const ART_SRC: &[&str] = &["aseprite", "ase", "psd", "kra", "xcf", "blend", "clip"];
const ART_OUT: &[&str] = &["png", "gif", "fbx", "glb", "gltf", "obj"];

fn walk(root: &Path, mut f: impl FnMut(&Path, &str)) {
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 60_000 {
                return;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                if depth < 12 && !name.starts_with('.') && !SKIP.contains(&name.as_str()) {
                    stack.push((e.path(), depth + 1));
                }
            } else if ft.is_file() {
                let ext = Path::new(&name).extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
                f(&e.path(), &ext);
            }
        }
    }
}

fn rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/")
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Todo {
    /// "Assets/Scripts/MiningLaser.cs"
    pub file: String,
    pub line: usize,
    /// TODO, FIXME, HACK or BUG
    pub kind: String,
    pub text: String,
}

/// Find a TODO-style marker in one line of code: `// TODO: tune overheating`, `# FIXME(bob) crash on load`, `/* HACK - ... */`.
pub fn todo_in_line(line: &str) -> Option<(String, String)> {
    // Every place a comment could start, in order (`*` alone also covers block-comment middle lines).
    let mut starts: Vec<usize> = ["//", "#", "/*", "--", "*"]
        .iter()
        .flat_map(|c| line.match_indices(c).map(move |(i, _)| i + c.len()))
        .collect();
    starts.sort_unstable();
    starts.dedup();
    for comment in starts {
        let rest = &line[comment..];
        // The marker has to come first in the comment: "// TODO: x", not "// see the TODO list".
        let body = rest.trim_start_matches(['/', '*', ' ', '\t', '-', '#']);
        for kind in ["TODO", "FIXME", "HACK", "BUG"] {
            let Some(after) = body.strip_prefix(kind) else { continue };
            if after.chars().next().is_some_and(|c| c.is_alphanumeric() || c == '_') {
                continue;
            }
            let text = after.trim_start_matches(|c: char| c == '(' || c.is_alphanumeric() || c == ')' || c == '@').trim_start_matches([':', '-', ' ', '\t', '!']);
            let text = text.trim_end_matches("*/").trim();
            if text.len() < 3 {
                return None;
            }
            return Some((kind.to_string(), text.chars().take(200).collect()));
        }
    }
    None
}

pub fn todos(folder: &Path) -> Vec<Todo> {
    let mut out = Vec::new();
    walk(folder, |p, ext| {
        if !CODE_EXT.contains(&ext) || out.len() >= 1000 {
            return;
        }
        if std::fs::metadata(p).map(|m| m.len() > 1_500_000).unwrap_or(true) {
            return;
        }
        let Ok(text) = std::fs::read_to_string(p) else { return };
        for (i, line) in text.lines().enumerate() {
            if let Some((kind, t)) = todo_in_line(line) {
                out.push(Todo { file: rel(folder, p), line: i + 1, kind, text: t });
            }
        }
    });
    out.sort_by(|a, b| a.file.cmp(&b.file).then(a.line.cmp(&b.line)));
    out
}

#[derive(Serialize, Debug)]
pub struct StaleExport {
    /// The art file you edited, e.g. "Art/ship_idle.aseprite"
    pub source: String,
    /// Its newest export, e.g. "Assets/Sprites/ship_idle.png" (None = never exported)
    pub export: Option<String>,
    pub source_changed: i64,
    pub exported: Option<i64>,
}

fn mtime(p: &Path) -> i64 {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().to_lowercase().replace([' ', '-'], "_")).unwrap_or_default()
}

/// Art source files that changed after their newest export (exports are matched by name: ship_idle.aseprite → ship_idle*.png).
pub fn stale_exports(folder: &Path) -> Vec<StaleExport> {
    let mut sources: Vec<PathBuf> = Vec::new();
    let mut exports: HashMap<String, Vec<PathBuf>> = HashMap::new();
    walk(folder, |p, ext| {
        if ART_SRC.contains(&ext) {
            sources.push(p.to_path_buf());
        } else if ART_OUT.contains(&ext) {
            exports.entry(stem(p)).or_default().push(p.to_path_buf());
        }
    });
    let mut out = Vec::new();
    for src in sources {
        let s = stem(&src);
        if s.is_empty() {
            continue;
        }
        let changed = mtime(&src);
        // ship_idle.png, ship_idle_sheet.png, ship_idle-0.png…
        let newest = exports
            .iter()
            .filter(|(k, _)| *k == &s || (k.starts_with(&s) && k[s.len()..].starts_with(['_', '.', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])))
            .flat_map(|(_, v)| v.iter())
            .max_by_key(|p| mtime(p));
        match newest {
            Some(e) if mtime(e) + 60_000 < changed => out.push(StaleExport { source: rel(folder, &src), export: Some(rel(folder, e)), source_changed: changed, exported: Some(mtime(e)) }),
            Some(_) => {}
            None => out.push(StaleExport { source: rel(folder, &src), export: None, source_changed: changed, exported: None }),
        }
    }
    out.sort_by(|a, b| b.source_changed.cmp(&a.source_changed));
    out.truncate(200);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_todo_markers() {
        let t = |l: &str| todo_in_line(l).map(|(k, x)| format!("{k}|{x}"));
        assert_eq!(t("    // TODO: tune laser overheating").as_deref(), Some("TODO|tune laser overheating"));
        assert_eq!(t("int x = 3; // FIXME crash when cargo is full").as_deref(), Some("FIXME|crash when cargo is full"));
        assert_eq!(t("# TODO(bob): rebalance ore prices").as_deref(), Some("TODO|rebalance ore prices"));
        assert_eq!(t("/* HACK - skip intro for now */").as_deref(), Some("HACK|skip intro for now"));
        assert_eq!(t(" * BUG: drones get stuck on asteroids").as_deref(), Some("BUG|drones get stuck on asteroids"));
        assert_eq!(t("var todoList = new List<string>();"), None);
        assert_eq!(t("// This is a TODOs explanation"), None);
        assert_eq!(t("// Remember the TODO list later"), None);
        assert_eq!(t("// TODO"), None);
        assert_eq!(t("Debug.Log(\"TODO: not a comment\");"), None);
        assert_eq!(t("float y = a * b; // TODO: clamp this").as_deref(), Some("TODO|clamp this"));
    }

    #[test]
    fn scans_a_unity_folder() {
        let d = std::env::temp_dir().join(format!("devtime-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Assets/Scripts")).unwrap();
        std::fs::create_dir_all(d.join("Library/PackageCache")).unwrap();
        std::fs::create_dir_all(d.join("Art")).unwrap();
        std::fs::create_dir_all(d.join("Assets/Sprites")).unwrap();
        std::fs::write(d.join("Assets/Scripts/MiningLaser.cs"), "class A {\n  // TODO: tune overheating\n  void B() {} // FIXME: null when no target\n}\n").unwrap();
        std::fs::write(d.join("Library/PackageCache/x.cs"), "// TODO: not ours").unwrap();
        // Exported first, edited later → stale. A second file was never exported.
        std::fs::write(d.join("Assets/Sprites/ship_idle_sheet.png"), "png").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(d.join("Art/ship_idle.aseprite"), "ase").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(600);
        std::fs::File::options().write(true).open(d.join("Assets/Sprites/ship_idle_sheet.png")).unwrap().set_modified(old).unwrap();
        std::fs::write(d.join("Art/asteroid.aseprite"), "ase").unwrap();
        let todos = todos(&d);
        assert_eq!(todos.len(), 2, "{todos:?}");
        assert_eq!((todos[0].file.as_str(), todos[0].line, todos[0].kind.as_str()), ("Assets/Scripts/MiningLaser.cs", 2, "TODO"));
        let stale = stale_exports(&d);
        assert!(stale.iter().any(|s| s.source == "Art/ship_idle.aseprite" && s.export.as_deref() == Some("Assets/Sprites/ship_idle_sheet.png")), "{stale:?}");
        assert!(stale.iter().any(|s| s.source == "Art/asteroid.aseprite" && s.export.is_none()));
        let _ = std::fs::remove_dir_all(&d);
    }
}
