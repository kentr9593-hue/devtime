// Tells Devtime about each player build: platform, result, size and how long it took.
using System.IO;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;

namespace Devtime.Bridge
{
    class DevtimeBuilds : IPreprocessBuildWithReport, IPostprocessBuildWithReport
    {
        public int callbackOrder => int.MaxValue;

        public void OnPreprocessBuild(BuildReport report) => DevtimeBridge.BuildStarted();

        public void OnPostprocessBuild(BuildReport report)
        {
            var s = report.summary;
            var bytes = (long)s.totalSize;
            var measured = SizeOnDisk(s.outputPath);
            if (measured > 0) bytes = measured;
            DevtimeBridge.BuildFinished(Pretty(s.platform.ToString()), "Succeeded", bytes, s.totalErrors, s.totalWarnings);
        }

        internal static string Pretty(string target)
        {
            switch (target)
            {
                case "StandaloneWindows":
                case "StandaloneWindows64": return "Windows";
                case "StandaloneLinux64": return "Linux";
                case "StandaloneOSX": return "Mac";
                case "iOS": return "iOS";
                case "Android": return "Android";
                case "WebGL": return "WebGL";
                default: return target;
            }
        }

        /// <summary>
        /// Size of what the build produced. A folder (Mac .app, WebGL) counts whole; for a player file
        /// (Game.exe, Game.x86_64) it adds Game_Data and the runtime files next to it, not the rest of the folder.
        /// </summary>
        static long SizeOnDisk(string path)
        {
            try
            {
                if (string.IsNullOrEmpty(path)) return 0;
                if (Directory.Exists(path)) return DirSize(path);
                if (!File.Exists(path)) return 0;
                long total = new FileInfo(path).Length;
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext == ".apk" || ext == ".aab") return total;
                var dir = Path.GetDirectoryName(path);
                var name = Path.GetFileNameWithoutExtension(path);
                var data = Path.Combine(dir, name + "_Data");
                if (Directory.Exists(data)) total += DirSize(data);
                foreach (var f in new[] { "UnityPlayer.dll", "UnityPlayer.so", "UnityCrashHandler64.exe", "UnityCrashHandler32.exe", "GameAssembly.dll", "GameAssembly.so", "baselib.dll" })
                {
                    var p = Path.Combine(dir, f);
                    if (File.Exists(p)) total += new FileInfo(p).Length;
                }
                var mono = Path.Combine(dir, "MonoBleedingEdge");
                if (Directory.Exists(mono)) total += DirSize(mono);
                return total;
            }
            catch (System.Exception)
            {
                return 0;
            }
        }

        static long DirSize(string dir)
        {
            long total = 0;
            foreach (var f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) total += new FileInfo(f).Length;
            return total;
        }
    }
}
