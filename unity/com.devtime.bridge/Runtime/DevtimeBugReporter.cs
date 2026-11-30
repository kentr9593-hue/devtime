// Logbook Bug Reporter: an in-game bug report window for playtesters.
// Press F8 (or call Open()), describe the bug, click Send: the report goes to a Discord channel through a
// webhook, with a screenshot, the scene, game version, platform, FPS and the last console lines.
// Add it to one object in your first scene; it stays alive across scene changes.

using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.SceneManagement;
#if DEVTIME_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Logbook
{
    [AddComponentMenu("Logbook/Logbook Bug Reporter")]
    [DisallowMultipleComponent]
    public class DevtimeBugReporter : MonoBehaviour
    {
        [Tooltip("Discord webhook link for your bug reports channel (Channel settings → Integrations → Webhooks → Copy Webhook URL). Anyone with your game files could find it, so use a channel that's only for reports.")]
        public string webhookUrl = "";

        [Tooltip("Key that opens the bug report window.")]
        public KeyCode key = KeyCode.F8;

        [Tooltip("Attach a screenshot of the game, taken right before the window opens.")]
        public bool includeScreenshot = true;

        [Tooltip("Freeze the game (Time.timeScale = 0) while the window is open.")]
        public bool pauseWhileOpen = true;

        [Tooltip("Only work in Development Builds and the Editor, not in release builds.")]
        public bool onlyInDevelopmentBuilds = false;

        [Tooltip("How many recent console lines to attach as log.txt.")]
        [Range(0, 200)]
        public int logLines = 50;

        public static DevtimeBugReporter Instance { get; private set; }
        public bool IsOpen => open;

        bool open;
        bool sending;
        bool focusText;
        string description = "";
        string playerName = "";
        string status = "";
        Texture2D screenshot;
        float savedTimeScale = 1f;
        CursorLockMode savedLock;
        bool savedCursor;
        float fps;
        readonly Queue<string> logs = new Queue<string>();
        GUIStyle titleStyle, textStyle, areaStyle, buttonStyle, smallStyle;

        void Awake()
        {
            if (Instance != null && Instance != this)
            {
                Destroy(this);
                return;
            }
            if (onlyInDevelopmentBuilds && !Debug.isDebugBuild && !Application.isEditor)
            {
                Destroy(this);
                return;
            }
            Instance = this;
            if (transform.parent != null) transform.SetParent(null, false);
            DontDestroyOnLoad(gameObject);
            playerName = PlayerPrefs.GetString("Devtime.BugReporter.Name", "");
            Application.logMessageReceived += OnLog;
        }

        void OnDestroy()
        {
            if (Instance != this) return;
            Application.logMessageReceived -= OnLog;
            Instance = null;
            if (open) Close();
        }

        void OnLog(string condition, string stackTrace, LogType type)
        {
            if (logLines <= 0) return;
            var line = $"[{DateTime.Now:HH:mm:ss}] {type}: {condition}";
            if (type == LogType.Exception && !string.IsNullOrEmpty(stackTrace))
                line += "\n" + stackTrace.Trim();
            logs.Enqueue(line);
            while (logs.Count > logLines) logs.Dequeue();
        }

        void Update()
        {
            var dt = Time.unscaledDeltaTime;
            if (dt > 0) fps = fps <= 0 ? 1f / dt : Mathf.Lerp(fps, 1f / dt, 0.05f);
            if (!open && !sending && KeyPressed()) Open();
        }

        bool KeyPressed()
        {
#if DEVTIME_INPUT_SYSTEM && ENABLE_INPUT_SYSTEM
            var kb = Keyboard.current;
            if (kb != null && Enum.TryParse(key.ToString(), out Key k) && k != Key.None)
            {
                var control = kb[k];
                if (control != null && control.wasPressedThisFrame) return true;
            }
#endif
#if ENABLE_LEGACY_INPUT_MANAGER
            if (Input.GetKeyDown(key)) return true;
#endif
            return false;
        }

        /// <summary>Open the window (hook this to your own pause-menu button if you like).</summary>
        public void Open()
        {
            if (open || sending) return;
            if (!ValidWebhook(webhookUrl))
            {
                Debug.LogWarning("Logbook Bug Reporter: paste a Discord webhook link (https://discord.com/api/webhooks/…) into the Webhook Url field.");
                return;
            }
            StartCoroutine(OpenAfterScreenshot());
        }

        IEnumerator OpenAfterScreenshot()
        {
            if (includeScreenshot)
            {
                yield return new WaitForEndOfFrame();
                if (screenshot != null) Destroy(screenshot);
                screenshot = ScreenCapture.CaptureScreenshotAsTexture();
            }
            open = true;
            focusText = true;
            status = "";
            savedLock = Cursor.lockState;
            savedCursor = Cursor.visible;
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
            if (pauseWhileOpen)
            {
                savedTimeScale = Time.timeScale;
                Time.timeScale = 0f;
            }
        }

        public void Close()
        {
            open = false;
            Cursor.lockState = savedLock;
            Cursor.visible = savedCursor;
            if (pauseWhileOpen) Time.timeScale = savedTimeScale;
        }

        static bool ValidWebhook(string url)
        {
            if (string.IsNullOrEmpty(url)) return false;
            url = url.Trim();
            return url.StartsWith("https://discord.com/api/webhooks/") || url.StartsWith("https://discordapp.com/api/webhooks/")
                || url.StartsWith("https://canary.discord.com/api/webhooks/") || url.StartsWith("https://ptb.discord.com/api/webhooks/");
        }

        void OnGUI()
        {
            if (!open) return;
            if (titleStyle == null) MakeStyles();

            // Scale with the screen so it's readable at 720p and 4K alike.
            var scale = Mathf.Max(0.75f, Screen.height / 1080f);
            var saved = GUI.matrix;
            GUI.matrix = Matrix4x4.TRS(Vector3.zero, Quaternion.identity, new Vector3(scale, scale, 1));
            var w = 640f;
            var h = 470f;
            var sw = Screen.width / scale;
            var sh = Screen.height / scale;
            var rect = new Rect((sw - w) / 2, (sh - h) / 2, w, h);

            GUI.color = new Color(0, 0, 0, 0.6f);
            GUI.DrawTexture(new Rect(0, 0, sw, sh), Texture2D.whiteTexture);
            GUI.color = Color.white;
            GUI.Box(rect, GUIContent.none);
            GUI.Box(rect, GUIContent.none);

            GUILayout.BeginArea(new Rect(rect.x + 20, rect.y + 16, w - 40, h - 32));
            GUILayout.Label("Report a bug", titleStyle);
            GUILayout.Label("What happened? What did you expect to happen?", textStyle);
            GUI.SetNextControlName("DevtimeBugText");
            description = GUILayout.TextArea(description, 1500, areaStyle, GUILayout.Height(190));
            GUILayout.Space(8);
            GUILayout.BeginHorizontal();
            GUILayout.Label("Your name (optional)", textStyle, GUILayout.Width(190));
            playerName = GUILayout.TextField(playerName, 40, areaStyle);
            GUILayout.EndHorizontal();
            GUILayout.Space(6);
            GUILayout.Label(Summary(), smallStyle);
            if (!string.IsNullOrEmpty(status)) GUILayout.Label(status, textStyle);
            GUILayout.FlexibleSpace();
            GUILayout.BeginHorizontal();
            GUILayout.FlexibleSpace();
            GUI.enabled = !sending;
            if (GUILayout.Button("Cancel", buttonStyle, GUILayout.Width(130), GUILayout.Height(40))) Close();
            GUI.enabled = !sending && description.Trim().Length > 0;
            if (GUILayout.Button(sending ? "Sending…" : "Send", buttonStyle, GUILayout.Width(130), GUILayout.Height(40))) StartCoroutine(Send());
            GUI.enabled = true;
            GUILayout.EndHorizontal();
            GUILayout.EndArea();
            if (focusText && Event.current.type == EventType.Repaint)
            {
                GUI.FocusControl("DevtimeBugText");
                focusText = false;
            }

            var e = Event.current;
            if (e.type == EventType.KeyDown && e.keyCode == KeyCode.Escape && !sending)
            {
                Close();
                e.Use();
            }
            GUI.matrix = saved;
        }

        void MakeStyles()
        {
            titleStyle = new GUIStyle(GUI.skin.label) { fontSize = 26, fontStyle = FontStyle.Bold };
            textStyle = new GUIStyle(GUI.skin.label) { fontSize = 17, wordWrap = true };
            smallStyle = new GUIStyle(GUI.skin.label) { fontSize = 14, wordWrap = true };
            smallStyle.normal.textColor = new Color(0.75f, 0.75f, 0.75f);
            areaStyle = new GUIStyle(GUI.skin.textArea) { fontSize = 17, wordWrap = true, padding = new RectOffset(8, 8, 6, 6) };
            buttonStyle = new GUIStyle(GUI.skin.button) { fontSize = 18 };
        }

        string Summary()
        {
            var scene = SceneManager.GetActiveScene().name;
            return $"Sent with it: {(screenshot != null ? "screenshot, " : "")}scene \"{scene}\", version {Application.version}, {Platform()}, {Mathf.RoundToInt(fps)} FPS{(logLines > 0 ? ", recent log lines" : "")}.";
        }

        static string Platform()
        {
            return $"{Application.platform} · {SystemInfo.operatingSystem} · {SystemInfo.graphicsDeviceName} · {Screen.width}x{Screen.height}";
        }

        IEnumerator Send()
        {
            sending = true;
            status = "";
            PlayerPrefs.SetString("Devtime.BugReporter.Name", playerName.Trim());

            var text = description.Trim();
            var who = playerName.Trim().Length > 0 ? playerName.Trim() : "A playtester";
            var content = new StringBuilder();
            content.Append("🐞 **Bug report** from ").Append(Clean(who)).Append(" · ").Append(Clean(Application.productName)).Append(' ').Append(Clean(Application.version)).Append('\n');
            foreach (var line in text.Split('\n')) content.Append("> ").Append(Clean(line)).Append('\n');
            content.Append("Scene `").Append(Clean(SceneManager.GetActiveScene().name)).Append("` · ").Append(Mathf.RoundToInt(fps).ToString(CultureInfo.InvariantCulture)).Append(" FPS · ")
                .Append(Clean(Platform()));
            var message = content.ToString();
            if (message.Length > 1900) message = message.Substring(0, 1900) + "…";

            var payload = "{\"username\":\"Bug report\",\"allowed_mentions\":{\"parse\":[]},\"content\":" + JsonString(message) + "}";
            var form = new WWWForm();
            form.AddField("payload_json", payload);
            var n = 0;
            if (screenshot != null)
            {
                var jpg = screenshot.EncodeToJPG(85);
                form.AddBinaryData($"files[{n++}]", jpg, "screenshot.jpg", "image/jpeg");
            }
            if (logs.Count > 0)
            {
                var log = Encoding.UTF8.GetBytes(string.Join("\n", logs.ToArray()));
                form.AddBinaryData($"files[{n++}]", log, "log.txt", "text/plain");
            }

            using (var req = UnityWebRequest.Post(webhookUrl.Trim(), form))
            {
                req.timeout = 30;
                yield return req.SendWebRequest();
                if (req.result == UnityWebRequest.Result.Success)
                {
                    description = "";
                    status = "";
                    sending = false;
                    Close();
                    yield break;
                }
                status = req.responseCode == 429 ? "Too many reports right now. Wait a minute and try again." : $"Couldn't send it ({req.error}). Check your internet and try again.";
            }
            sending = false;
        }

        /// <summary>Keep player text from pinging people or breaking the message's formatting.</summary>
        static string Clean(string s)
        {
            return (s ?? "").Replace("@", "@​").Replace("`", "'");
        }

        static string JsonString(string s)
        {
            var sb = new StringBuilder("\"");
            foreach (var c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            return sb.Append('"').ToString();
        }
    }
}
