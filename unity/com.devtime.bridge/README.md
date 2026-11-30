# Logbook Bridge (Unity package)

Connects the Unity Editor to [Logbook](https://github.com/kentr9593-hue/devtime), the game-dev time tracker.

## Install
Window → Package Manager → **+** → **Add package from git URL…** and paste:

```
https://github.com/kentr9593-hue/devtime.git?path=/unity/com.devtime.bridge
```

Open Logbook → Settings → Unity: it says **Connected** once Unity has loaded the package.

## What it sends to Logbook (on this computer only)
- Play mode on/off (Logbook counts it as Testing)
- How long compiling scripts, domain reloads and entering play mode take
- Builds: platform, result, size, how long it took
- Console error and warning counts
- The open scene and the assets you save (for the session's "worked on" list)

It finds Logbook through `unity-bridge.json` in Logbook's app data folder and only connects to `127.0.0.1`.
Turn it off any time in **Edit → Preferences → Logbook**.

## Logbook Bug Reporter (for playtesters)
Add **Logbook Bug Reporter** (Add Component → Logbook) to an object in your first scene and paste a Discord
webhook link. Playtesters press **F8**, describe the bug and click Send; the report goes to that channel with a
screenshot, scene, game version, platform, FPS and the last console lines. The webhook link is inside the
game's files, so use a channel that's only for reports.
