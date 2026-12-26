// Finding Moho on a PC, and merging the Tools palette list (_tool_list.txt).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace PopaiMohoTools
{
    static class Moho
    {
        /// <summary>
        /// Moho's custom content folder ("EditableFilesDir" in the newest Moho *.user.settings file).
        /// Scripts live in its Scripts subfolder. Null if Moho has never been opened on this PC.
        /// </summary>
        public static string FindContentFolder()
        {
            string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string root = Path.Combine(roaming, "Lost Marble");
            if (!Directory.Exists(root)) return null;
            var settings = new List<FileInfo>();
            foreach (string edition in new[] { "Moho Pro", "Moho Debut", "Moho" })
            {
                string dir = Path.Combine(root, edition);
                if (!Directory.Exists(dir)) continue;
                try
                {
                    foreach (string f in Directory.GetFiles(dir, "*.user.settings", SearchOption.AllDirectories))
                        settings.Add(new FileInfo(f));
                }
                catch (Exception) { }
            }
            foreach (var f in settings.OrderByDescending(x => x.Name.StartsWith("Moho Pro") ? 1 : 0).ThenByDescending(x => x.LastWriteTimeUtc))
            {
                try
                {
                    foreach (string line in File.ReadLines(f.FullName))
                    {
                        if (!line.StartsWith("\"EditableFilesDir\"")) continue;
                        int a = line.IndexOf('"', 18), b = line.LastIndexOf('"');
                        if (a < 0 || b <= a) continue;
                        string value = line.Substring(a + 1, b - a - 1).Replace("\\\\", "\\");
                        if (value.Length > 0 && Directory.Exists(value)) return value;
                    }
                }
                catch (Exception) { }
            }
            return null;
        }

        static IEnumerable<string> RegistryInstallDirs()
        {
            var views = new[] { RegistryView.Registry64, RegistryView.Registry32 };
            var hives = new[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser };
            foreach (var hive in hives)
                foreach (var view in views)
                {
                    var found = new List<string>();
                    try
                    {
                        using (var baseKey = RegistryKey.OpenBaseKey(hive, view))
                        using (var un = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"))
                        {
                            if (un == null) continue;
                            foreach (string name in un.GetSubKeyNames())
                            {
                                using (var k = un.OpenSubKey(name))
                                {
                                    if (k == null) continue;
                                    string display = k.GetValue("DisplayName") as string;
                                    string loc = k.GetValue("InstallLocation") as string;
                                    if (display != null && display.IndexOf("Moho", StringComparison.OrdinalIgnoreCase) >= 0 && !string.IsNullOrEmpty(loc))
                                        found.Add(loc.Trim('"'));
                                }
                            }
                        }
                    }
                    catch (Exception) { }
                    foreach (var f in found) yield return f;
                }
        }

        /// <summary>Moho's program folder (the one holding Resources\Support\Scripts), or null.</summary>
        public static string FindInstallDir()
        {
            string forced = Environment.GetEnvironmentVariable("POPAI_MOHO_DIR"); // for testing
            if (!string.IsNullOrEmpty(forced)) return Directory.Exists(forced) ? forced : null;
            var candidates = new List<string>(RegistryInstallDirs());
            foreach (var pf in new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86) })
            {
                if (string.IsNullOrEmpty(pf) || !Directory.Exists(pf)) continue;
                candidates.Add(Path.Combine(pf, "Moho 14"));
                try { candidates.AddRange(Directory.GetDirectories(pf, "Moho*").OrderBy(d => d.Length)); } catch (Exception) { }
            }
            foreach (var c in candidates)
                if (File.Exists(StockToolList(c))) return c;
            return null;
        }

        public static string StockScripts(string installDir) { return Path.Combine(installDir, "Resources", "Support", "Scripts"); }
        public static string StockToolList(string installDir) { return Path.Combine(StockScripts(installDir), "Tool", "_tool_list.txt"); }

        public static string Sha256(string path)
        {
            using (var sha = SHA256.Create())
            using (var f = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(f)).Replace("-", "");
        }

        public static bool IsRunning()
        {
            foreach (var p in System.Diagnostics.Process.GetProcesses())
            {
                try { if (p.ProcessName.StartsWith("Moho", StringComparison.OrdinalIgnoreCase)) return true; }
                catch (Exception) { }
            }
            return false;
        }

        // ---------- _tool_list.txt ----------

        static bool IsGroup(string t) { return t.StartsWith("group ") || t.StartsWith("group\t"); }

        /// <summary>The tool or button name on a list line, or null.</summary>
        public static string ToolName(string line)
        {
            string t = line.Trim();
            if (!(t.StartsWith("tool") || t.StartsWith("button"))) return null;
            var parts = t.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 2 || (parts[0] != "tool" && parts[0] != "button")) return null;
            return parts[1];
        }

        public static HashSet<string> Names(IEnumerable<string> lines)
        {
            var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var l in lines) { var n = ToolName(l); if (n != null) set.Add(n); }
            return set;
        }

        /// <summary>
        /// Lines the source PC added to Moho's own list, as "group header line" TAB "tool line",
        /// keeping only tools whose files are shipped.
        /// </summary>
        public static List<string> Additions(string[] custom, string[] stock, Func<string, bool> shipped)
        {
            var stockNames = Names(stock);
            var result = new List<string>();
            string group = "";
            foreach (string line in custom)
            {
                string t = line.Trim();
                if (IsGroup(t)) { group = t; continue; }
                string name = ToolName(line);
                if (name == null || stockNames.Contains(name) || !shipped(name)) continue;
                result.Add(group + "\t" + t);
            }
            return result;
        }

        /// <summary>Removes the given group headers when no tool follows them.</summary>
        public static string DropEmptyGroups(string text, HashSet<string> groups)
        {
            var lines = text.Replace("\r\n", "\n").Split('\n').ToList();
            for (int i = lines.Count - 1; i >= 0; i--)
            {
                string t = lines[i].Trim();
                if (!IsGroup(t) || !groups.Contains(t)) continue;
                bool hasTool = false;
                for (int j = i + 1; j < lines.Count && !IsGroup(lines[j].Trim()); j++)
                    if (ToolName(lines[j]) != null) { hasTool = true; break; }
                if (hasTool) continue;
                lines.RemoveAt(i);
                if (i > 0 && i - 1 < lines.Count && lines[i - 1].Trim().Length == 0 && (i >= lines.Count || lines[i].Trim().Length == 0)) lines.RemoveAt(i - 1);
            }
            while (lines.Count > 0 && lines[lines.Count - 1].Trim().Length == 0) lines.RemoveAt(lines.Count - 1);
            return string.Join("\r\n", lines) + "\r\n";
        }

        /// <summary>Add the additions to a tool list that lacks them; returns the new text.</summary>
        public static string Merge(string[] baseLines, IEnumerable<string> additions)
        {
            var lines = new List<string>(baseLines);
            var names = Names(lines);
            foreach (string add in additions)
            {
                int tab = add.IndexOf('\t');
                if (tab < 0) continue;
                string group = add.Substring(0, tab), tool = add.Substring(tab + 1);
                string name = ToolName(tool);
                if (name == null || names.Contains(name)) continue;
                names.Add(name);
                int header = -1;
                for (int i = 0; i < lines.Count; i++) if (lines[i].Trim() == group) { header = i; break; }
                if (header < 0)
                {
                    while (lines.Count > 0 && lines[lines.Count - 1].Trim().Length == 0) lines.RemoveAt(lines.Count - 1);
                    lines.Add("");
                    lines.Add(group);
                    lines.Add(tool);
                    continue;
                }
                int end = lines.Count;
                for (int i = header + 1; i < lines.Count; i++) if (IsGroup(lines[i].Trim())) { end = i; break; }
                int insert = end;
                while (insert > header + 1 && lines[insert - 1].Trim().Length == 0) insert--;
                lines.Insert(insert, tool);
            }
            return string.Join("\r\n", lines) + "\r\n";
        }
    }
}
