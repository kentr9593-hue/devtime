# Devtime Bridge (Unity package)

Connects the Unity Editor to [Devtime](https://github.com/kentr9593-hue/devtime), the game-dev time tracker.

## Install
Window → Package Manager → **+** → **Add package from git URL…** and paste:

```
https://github.com/kentr9593-hue/devtime.git?path=/unity/com.devtime.bridge
```

Open Devtime → Settings → Unity: it says **Connected** once Unity has loaded the package.

## What it sends to Devtime (on this computer only)
- Play mode on/off (Devtime counts it as Testing)
- How long compiling scripts, domain reloads and entering play mode take
- Builds: platform, result, size, how long it took
- Console error and warning counts
- The open scene and the assets you save (for the session's "worked on" list)

It finds Devtime through `unity-bridge.json` in Devtime's app data folder and only connects to `127.0.0.1`.
Turn it off any time in **Edit → Preferences → Devtime**.

## Devtime Bug Reporter (for playtesters)
Add **Devtime Bug Reporter** (Add Component → Devtime) to an object in your first scene and paste a Discord
webhook link. Playtesters press **F8**, describe the bug and click Send; the report goes to that channel with a
screenshot, scene, game version, platform, FPS and the last console lines. The webhook link is inside the
game's files, so use a channel that's only for reports.
