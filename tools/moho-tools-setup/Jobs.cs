// What gets packed on the source PC, and how it is installed on the other PC.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace PopaiMohoTools
{
    sealed class PackItem
    {
        public string PakPath;   // scripts/... override/... engine/...
        public string Source;    // full path on this PC
        public long Length;
        public bool Compress;
    }

    sealed class PackPlan
    {
        public string ContentFolder, ScriptsRoot, EngineRoot, InstallDir;
        public readonly List<PackItem> Items = new List<PackItem>();
        public readonly List<string> Tools = new List<string>();     // what the other person gets (for display)
        public readonly List<string> LeftOut = new List<string>();   // what is not shared, and why
        public readonly Dictionary<string, string> Meta = new Dictionary<string, string>();
        public bool HasEngine;
        public long ScriptBytes, EngineBytes;
        public long TotalBytes { get { return ScriptBytes + EngineBytes; } }
    }

    static class Packer
    {
        public const string EngineFolderName = "MohoAILipsync";

        public static string LocalEngineRoot()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), EngineFolderName);
        }

        static string Rel(string root, string full)
        {
            return full.Substring(root.TrimEnd('\\', '/').Length + 1).Replace('\\', '/');
        }

        static long RealLength(string path)
        {
            // Opening follows symbolic links (the Hugging Face cache uses them); FileInfo.Length would not.
            using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) return f.Length;
        }

        static bool IsBackupName(string name)
        {
            string n = name.ToLowerInvariant();
            return n.Contains(".before-") || n.EndsWith(".backup") || n.EndsWith(".bak") || n.EndsWith(".orig") || n.Contains(".backup.");
        }

        static string Title(string luaPath)
        {
            try
            {
                string text = File.ReadAllText(luaPath);
                var m = Regex.Match(text, @":Name\(\)\s*(?:\r?\n\s*)?return\s*""([^""]+)""");
                if (m.Success) return m.Groups[1].Value;
            }
            catch (Exception) { }
            return Path.GetFileNameWithoutExtension(luaPath);
        }

        public static PackPlan Plan(string contentFolder, Action<string> status)
        {
            var plan = new PackPlan();
            plan.ContentFolder = contentFolder;
            plan.ScriptsRoot = Path.Combine(contentFolder, "Scripts");
            plan.InstallDir = Moho.FindInstallDir();
            if (!Directory.Exists(plan.ScriptsRoot)) throw new DirectoryNotFoundException("There is no Scripts folder in " + contentFolder);

            status("Looking at your Moho scripts…");
            string root = plan.ScriptsRoot;
            string stockTool = plan.InstallDir != null ? Path.Combine(Moho.StockScripts(plan.InstallDir), "Tool") : null;

            // The Vitruvian Off tool uses one layer script; older test copies are not shared.
            string vitruvian = null;
            string vitTool = Path.Combine(root, "Tool", "Popai_VitruvianSwitch.lua");
            if (File.Exists(vitTool))
            {
                var m = Regex.Match(File.ReadAllText(vitTool), @"LAYER_SCRIPT\s*=\s*""([^""]+)""");
                if (m.Success) vitruvian = m.Groups[1].Value;
            }

            var overrides = new List<string>();
            var shippedTools = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool leftMagic = false, leftMocap = false, leftOld = false;
            var files = Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories).OrderBy(f => f, StringComparer.OrdinalIgnoreCase).ToList();

            // Moho tools replaced by a changed copy (same file name as one of Moho's own tools).
            var overrideStems = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var f in files)
            {
                string rel = Rel(root, f);
                if (rel.StartsWith("Tool/", StringComparison.OrdinalIgnoreCase) && rel.EndsWith(".lua", StringComparison.OrdinalIgnoreCase) && rel.IndexOf('/', 5) < 0
                    && stockTool != null && File.Exists(Path.Combine(stockTool, Path.GetFileName(f))))
                    overrideStems.Add(Path.GetFileNameWithoutExtension(f));
            }

            foreach (var f in files)
            {
                string rel = Rel(root, f);
                string name = Path.GetFileName(f);
                string lower = rel.ToLowerInvariant();
                if (lower.Contains("magic_vfx_pro")) { leftMagic = true; continue; }
                if (lower.Contains("popai_mocap")) { leftMocap = true; continue; }
                if (IsBackupName(name) || name.StartsWith("_tool_list", StringComparison.OrdinalIgnoreCase) || lower.StartsWith("_popai_backup")) continue;
                if (lower.StartsWith("scriptresources/popai/popai_vitruvianoff") && vitruvian != null && !name.Equals(vitruvian, StringComparison.OrdinalIgnoreCase)) { leftOld = true; continue; }
                if (name.Equals("desktop.ini", StringComparison.OrdinalIgnoreCase) || name.Equals("Thumbs.db", StringComparison.OrdinalIgnoreCase)) continue;

                bool isOverride = false;
                if (lower.StartsWith("tool/") && lower.IndexOf('/', 5) < 0)
                    foreach (var stem in overrideStems)
                    {
                        string n = Path.GetFileNameWithoutExtension(name);
                        if (n.Equals(stem, StringComparison.OrdinalIgnoreCase) || n.StartsWith(stem + "_", StringComparison.OrdinalIgnoreCase) || n.StartsWith(stem + "@", StringComparison.OrdinalIgnoreCase))
                        { isOverride = true; break; }
                    }

                var item = new PackItem { PakPath = (isOverride ? "override/" : "scripts/") + rel, Source = f, Length = RealLength(f), Compress = true };
                plan.Items.Add(item);
                plan.ScriptBytes += item.Length;

                if (lower.EndsWith(".lua") && (lower.StartsWith("tool/") || lower.StartsWith("menu/")) && lower.Count(c => c == '/') <= 2)
                {
                    if (lower.StartsWith("tool/")) shippedTools.Add(Path.GetFileNameWithoutExtension(name));
                    if (isOverride) overrides.Add(rel);
                    else plan.Tools.Add(Title(f) + (lower.StartsWith("menu/") ? "  (menu: " + rel.Split('/')[1] + ")" : ""));
                }
            }

            if (leftMagic) plan.LeftOut.Add("Magic VFX Pro: a paid script whose licence does not allow sharing it.");
            if (leftMocap) plan.LeftOut.Add("Popai Mocap: left out as you asked.");
            if (leftOld) plan.LeftOut.Add("Old test copies of the Vitruvian Off layer script (only the one in use is shared).");
            plan.LeftOut.Add("Backup copies (.before-…, .backup) of your scripts.");

            // Changed copies of Moho's own tools: only installed where Moho's original is the same file.
            var ov = new StringBuilder();
            foreach (var rel in overrides)
            {
                string stock = Path.Combine(stockTool, Path.GetFileName(rel));
                ov.Append(rel).Append('\t').Append(Moho.Sha256(stock)).Append('\n');
                plan.Tools.Add(Title(Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar))) + "  (Moho's tool with your extra button, optional)");
            }
            plan.Meta["meta/overrides.txt"] = ov.ToString();

            // Tools palette entries.
            string customList = Path.Combine(root, "Tool", "_tool_list.txt");
            if (File.Exists(customList))
            {
                string[] custom = File.ReadAllLines(customList);
                string[] stock = plan.InstallDir != null ? File.ReadAllLines(Moho.StockToolList(plan.InstallDir)) : new string[0];
                plan.Meta["meta/toollist.txt"] = string.Join("\n", Moho.Additions(custom, stock, n => shippedTools.Contains(n)));
                plan.Meta["meta/fallback_tool_list.txt"] = string.Join("\r\n", custom);
            }

            // The AI engine used by Popai AI LipSync (Meta MMS), copied as it is on this PC.
            string engine = LocalEngineRoot();
            plan.EngineRoot = engine;
            string model = Path.Combine(engine, "models", "mms", "models--facebook--mms-1b-all");
            plan.HasEngine = File.Exists(Path.Combine(engine, "venv", "Scripts", "python.exe")) && Directory.Exists(Path.Combine(model, "snapshots"));
            if (plan.HasEngine)
            {
                status("Measuring the lipsync AI (this takes a moment)…");
                var engineFiles = new List<string>();
                foreach (var top in new[] { "python", "venv" })
                    engineFiles.AddRange(Directory.EnumerateFiles(Path.Combine(engine, top), "*", SearchOption.AllDirectories));
                engineFiles.AddRange(Directory.GetFiles(engine, "*.py"));
                foreach (var tag in new[] { "CACHEDIR.TAG", "ready.txt", "ready-sna.txt" })
                {
                    string p = Path.Combine(engine, "models", "mms", tag);
                    if (File.Exists(p)) engineFiles.Add(p);
                }
                foreach (var sub in new[] { "refs", "snapshots", ".no_exist" })
                {
                    string d = Path.Combine(model, sub);
                    if (Directory.Exists(d)) engineFiles.AddRange(Directory.EnumerateFiles(d, "*", SearchOption.AllDirectories));
                }
                foreach (var f in engineFiles)
                {
                    string rel = Rel(engine, f);
                    if (rel.Contains("/__pycache__/") || rel.EndsWith(".pyc", StringComparison.OrdinalIgnoreCase)) continue;
                    var item = new PackItem { PakPath = "engine/" + rel, Source = f, Length = RealLength(f), Compress = true };
                    plan.Items.Add(item);
                    plan.EngineBytes += item.Length;
                }
                plan.Tools.Add("Popai AI LipSync engine: Meta MMS model (Shona + English), Python and its libraries");
            }
            plan.Meta["meta/info.txt"] =
                "Version=1\n" +
                "Created=" + DateTime.Now.ToString("yyyy-MM-dd HH:mm") + "\n" +
                "SourceEngineRoot=" + engine + "\n" +
                "ScriptBytes=" + plan.ScriptBytes + "\n" +
                "EngineBytes=" + (plan.HasEngine ? plan.EngineBytes : 0) + "\n" +
                "Tools=" + string.Join("|", plan.Tools) + "\n";
            return plan;
        }

        public static void Write(PackPlan plan, string outDir, Action<long, long, string> progress)
        {
            Directory.CreateDirectory(outDir);
            foreach (var old in Directory.GetFiles(outDir, Pak.BaseName + ".*")) File.Delete(old);
            string oldExe = Path.Combine(outDir, "Install Popai Moho Tools.exe");
            if (File.Exists(oldExe)) File.Delete(oldExe);
            long done = 0, total = plan.TotalBytes;
            using (var w = new PartWriter(Path.Combine(outDir, Pak.BaseName), Pak.PartSize))
            {
                Pak.WriteHeader(w);
                foreach (var kv in plan.Meta) Pak.WriteBytes(w, kv.Key, Encoding.UTF8.GetBytes(kv.Value));
                foreach (var item in plan.Items)
                {
                    progress(done, total, item.PakPath);
                    using (var src = new FileStream(item.Source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 20))
                    {
                        long before = done;
                        Pak.WriteEntry(w, item.PakPath, src, item.Length, item.Compress, n =>
                        {
                            done += n;
                            if (done - before > (64 << 20)) { before = done; progress(done, total, item.PakPath); }
                        });
                    }
                }
                Pak.WriteEnd(w);
                w.Dispose();
                var list = new StringBuilder();
                foreach (var part in w.Parts) list.Append(Path.GetFileName(part)).Append('\t').Append(new FileInfo(part).Length).Append("\r\n");
                File.WriteAllText(Path.Combine(outDir, Pak.BaseName + ".txt"), list.ToString(), Encoding.ASCII);
            }
            progress(total, total, "");
        }
    }

    sealed class InstallInfo
    {
        public readonly Dictionary<string, string> Meta = new Dictionary<string, string>();
        public List<string> Parts;
        public long PakBytes, EngineBytes, ScriptBytes;
        public string SourceEngineRoot;
        public List<string> Tools = new List<string>();
        public List<string[]> Overrides = new List<string[]>(); // rel, stock hash on the source PC
    }

    static class Installer
    {
        public static string PakBase(string dir) { return Path.Combine(dir, Pak.BaseName); }

        public static bool HasPackage(string dir) { return File.Exists(PakBase(dir) + ".001"); }

        /// <summary>Checks the part list written next to the package; returns a problem or null.</summary>
        public static string CheckParts(string dir)
        {
            string list = PakBase(dir) + ".txt";
            if (!File.Exists(list)) return null;
            foreach (var line in File.ReadAllLines(list))
            {
                var p = line.Split('\t');
                if (p.Length != 2) continue;
                string path = Path.Combine(dir, p[0]);
                long size;
                if (!File.Exists(path)) return p[0] + " is missing from this folder. Copy all the PopaiMohoTools.pak files together.";
                if (long.TryParse(p[1], out size) && new FileInfo(path).Length != size)
                    return p[0] + " is incomplete (it may still be copying). Copy it again.";
            }
            return null;
        }

        public static InstallInfo ReadInfo(string dir)
        {
            string problem = CheckParts(dir);
            if (problem != null) throw new IOException(problem);
            var info = new InstallInfo();
            info.Parts = PartReader.FindParts(PakBase(dir));
            foreach (var p in info.Parts) info.PakBytes += new FileInfo(p).Length;
            using (var r = new PartReader(info.Parts))
            {
                Pak.ReadHeader(r);
                while (true)
                {
                    var e = Pak.Next(r);
                    if (e == null || !e.Path.StartsWith("meta/")) break;
                    using (var ms = new MemoryStream())
                    {
                        Pak.Extract(r, e, ms);
                        info.Meta[e.Path] = Encoding.UTF8.GetString(ms.ToArray());
                    }
                }
            }
            string text;
            if (info.Meta.TryGetValue("meta/info.txt", out text))
                foreach (var line in text.Split('\n'))
                {
                    int eq = line.IndexOf('=');
                    if (eq < 0) continue;
                    string k = line.Substring(0, eq), v = line.Substring(eq + 1).TrimEnd('\r');
                    if (k == "SourceEngineRoot") info.SourceEngineRoot = v;
                    else if (k == "EngineBytes") long.TryParse(v, out info.EngineBytes);
                    else if (k == "ScriptBytes") long.TryParse(v, out info.ScriptBytes);
                    else if (k == "Tools") info.Tools = v.Split(new[] { '|' }, StringSplitOptions.RemoveEmptyEntries).ToList();
                }
            if (info.Meta.TryGetValue("meta/overrides.txt", out text))
                foreach (var line in text.Split('\n'))
                {
                    var p = line.Split('\t');
                    if (p.Length == 2 && p[0].Length > 0) info.Overrides.Add(p);
                }
            return info;
        }

        /// <summary>True when every replaced Moho tool matches Moho's original on this PC.</summary>
        public static bool OverridesCompatible(InstallInfo info, string installDir, out string reason)
        {
            reason = null;
            if (info.Overrides.Count == 0) { reason = "none"; return false; }
            if (installDir == null) { reason = "Moho's program folder was not found."; return false; }
            foreach (var o in info.Overrides)
            {
                string stock = Path.Combine(Moho.StockScripts(installDir), o[0].Replace('/', Path.DirectorySeparatorChar));
                if (!File.Exists(stock) || !string.Equals(Moho.Sha256(stock), o[1], StringComparison.OrdinalIgnoreCase))
                {
                    reason = "this PC has a different Moho version, so Moho's own tools are kept.";
                    return false;
                }
            }
            return true;
        }

        public static string EngineRoot() { return Packer.LocalEngineRoot(); }

        public static void Run(string dir, InstallInfo info, string contentFolder, bool installOverrides, Action<long, long, string> progress, Action<string> log)
        {
            string scripts = Path.Combine(contentFolder, "Scripts");
            string engine = EngineRoot();
            string backup = Path.Combine(scripts, "_popai_backup_" + DateTime.Now.ToString("yyyyMMdd-HHmmss"));
            int backedUp = 0, written = 0;

            using (var r = new PartReader(info.Parts))
            {
                Pak.ReadHeader(r);
                while (true)
                {
                    var e = Pak.Next(r);
                    if (e == null) break;
                    progress(r.BytesRead, info.PakBytes, e.Path);
                    string dest = null;
                    bool isScript = false;
                    if (e.Path.StartsWith("scripts/")) { dest = Path.Combine(scripts, e.Path.Substring(8).Replace('/', Path.DirectorySeparatorChar)); isScript = true; }
                    else if (e.Path.StartsWith("override/") && installOverrides) { dest = Path.Combine(scripts, e.Path.Substring(9).Replace('/', Path.DirectorySeparatorChar)); isScript = true; }
                    else if (e.Path.StartsWith("engine/")) dest = Path.Combine(engine, e.Path.Substring(7).Replace('/', Path.DirectorySeparatorChar));
                    if (dest == null) { Pak.Extract(r, e, null); continue; }

                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    if (isScript && File.Exists(dest))
                    {
                        string b = Path.Combine(backup, e.Path.Substring(e.Path.IndexOf('/') + 1).Replace('/', Path.DirectorySeparatorChar));
                        Directory.CreateDirectory(Path.GetDirectoryName(b));
                        File.Copy(dest, b, true);
                        backedUp++;
                    }
                    else if (File.Exists(dest)) File.SetAttributes(dest, FileAttributes.Normal);
                    string tmp = dest + ".popai-new";
                    try
                    {
                        using (var f = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20))
                            Pak.Extract(r, e, f);
                    }
                    catch (Exception)
                    {
                        try { File.Delete(tmp); } catch (Exception) { }
                        throw;
                    }
                    if (File.Exists(dest)) File.Delete(dest);
                    File.Move(tmp, dest);
                    written++;
                }
            }
            log("Copied " + written + " files.");

            // Tools palette: add the Popai tools to this PC's list.
            string toolDir = Path.Combine(scripts, "Tool");
            string listPath = Path.Combine(toolDir, "_tool_list.txt");
            string additions;
            if (info.Meta.TryGetValue("meta/toollist.txt", out additions))
            {
                string installDir = Moho.FindInstallDir();
                string[] baseLines;
                if (File.Exists(listPath)) baseLines = File.ReadAllLines(listPath);
                else if (installDir != null) baseLines = File.ReadAllLines(Moho.StockToolList(installDir));
                else
                {
                    string fallback;
                    info.Meta.TryGetValue("meta/fallback_tool_list.txt", out fallback);
                    baseLines = (fallback ?? "").Split(new[] { "\r\n", "\n" }, StringSplitOptions.None);
                }
                string merged = Moho.Merge(baseLines, additions.Split('\n').Where(l => l.Length > 0));
                if (File.Exists(listPath))
                {
                    Directory.CreateDirectory(Path.Combine(backup, "Tool"));
                    File.Copy(listPath, Path.Combine(backup, "Tool", "_tool_list.txt"), true);
                    backedUp++;
                }
                Directory.CreateDirectory(toolDir);
                File.WriteAllText(listPath, merged, new UTF8Encoding(false));
                log("Added the Popai tools to Moho's Tools panel.");
            }
            if (backedUp > 0) log("Files that were replaced are saved in " + backup);

            // Point the copied Python environment at its new location.
            string cfg = Path.Combine(engine, "venv", "pyvenv.cfg");
            if (File.Exists(cfg))
            {
                string text = File.ReadAllText(cfg);
                if (!string.IsNullOrEmpty(info.SourceEngineRoot))
                    text = Regex.Replace(text, Regex.Escape(info.SourceEngineRoot), engine.Replace("$", "$$"), RegexOptions.IgnoreCase);
                var lines = text.Split(new[] { "\r\n", "\n" }, StringSplitOptions.None).ToList();
                string py = Path.Combine(engine, "python");
                for (int i = 0; i < lines.Count; i++)
                {
                    if (lines[i].StartsWith("home ")) lines[i] = "home = " + py;
                    else if (lines[i].StartsWith("executable ")) lines[i] = "executable = " + Path.Combine(py, "python.exe");
                    else if (lines[i].StartsWith("command ")) lines[i] = "command = " + Path.Combine(py, "python.exe") + " -m venv " + Path.Combine(engine, "venv");
                }
                File.WriteAllText(cfg, string.Join("\r\n", lines), new UTF8Encoding(false));
            }
        }

        /// <summary>Starts the copied Python and loads the AI libraries. Returns null when it works.</summary>
        public static string TestEngine()
        {
            string python = Path.Combine(EngineRoot(), "venv", "Scripts", "python.exe");
            if (!File.Exists(python)) return "The lipsync AI was not installed.";
            var psi = new ProcessStartInfo(python, "-B -c \"import torch, transformers, av, numpy; print('ok')\"")
            {
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
                WorkingDirectory = EngineRoot(),
            };
            psi.EnvironmentVariables["HF_HUB_OFFLINE"] = "1";
            psi.EnvironmentVariables["PYTHONUTF8"] = "1";
            using (var p = Process.Start(psi))
            {
                var err = p.StandardError.ReadToEndAsync();
                var output = p.StandardOutput.ReadToEndAsync();
                if (!p.WaitForExit(240000)) { try { p.Kill(); } catch (Exception) { } return "The lipsync AI took too long to start."; }
                if (p.ExitCode == 0 && output.Result.Contains("ok")) return null;
                string e = err.Result.Trim();
                var last = e.Split('\n').LastOrDefault(l => l.Trim().Length > 0);
                return "The lipsync AI could not start: " + (last ?? ("exit code " + p.ExitCode));
            }
        }
    }
}
