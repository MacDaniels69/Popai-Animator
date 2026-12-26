// Popai Moho Tools: one window, two jobs.
//  - Next to a package (PopaiMohoTools.pak.001 ...): installs the tools on this PC.
//  - Anywhere else: makes an installer folder from the tools on this PC.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace PopaiMohoTools
{
    sealed class MainForm : Form
    {
        static readonly Color Accent = Color.FromArgb(214, 40, 40);
        const string InstallerExeName = "Install Popai Moho Tools.exe";

        readonly string exeDir = Path.GetDirectoryName(Application.ExecutablePath);
        readonly bool installMode;
        readonly Label title = new Label(), subtitle = new Label(), status = new Label(), folderLabel = new Label();
        readonly TextBox details = new TextBox(), folder = new TextBox();
        readonly Button browse = new Button(), action = new Button(), close = new Button();
        readonly CheckBox overrides = new CheckBox();
        readonly TextBox keyBox = new TextBox();
        readonly Label keyLabel = new Label();
        readonly Button adminButton = new Button();
        readonly ProgressBar bar = new ProgressBar();
        PackPlan plan;
        InstallInfo info;
        bool busy;

        public MainForm()
        {
            installMode = Installer.HasPackage(exeDir);
            Text = installMode ? "Install Popai Moho Tools" : "Popai Moho Tools: make an installer";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
            Font = new Font("Segoe UI", 9.75f);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(680, 560);
            MinimumSize = new Size(560, 480);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;

            var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, Padding = new Padding(20, 16, 20, 16) };
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            Controls.Add(layout);

            title.Text = "Popai Moho Tools";
            title.Font = new Font("Segoe UI Semibold", 16f);
            title.ForeColor = Accent;
            title.AutoSize = true;
            layout.Controls.Add(title);

            subtitle.Text = installMode
                ? "Installs the Popai scripts into Moho, with the lipsync AI included. Nothing is downloaded."
                : "Packs your Moho scripts and the lipsync AI into an installer folder you can give to someone else.";
            subtitle.AutoSize = true;
            subtitle.MaximumSize = new Size(620, 0);
            subtitle.Margin = new Padding(3, 2, 3, 10);
            layout.Controls.Add(subtitle);

            details.Multiline = true;
            details.ReadOnly = true;
            details.ScrollBars = ScrollBars.Vertical;
            details.BackColor = Color.FromArgb(247, 247, 249);
            details.BorderStyle = BorderStyle.FixedSingle;
            details.Dock = DockStyle.Fill;
            details.Text = "Looking at this PC…";
            layout.Controls.Add(details);

            folderLabel.Text = installMode ? "Moho content folder (where Moho keeps your scripts):" : "Make the installer folder in:";
            folderLabel.AutoSize = true;
            folderLabel.Margin = new Padding(3, 12, 3, 2);
            layout.Controls.Add(folderLabel);

            var row = new TableLayoutPanel { ColumnCount = 2, Dock = DockStyle.Top, AutoSize = true, Margin = new Padding(0) };
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            row.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            folder.Dock = DockStyle.Fill;
            browse.Text = "Browse…";
            browse.AutoSize = true;
            browse.Click += delegate { Browse(); };
            row.Controls.Add(folder, 0, 0);
            row.Controls.Add(browse, 1, 0);
            layout.Controls.Add(row);

            overrides.AutoSize = true;
            overrides.Visible = installMode;
            overrides.Margin = new Padding(3, 8, 3, 0);
            layout.Controls.Add(overrides);

            keyLabel.Text = "Your Popai key (it needs the internet to check it):";
            keyLabel.AutoSize = true;
            keyLabel.Margin = new Padding(3, 12, 3, 2);
            keyLabel.Visible = installMode;
            layout.Controls.Add(keyLabel);
            keyBox.Dock = DockStyle.Top;
            keyBox.Font = new Font("Consolas", 11f);
            keyBox.CharacterCasing = CharacterCasing.Upper;
            keyBox.Visible = installMode;
            layout.Controls.Add(keyBox);

            bar.Dock = DockStyle.Top;
            bar.Height = 18;
            bar.Margin = new Padding(3, 12, 3, 4);
            bar.Maximum = 1000;
            layout.Controls.Add(bar);

            status.AutoSize = true;
            status.MaximumSize = new Size(620, 0);
            status.ForeColor = Color.DimGray;
            layout.Controls.Add(status);

            var buttons = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Top, AutoSize = true, Margin = new Padding(0, 10, 0, 0) };
            close.Text = "Close";
            close.AutoSize = true;
            close.MinimumSize = new Size(96, 32);
            close.Click += delegate { Close(); };
            action.Text = installMode ? "Install" : "Make installer";
            action.AutoSize = true;
            action.MinimumSize = new Size(130, 32);
            action.BackColor = Accent;
            action.ForeColor = Color.White;
            action.FlatStyle = FlatStyle.Flat;
            action.FlatAppearance.BorderSize = 0;
            action.Enabled = false;
            action.Click += delegate { if (installMode) StartInstall(); else StartMake(); };
            adminButton.Text = "Keys and people…";
            adminButton.AutoSize = true;
            adminButton.MinimumSize = new Size(130, 32);
            adminButton.Visible = !installMode;
            adminButton.Click += delegate { OpenAdmin(); };
            buttons.Controls.Add(close);
            buttons.Controls.Add(action);
            buttons.Controls.Add(adminButton);
            layout.Controls.Add(buttons);

            FormClosing += (s, e) =>
            {
                if (busy && MessageBox.Show(this, "Stop now? The work so far will be incomplete.", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                    e.Cancel = true;
            };
            Shown += delegate { if (installMode) LoadInstall(); else LoadMake(); };
        }

        void Ui(Action a) { if (IsHandleCreated) BeginInvoke(a); }

        void Progress(long done, long total, string what)
        {
            Ui(() =>
            {
                bar.Value = total > 0 ? (int)Math.Min(1000, done * 1000 / total) : 0;
                status.Text = (total > 0 ? (done * 100 / total) + "%  " : "") + Short(what);
            });
        }

        static string Short(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            int slash = s.IndexOf('/');
            string rest = slash >= 0 ? s.Substring(slash + 1) : s;
            return rest.Length > 70 ? "…" + rest.Substring(rest.Length - 69) : rest;
        }

        static string FormatSize(long bytes)
        {
            if (bytes >= 1L << 30) return (bytes / (double)(1L << 30)).ToString("0.0") + " GB";
            if (bytes >= 1L << 20) return (bytes / (double)(1L << 20)).ToString("0") + " MB";
            return Math.Max(1, bytes / 1024) + " KB";
        }

        static long FreeSpace(string path)
        {
            try { return new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path))).AvailableFreeSpace; }
            catch (Exception) { return long.MaxValue; }
        }

        void Browse()
        {
            using (var d = new FolderBrowserDialog())
            {
                d.Description = installMode ? "Choose Moho's content folder (it contains a Scripts folder)" : "Choose where to make the installer folder";
                if (Directory.Exists(folder.Text)) d.SelectedPath = folder.Text;
                if (d.ShowDialog(this) != DialogResult.OK) return;
                folder.Text = installMode || Path.GetFileName(d.SelectedPath) == "Popai Moho Tools Setup"
                    ? d.SelectedPath : Path.Combine(d.SelectedPath, "Popai Moho Tools Setup");
                if (!installMode && plan == null) LoadMake();
            }
        }

        // ---------------- Make an installer (on the PC that has the tools) ----------------

        void LoadMake()
        {
            folder.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Popai Moho Tools Setup");
            string content = Moho.FindContentFolder();
            if (content == null)
            {
                details.Text = "Moho's content folder was not found on this PC. Open Moho once, then start this again.";
                return;
            }
            busy = true;
            var t = new Thread(() =>
            {
                try
                {
                    var p = Packer.Plan(content, s => Ui(() => status.Text = s));
                    Ui(() => ShowPlan(p));
                }
                catch (Exception ex) { Ui(() => { details.Text = "Could not read your Moho scripts:\r\n" + ex.Message; status.Text = ""; }); }
                finally { busy = false; }
            });
            t.IsBackground = true;
            t.Start();
        }

        void ShowPlan(PackPlan p)
        {
            plan = p;
            var sb = new StringBuilder();
            sb.AppendLine("From: " + p.ScriptsRoot);
            sb.AppendLine();
            sb.AppendLine("Will be included:");
            foreach (var t in p.Tools) sb.AppendLine("   • " + t);
            if (!p.HasEngine) sb.AppendLine("   (The lipsync AI was not found on this PC, so only the scripts are included.)");
            sb.AppendLine();
            sb.AppendLine("Left out:");
            foreach (var t in p.LeftOut) sb.AppendLine("   • " + t);
            sb.AppendLine();
            sb.AppendLine("Size: about " + FormatSize(p.TotalBytes) + " (the AI model is most of it), in parts of up to 1 GB.");
            details.Text = sb.ToString();
            status.Text = "Ready.";
            action.Enabled = true;
        }

        void StartMake()
        {
            string outDir = folder.Text.Trim();
            if (outDir.Length == 0) return;
            if (FreeSpace(outDir) < plan.TotalBytes + (200L << 20))
            {
                MessageBox.Show(this, "There is not enough free space there. The installer needs about " + FormatSize(plan.TotalBytes) + ".", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (Directory.Exists(outDir) && Directory.EnumerateFileSystemEntries(outDir).Any())
            {
                if (MessageBox.Show(this, "\"" + outDir + "\" already has files. Replace the installer in it?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            }
            string password = Prompt.AdminPassword(this, false);
            if (password == null) return;
            busy = true;
            action.Enabled = browse.Enabled = folder.Enabled = false;
            var t = new Thread(() =>
            {
                try
                {
                    Ui(() => status.Text = "Getting the package key from the key server…");
                    byte[] secret;
                    try { secret = Licence.AdminSecret(password); }
                    catch (LicenceException ex)
                    {
                        if (ex.Message.Contains("Wrong admin password")) Licence.ForgetPassword();
                        throw;
                    }
                    Licence.SetCatalog(password, plan.Catalog);
                    Packer.Write(plan, outDir, secret, Progress);
                    File.Copy(Application.ExecutablePath, Path.Combine(outDir, InstallerExeName), true);
                    File.WriteAllText(Path.Combine(outDir, "READ ME.txt"), ReadMe(plan), new UTF8Encoding(false));
                    var parts = Directory.GetFiles(outDir, Pak.BaseName + ".0*").Length;
                    Ui(() =>
                    {
                        bar.Value = 1000;
                        status.Text = "Done. The installer is in " + outDir + " (" + parts + " package part" + (parts == 1 ? "" : "s") + ").";
                        busy = false;
                        if (MessageBox.Show(this, "The installer is ready.\r\n\r\nGive the whole \"" + Path.GetFileName(outDir) + "\" folder to the other person " +
                            "(for example on a flash drive). They open \"" + InstallerExeName + "\" inside it.\r\n\r\nOpen the folder now?",
                            Text, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                            System.Diagnostics.Process.Start("explorer.exe", "\"" + outDir + "\"");
                    });
                }
                catch (Exception ex)
                {
                    Ui(() =>
                    {
                        busy = false;
                        status.Text = "Stopped.";
                        MessageBox.Show(this, "Making the installer failed:\r\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                        action.Enabled = browse.Enabled = folder.Enabled = true;
                    });
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        void OpenAdmin()
        {
            string password = Prompt.AdminPassword(this, false);
            if (password == null) return;
            using (var w = new AdminWindow(password)) w.ShowDialog(this);
        }

        static string ReadMe(PackPlan p)
        {
            var sb = new StringBuilder();
            sb.AppendLine("POPAI MOHO TOOLS");
            sb.AppendLine("================");
            sb.AppendLine();
            sb.AppendLine("1. Close Moho.");
            sb.AppendLine("2. Open \"" + InstallerExeName + "\" and click Install.");
            sb.AppendLine("   Keep all the PopaiMohoTools.pak files in this folder next to it.");
            sb.AppendLine("3. Start Moho. The tools are in the Tools panel (Popai and Lighting sections,");
            sb.AppendLine("   Popai Camera under Camera) and in the menus (Scripts > Sound > Popai AI LipSync…).");
            sb.AppendLine();
            sb.AppendLine("Needs: Windows 10 or 11 (64-bit), Moho 14 opened at least once, and about");
            sb.AppendLine(FormatSize(p.TotalBytes) + " of free space. Nothing is downloaded during install.");
            sb.AppendLine();
            sb.AppendLine("Included:");
            foreach (var t in p.Tools) sb.AppendLine("  - " + t);
            sb.AppendLine();
            sb.AppendLine("Credits and licences:");
            sb.AppendLine("  - Popai tools: Popai Studio.");
            sb.AppendLine("  - Community scripts keep their authors' names in the scripts (Mitchel Soltys,");
            sb.AppendLine("    dkwroot, Marisol Petretto).");
            sb.AppendLine("  - Meta MMS speech model (facebook/mms-1b-all): CC BY-NC 4.0, non-commercial use only.");
            sb.AppendLine("  - Python, PyTorch, Transformers and the other libraries keep their own licences.");
            return sb.ToString();
        }

        // ---------------- Install (on the other person's PC) ----------------

        void LoadInstall()
        {
            folder.Text = Moho.FindContentFolder() ?? "";
            busy = true;
            var t = new Thread(() =>
            {
                try
                {
                    var i = Installer.ReadInfo(exeDir);
                    string dir = Moho.FindInstallDir();
                    string reason;
                    bool ok = Installer.OverridesCompatible(i, dir, out reason);
                    Ui(() => ShowInstall(i, dir, ok, reason));
                }
                catch (Exception ex) { Ui(() => { details.Text = "This installer folder cannot be read:\r\n" + ex.Message; }); }
                finally { busy = false; }
            });
            t.IsBackground = true;
            t.Start();
        }

        void ShowInstall(InstallInfo i, string dir, bool overridesOk, string reason)
        {
            info = i;
            var sb = new StringBuilder();
            sb.AppendLine(i.NeedsKey ? "This installer has these tools. Your key decides which of them you get:" : "This will install:");
            foreach (var t in i.Tools) sb.AppendLine("   • " + t);
            sb.AppendLine();
            sb.AppendLine("The lipsync AI (if your key includes Popai AI LipSync) goes into " + Installer.EngineRoot());
            sb.AppendLine("Space needed: up to " + FormatSize(i.EngineBytes + i.ScriptBytes) + ".");
            keyLabel.Visible = keyBox.Visible = i.NeedsKey;
            if (folder.Text.Length == 0)
            {
                sb.AppendLine();
                sb.AppendLine("Moho's content folder was not found. Open Moho once and start this again, or choose the folder below " +
                              "(Moho shows it in Edit > Preferences > General > Custom content folder).");
            }
            details.Text = sb.ToString();
            if (i.Overrides.Count > 0)
            {
                overrides.Text = overridesOk
                    ? "Also add the extra buttons to Moho's Create Shape and Transform Points tools"
                    : "Extra buttons for Create Shape and Transform Points: skipped, " + reason;
                overrides.Checked = overridesOk;
                overrides.Enabled = overridesOk;
            }
            else overrides.Visible = false;
            status.Text = i.NeedsKey ? "Type your key, close Moho, then click Install." : "Ready. Close Moho before installing.";
            action.Enabled = true;
        }

        string Describe(Redeemed key)
        {
            var sb = new StringBuilder();
            var included = info.Catalog.Where(kv => InstallInfo.Allowed(key == null ? null : key.Tools, kv.Key)).ToList();
            var excluded = info.Catalog.Except(included).ToList();
            sb.AppendLine("Your key unlocks:");
            foreach (var kv in included) sb.AppendLine("   ✓ " + kv.Value);
            if (excluded.Count > 0)
            {
                sb.AppendLine();
                sb.AppendLine("Not included in your key (ask Popai Studio if you need them):");
                foreach (var kv in excluded) sb.AppendLine("   ✗ " + kv.Value);
            }
            return sb.ToString();
        }

        void StartInstall()
        {
            string content = folder.Text.Trim();
            if (content.Length == 0 || !Directory.Exists(content))
            {
                MessageBox.Show(this, "Choose Moho's content folder first.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            if (!Directory.Exists(Path.Combine(content, "Scripts")) &&
                MessageBox.Show(this, "There is no Scripts folder in \"" + content + "\". Is this Moho's content folder?\r\n\r\nClick Yes to install there anyway.",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            while (Moho.IsRunning())
            {
                if (MessageBox.Show(this, "Moho is open. Save your work and close Moho, then click Retry.", Text, MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning) != DialogResult.Retry) return;
            }
            string key = null;
            if (info.NeedsKey)
            {
                key = Licence.Normalise(keyBox.Text);
                if (key == null)
                {
                    MessageBox.Show(this, "Type your Popai key first. It looks like POPAI-ABCD-EFGH-JKLM-NPQR.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    keyBox.Focus();
                    return;
                }
                keyBox.Text = key;
            }
            busy = true;
            action.Enabled = browse.Enabled = folder.Enabled = overrides.Enabled = keyBox.Enabled = false;
            status.Text = "Checking your key…";
            var check = new Thread(() =>
            {
                Redeemed redeemed = null;
                string problem = null;
                try { if (key != null) redeemed = Licence.Redeem(key); }
                catch (Exception ex) { problem = ex.Message; }
                Ui(() =>
                {
                    busy = false;
                    if (problem != null)
                    {
                        status.Text = problem;
                        MessageBox.Show(this, problem, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        action.Enabled = browse.Enabled = folder.Enabled = keyBox.Enabled = true;
                        overrides.Enabled = overrides.Text.StartsWith("Also");
                        return;
                    }
                    details.Text = Describe(redeemed);
                    ContinueInstall(content, redeemed);
                });
            });
            check.IsBackground = true;
            check.Start();
        }

        void ContinueInstall(string content, Redeemed key)
        {
            HashSet<string> tools = key == null ? null : key.Tools;
            long need = (Installer.WantsEngine(info, tools) ? info.EngineBytes : 0) + info.ScriptBytes + (300L << 20);
            if (FreeSpace(Installer.EngineRoot()) < need)
            {
                MessageBox.Show(this, "There is not enough free space on drive " + Path.GetPathRoot(Installer.EngineRoot()) + ". About " + FormatSize(need) + " is needed.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                action.Enabled = browse.Enabled = folder.Enabled = keyBox.Enabled = true;
                return;
            }
            busy = true;
            bool withOverrides = overrides.Visible && overrides.Checked;
            var log = new StringBuilder();
            var t = new Thread(() =>
            {
                try
                {
                    Installer.Run(exeDir, info, key == null ? null : key.Secret, tools, content, withOverrides, Progress, s => log.AppendLine(s));
                    string engineProblem = null;
                    if (Installer.WantsEngine(info, tools))
                    {
                        Ui(() => status.Text = "Checking that the lipsync AI starts…");
                        engineProblem = Installer.TestEngine();
                    }
                    Ui(() =>
                    {
                        busy = false;
                        bar.Value = 1000;
                        if (engineProblem == null)
                        {
                            status.Text = "Installed.";
                            details.Text = "Installed.\r\n\r\n" + Describe(key) + "\r\n" + log + "\r\nStart Moho to use them: the Tools panel (Popai and Lighting sections, " +
                                           "Popai Camera under Camera) and the Scripts menu.";
                            MessageBox.Show(this, "Popai Moho Tools are installed. Start Moho to use them.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                        }
                        else
                        {
                            status.Text = "Installed, with a problem.";
                            details.Text = "The scripts are installed, but: " + engineProblem + "\r\n\r\n" + log;
                            MessageBox.Show(this, "The scripts are installed, but " + engineProblem, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        }
                    });
                }
                catch (Exception ex)
                {
                    Ui(() =>
                    {
                        busy = false;
                        status.Text = "Stopped.";
                        MessageBox.Show(this, "Installing failed:\r\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                        action.Enabled = browse.Enabled = folder.Enabled = keyBox.Enabled = true;
                    });
                }
            });
            t.IsBackground = true;
            t.Start();
        }
    }

    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }
}
