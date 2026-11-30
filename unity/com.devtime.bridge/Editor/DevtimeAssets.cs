// Notes which assets you saved or created, for the session's "worked on" list in Logbook.
using System.Collections.Generic;
using UnityEditor;

namespace Devtime.Bridge
{
    class DevtimeAssets : AssetPostprocessor
    {
        static void OnPostprocessAllAssets(string[] imported, string[] deleted, string[] moved, string[] movedFrom)
        {
            // Big batches are first imports, package installs or "Reimport All", not things you just worked on.
            if (imported.Length == 0 || imported.Length > 20) return;
            var paths = new List<string>();
            foreach (var p in imported)
            {
                if (!p.StartsWith("Assets/") || p.EndsWith(".meta") || AssetDatabase.IsValidFolder(p)) continue;
                paths.Add(p);
            }
            DevtimeBridge.AssetsSaved(paths);
        }
    }
}
