// Edit → Preferences → Logbook: connection status, pause, and a test button.
using UnityEditor;
using UnityEngine;

namespace Devtime.Bridge
{
    static class DevtimePreferences
    {
        [SettingsProvider]
        static SettingsProvider Create()
        {
            return new SettingsProvider("Preferences/Logbook", SettingsScope.User)
            {
                label = "Logbook",
                keywords = new[] { "Logbook", "time tracking", "devlog" },
                guiHandler = _ =>
                {
                    EditorGUILayout.Space();
                    EditorGUILayout.LabelField("Status", DevtimeBridge.Status);
                    if (DevtimeBridge.LastSent != default)
                        EditorGUILayout.LabelField("Last sent", DevtimeBridge.LastSent.ToString("t"));
                    EditorGUILayout.Space();
                    var on = EditorGUILayout.Toggle(new GUIContent("Send to Logbook", "Play mode, compile and build times, errors, scenes and saved assets go to the Logbook app on this computer."), DevtimeBridge.Enabled);
                    if (on != DevtimeBridge.Enabled) DevtimeBridge.Enabled = on;
                    EditorGUILayout.Space();
                    if (GUILayout.Button("Reconnect", GUILayout.Width(120))) DevtimeBridge.SendTest();
                    EditorGUILayout.Space();
                    EditorGUILayout.HelpBox("Logbook is found through:\n" + DevtimeBridge.BridgeFilePath() + "\nOnly 127.0.0.1 (this computer) is used. Package version " + DevtimeBridge.PackageVersion + ".", MessageType.None);
                },
            };
        }
    }
}
