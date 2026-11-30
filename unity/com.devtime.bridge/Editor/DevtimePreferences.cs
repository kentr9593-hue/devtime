// Edit → Preferences → Devtime: connection status, pause, and a test button.
using UnityEditor;
using UnityEngine;

namespace Devtime.Bridge
{
    static class DevtimePreferences
    {
        [SettingsProvider]
        static SettingsProvider Create()
        {
            return new SettingsProvider("Preferences/Devtime", SettingsScope.User)
            {
                label = "Devtime",
                keywords = new[] { "Devtime", "time tracking", "devlog" },
                guiHandler = _ =>
                {
                    EditorGUILayout.Space();
                    EditorGUILayout.LabelField("Status", DevtimeBridge.Status);
                    if (DevtimeBridge.LastSent != default)
                        EditorGUILayout.LabelField("Last sent", DevtimeBridge.LastSent.ToString("t"));
                    EditorGUILayout.Space();
                    var on = EditorGUILayout.Toggle(new GUIContent("Send to Devtime", "Play mode, compile and build times, errors, scenes and saved assets go to the Devtime app on this computer."), DevtimeBridge.Enabled);
                    if (on != DevtimeBridge.Enabled) DevtimeBridge.Enabled = on;
                    EditorGUILayout.Space();
                    if (GUILayout.Button("Reconnect", GUILayout.Width(120))) DevtimeBridge.SendTest();
                    EditorGUILayout.Space();
                    EditorGUILayout.HelpBox("Devtime is found through:\n" + DevtimeBridge.BridgeFilePath() + "\nOnly 127.0.0.1 (this computer) is used. Package version " + DevtimeBridge.PackageVersion + ".", MessageType.None);
                },
            };
        }
    }
}
