// Sends what the Unity Editor is doing to the Devtime app on this computer:
// play mode, compile / domain reload / enter-play waits, builds, console error counts, scenes and saved assets.
// Devtime writes its port and a random token to unity-bridge.json in its app data folder; we read that
// and POST JSON events to http://127.0.0.1:<port>/event. Events wait in SessionState (which survives
// domain reloads) until Devtime has them, so nothing is lost when scripts recompile.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEditor.Compilation;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.SceneManagement;

namespace Devtime.Bridge
{
    [InitializeOnLoad]
    public static class DevtimeBridge
    {
        public const string PackageVersion = "0.1.0";
        const string AppId = "dev.robertkent.devtime";

        const string QueueKey = "Devtime.Queue";
        const string InflightKey = "Devtime.Inflight";
        const string CompileKey = "Devtime.CompileStart";
        const string ReloadKey = "Devtime.ReloadStart";
        const string EnterPlayKey = "Devtime.EnterPlayStart";
        const string EnteringPlayKey = "Devtime.EnteringPlay";
        const string PlayingKey = "Devtime.Playing";
        const string BuildKey = "Devtime.BuildStart";
        const int MaxQueue = 500;

        /// <summary>Shown in Preferences → Devtime.</summary>
        public static string Status { get; private set; } = "Starting…";
        public static DateTime LastSent { get; private set; }

        public static bool Enabled
        {
            get => EditorPrefs.GetBool("Devtime.Enabled", true);
            set
            {
                EditorPrefs.SetBool("Devtime.Enabled", value);
                if (value) Hello();
            }
        }

        static UnityWebRequest request;
        static string requestBatch;
        static double nextSend, nextPing, nextCounts;
        static int errors, warnings;
        static int port;
        static string token;
        static DateTime bridgeFileTime;

        static DevtimeBridge()
        {
            // A request that was in flight when the domain reloaded never finished: send it again.
            // (Devtime ignores events it already has, by id.)
            var inflight = SessionState.GetString(InflightKey, "");
            if (inflight.Length > 0)
            {
                SessionState.SetString(InflightKey, "");
                var queue = SessionState.GetString(QueueKey, "");
                SessionState.SetString(QueueKey, queue.Length > 0 ? inflight + "\n" + queue : inflight);
            }

            // We're loading because a domain reload just finished.
            if (SessionState.GetBool(EnteringPlayKey, false))
                SessionState.EraseString(ReloadKey); // counted as part of entering play mode instead
            else
                Finish(ReloadKey, "reload");

            EditorApplication.update += Update;
            EditorApplication.playModeStateChanged += OnPlayMode;
            EditorApplication.quitting += () => Enqueue(Json("kind", "play", "on", false));
            CompilationPipeline.compilationStarted += _ => Mark(CompileKey);
            CompilationPipeline.compilationFinished += _ => Finish(CompileKey, "compile");
            CompilationPipeline.assemblyCompilationFinished += OnAssemblyCompiled;
            AssemblyReloadEvents.beforeAssemblyReload += () => Mark(ReloadKey);
            Application.logMessageReceived += OnLog;
            EditorSceneManager.activeSceneChangedInEditMode += (_, scene) => SendScene(scene);
            EditorSceneManager.sceneOpened += (scene, _) => SendScene(scene);
            EditorSceneManager.sceneSaved += SendScene;

            Hello();
        }

        // ---------- events ----------
        static void Hello()
        {
            var project = Path.GetFileName(Path.GetDirectoryName(Application.dataPath));
            Enqueue(Json("kind", "hello", "project", project, "product", Application.productName, "unity", Application.unityVersion,
                "package", PackageVersion, "playing", EditorApplication.isPlayingOrWillChangePlaymode));
            SendScene(SceneManager.GetActiveScene());
        }

        static void SendScene(Scene scene)
        {
            if (scene.IsValid() && !string.IsNullOrEmpty(scene.name) && !EditorApplication.isPlaying)
                Enqueue(Json("kind", "scene", "name", scene.name));
        }

        static void OnPlayMode(PlayModeStateChange change)
        {
            switch (change)
            {
                case PlayModeStateChange.ExitingEditMode:
                    Mark(EnterPlayKey);
                    SessionState.SetBool(EnteringPlayKey, true);
                    break;
                case PlayModeStateChange.EnteredPlayMode:
                    SessionState.SetBool(EnteringPlayKey, false);
                    Finish(EnterPlayKey, "enterplay");
                    SessionState.SetBool(PlayingKey, true);
                    Enqueue(Json("kind", "play", "on", true));
                    break;
                case PlayModeStateChange.ExitingPlayMode:
                    SessionState.SetBool(PlayingKey, false);
                    Enqueue(Json("kind", "play", "on", false));
                    break;
                case PlayModeStateChange.EnteredEditMode:
                    SessionState.SetBool(EnteringPlayKey, false);
                    SessionState.EraseString(EnterPlayKey);
                    break;
            }
        }

        static void OnAssemblyCompiled(string assembly, CompilerMessage[] messages)
        {
            foreach (var m in messages)
            {
                if (m.type == CompilerMessageType.Error) errors++;
                else if (m.type == CompilerMessageType.Warning) warnings++;
            }
        }

        static void OnLog(string condition, string stackTrace, LogType type)
        {
            if (type == LogType.Error || type == LogType.Exception || type == LogType.Assert) errors++;
            else if (type == LogType.Warning) warnings++;
        }

        /// <summary>Saved assets (called by DevtimeAssets).</summary>
        internal static void AssetsSaved(List<string> paths)
        {
            if (paths.Count > 0) Enqueue(Json("kind", "assets", "paths", paths.ToArray()));
        }

        /// <summary>A build finished (called by DevtimeBuilds).</summary>
        internal static void BuildStarted() => Mark(BuildKey);

        internal static void BuildFinished(string platform, string result, long bytes, int buildErrors, int buildWarnings)
        {
            var ms = Elapsed(BuildKey);
            SessionState.EraseString(BuildKey);
            Enqueue(Json("kind", "build", "eid", Guid.NewGuid().ToString("N"), "platform", platform, "result", result, "bytes", bytes, "ms", ms,
                "errors", buildErrors, "warnings", buildWarnings));
            nextSend = 0; // send right away
        }

        // ---------- timing helpers (SessionState keeps them across domain reloads) ----------
        static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        static void Mark(string key) => SessionState.SetString(key, NowMs().ToString(CultureInfo.InvariantCulture));

        static long Elapsed(string key)
        {
            var s = SessionState.GetString(key, "");
            return long.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out var start) ? Math.Max(0, NowMs() - start) : 0;
        }

        static void Finish(string key, string what)
        {
            if (SessionState.GetString(key, "").Length == 0) return;
            var ms = Elapsed(key);
            SessionState.EraseString(key);
            if (ms >= 200 && ms < 3_600_000)
                Enqueue(Json("kind", "wait", "eid", Guid.NewGuid().ToString("N"), "what", what, "ms", ms));
        }

        // ---------- queue ----------
        static void Enqueue(string json)
        {
            if (!Enabled) return;
            var queue = SessionState.GetString(QueueKey, "");
            queue = queue.Length > 0 ? queue + "\n" + json : json;
            var lines = queue.Split('\n');
            if (lines.Length > MaxQueue) queue = string.Join("\n", lines, lines.Length - MaxQueue, MaxQueue);
            SessionState.SetString(QueueKey, queue);
        }

        static void Update()
        {
            var now = EditorApplication.timeSinceStartup;

            // A build that ended without the "finished" callback failed or was cancelled.
            if (!BuildPipeline.isBuildingPlayer && SessionState.GetString(BuildKey, "").Length > 0 && Elapsed(BuildKey) > 2000)
            {
                var ms = Elapsed(BuildKey);
                SessionState.EraseString(BuildKey);
                Enqueue(Json("kind", "build", "eid", Guid.NewGuid().ToString("N"), "platform", DevtimeBuilds.Pretty(EditorUserBuildSettings.activeBuildTarget.ToString()),
                    "result", "Failed", "bytes", 0, "ms", ms, "errors", 0, "warnings", 0));
            }

            if (now >= nextCounts)
            {
                nextCounts = now + 60;
                if (errors > 0 || warnings > 0)
                {
                    Enqueue(Json("kind", "errors", "eid", Guid.NewGuid().ToString("N"), "errors", errors, "warnings", warnings));
                    errors = warnings = 0;
                }
            }

            if (request != null)
            {
                if (!request.isDone) return;
                var ok = request.result == UnityWebRequest.Result.Success;
                if (ok)
                {
                    SessionState.SetString(InflightKey, "");
                    LastSent = DateTime.Now;
                    Status = "Connected to Devtime";
                }
                else
                {
                    // Put the batch back in front of anything queued meanwhile, and look for Devtime again.
                    var queue = SessionState.GetString(QueueKey, "");
                    SessionState.SetString(QueueKey, queue.Length > 0 ? requestBatch + "\n" + queue : requestBatch);
                    SessionState.SetString(InflightKey, "");
                    Status = request.responseCode == 401 ? "Devtime restarted; reconnecting…" : "Devtime isn't running (open it to track Unity)";
                    port = 0;
                    nextSend = now + 10;
                }
                request.Dispose();
                request = null;
                requestBatch = null;
                return;
            }

            if (!Enabled)
            {
                Status = "Paused (turned off in Preferences → Devtime)";
                return;
            }
            if (now < nextSend) return;
            nextSend = now + 2;

            if (now >= nextPing)
            {
                nextPing = now + 30;
                if (SessionState.GetString(QueueKey, "").Length == 0) Enqueue(Json("kind", "ping", "playing", EditorApplication.isPlaying));
            }

            var pending = SessionState.GetString(QueueKey, "");
            if (pending.Length == 0) return;
            if (!FindDevtime())
            {
                Status = "Devtime isn't running (open it to track Unity)";
                nextSend = now + 10;
                return;
            }

            var lines = pending.Split('\n');
            var take = Math.Min(lines.Length, 100);
            requestBatch = string.Join("\n", lines, 0, take);
            SessionState.SetString(QueueKey, take < lines.Length ? string.Join("\n", lines, take, lines.Length - take) : "");
            SessionState.SetString(InflightKey, requestBatch);

            var body = Encoding.UTF8.GetBytes("[" + requestBatch.Replace("\n", ",") + "]");
            request = new UnityWebRequest("http://127.0.0.1:" + port + "/event", "POST")
            {
                uploadHandler = new UploadHandlerRaw(body) { contentType = "application/json" },
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = 3,
            };
            request.SetRequestHeader("Content-Type", "application/json");
            request.SetRequestHeader("Authorization", "Bearer " + token);
            request.SendWebRequest();
        }

        // ---------- finding Devtime ----------
        [Serializable]
        class BridgeFile
        {
            public int port;
            public string token;
        }

        public static string BridgeFilePath()
        {
            var home = Environment.GetEnvironmentVariable(Application.platform == RuntimePlatform.WindowsEditor ? "USERPROFILE" : "HOME") ?? "";
            string dir;
            switch (Application.platform)
            {
                case RuntimePlatform.WindowsEditor:
                    dir = Environment.GetEnvironmentVariable("APPDATA");
                    if (string.IsNullOrEmpty(dir)) dir = Path.Combine(home, "AppData", "Roaming");
                    break;
                case RuntimePlatform.OSXEditor:
                    dir = Path.Combine(home, "Library", "Application Support");
                    break;
                default:
                    dir = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
                    if (string.IsNullOrEmpty(dir)) dir = Path.Combine(home, ".local", "share");
                    break;
            }
            return Path.Combine(dir, AppId, "unity-bridge.json");
        }

        static bool FindDevtime()
        {
            var path = BridgeFilePath();
            try
            {
                if (!File.Exists(path))
                {
                    port = 0;
                    return false;
                }
                var time = File.GetLastWriteTimeUtc(path);
                if (port != 0 && time == bridgeFileTime) return true;
                var file = JsonUtility.FromJson<BridgeFile>(File.ReadAllText(path));
                if (file == null || file.port <= 0 || string.IsNullOrEmpty(file.token)) return false;
                port = file.port;
                token = file.token;
                bridgeFileTime = time;
                return true;
            }
            catch (Exception)
            {
                port = 0;
                return false;
            }
        }

        /// <summary>Preferences → Devtime → Send test.</summary>
        public static void SendTest()
        {
            port = 0;
            Hello();
            nextSend = 0;
        }

        // ---------- tiny JSON writer (keys and values in pairs) ----------
        internal static string Json(params object[] kv)
        {
            var sb = new StringBuilder("{");
            for (var i = 0; i + 1 < kv.Length; i += 2)
            {
                if (i > 0) sb.Append(',');
                Str(sb, (string)kv[i]);
                sb.Append(':');
                Value(sb, kv[i + 1]);
            }
            return sb.Append('}').ToString();
        }

        static void Value(StringBuilder sb, object v)
        {
            switch (v)
            {
                case null:
                    sb.Append("null");
                    break;
                case string s:
                    Str(sb, s);
                    break;
                case bool b:
                    sb.Append(b ? "true" : "false");
                    break;
                case int n:
                    sb.Append(n.ToString(CultureInfo.InvariantCulture));
                    break;
                case long n:
                    sb.Append(n.ToString(CultureInfo.InvariantCulture));
                    break;
                case double d:
                    sb.Append(d.ToString("0.###", CultureInfo.InvariantCulture));
                    break;
                case string[] arr:
                    sb.Append('[');
                    for (var i = 0; i < arr.Length; i++)
                    {
                        if (i > 0) sb.Append(',');
                        Str(sb, arr[i]);
                    }
                    sb.Append(']');
                    break;
                default:
                    Str(sb, v.ToString());
                    break;
            }
        }

        static void Str(StringBuilder sb, string s)
        {
            sb.Append('"');
            foreach (var c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
        }
    }
}
