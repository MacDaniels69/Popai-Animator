// Your side of the licence keys: the admin password prompt and the Popai Admin window
// (keys, the tools each key unlocks, and who has installed).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace PopaiMohoTools
{
    static class Prompt
    {
        /// <summary>Asks for one line of text. Returns null when cancelled.</summary>
        public static string Ask(IWin32Window owner, string title, string question, bool secret, out bool remember, bool offerRemember, string initial = "")
        {
            remember = false;
            using (var f = new Form())
            {
                f.Text = title;
                f.Font = new Font("Segoe UI", 9.75f);
                f.AutoScaleMode = AutoScaleMode.Dpi;
                f.FormBorderStyle = FormBorderStyle.FixedDialog;
                f.MinimizeBox = f.MaximizeBox = false;
                f.StartPosition = FormStartPosition.CenterParent;
                f.ClientSize = new Size(420, offerRemember ? 160 : 130);
                var label = new Label { Text = question, AutoSize = true, MaximumSize = new Size(390, 0), Location = new Point(14, 14) };
                var box = new TextBox { Location = new Point(16, 56), Width = 388, UseSystemPasswordChar = secret, Text = initial };
                var keep = new CheckBox { Text = "Remember on this PC", Checked = true, AutoSize = true, Location = new Point(16, 88), Visible = offerRemember };
                var ok = new Button { Text = "OK", DialogResult = DialogResult.OK, Location = new Point(234, f.ClientSize.Height - 40), Size = new Size(80, 28) };
                var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(324, f.ClientSize.Height - 40), Size = new Size(80, 28) };
                f.Controls.AddRange(new Control[] { label, box, keep, ok, cancel });
                f.AcceptButton = ok;
                f.CancelButton = cancel;
                if (f.ShowDialog(owner) != DialogResult.OK || box.Text.Trim().Length == 0) return null;
                remember = keep.Checked;
                return box.Text.Trim();
            }
        }

        /// <summary>Your admin password: remembered one, or asked for.</summary>
        public static string AdminPassword(IWin32Window owner, bool askAgain)
        {
            if (!askAgain)
            {
                string saved = Licence.SavedPassword();
                if (saved != null) return saved;
            }
            bool remember;
            string pw = Ask(owner, "Popai admin password", "Your Popai admin password:", true, out remember, true);
            if (pw != null && remember) Licence.SavePassword(pw);
            return pw;
        }
    }

    /// <summary>Make or change one key: who it is for and which tools it unlocks.</summary>
    sealed class KeyEditor : Form
    {
        readonly TextBox label = new TextBox();
        readonly CheckBox all = new CheckBox();
        readonly CheckedListBox tools = new CheckedListBox();
        readonly List<KeyValuePair<string, string>> catalog;

        public string Label { get { return label.Text.Trim(); } }
        public string Tools
        {
            get
            {
                if (all.Checked) return "*";
                var ids = new List<string>();
                for (int i = 0; i < tools.Items.Count; i++) if (tools.GetItemChecked(i)) ids.Add(catalog[i].Key);
                return string.Join(",", ids);
            }
        }

        public KeyEditor(string title, string currentLabel, string currentTools, List<KeyValuePair<string, string>> catalog)
        {
            this.catalog = catalog;
            Text = title;
            Font = new Font("Segoe UI", 9.75f);
            AutoScaleMode = AutoScaleMode.Dpi;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MinimizeBox = MaximizeBox = false;
            StartPosition = FormStartPosition.CenterParent;
            ClientSize = new Size(440, 470);

            var l1 = new Label { Text = "Who is this key for? (only you see this)", AutoSize = true, Location = new Point(14, 14) };
            label.Location = new Point(16, 38); label.Width = 408; label.Text = currentLabel ?? "";
            var l2 = new Label { Text = "Tools this key unlocks:", AutoSize = true, Location = new Point(14, 76) };
            all.Text = "Every tool (including new ones I add later)";
            all.AutoSize = true; all.Location = new Point(16, 100);
            tools.Location = new Point(16, 128); tools.Size = new Size(408, 280); tools.CheckOnClick = true;
            var allowed = Licence.ParseTools(currentTools);
            foreach (var kv in catalog) tools.Items.Add(kv.Value, allowed == null || allowed.Contains(kv.Key));
            all.Checked = allowed == null;
            tools.Enabled = !all.Checked;
            all.CheckedChanged += delegate { tools.Enabled = !all.Checked; };
            if (catalog.Count == 0)
            {
                all.Checked = true; all.Enabled = false;
                l2.Text = "Tools this key unlocks (make an installer first to choose single tools):";
            }
            var ok = new Button { Text = "Save", DialogResult = DialogResult.OK, Location = new Point(254, 424), Size = new Size(80, 30) };
            var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(344, 424), Size = new Size(80, 30) };
            ok.Click += (s, e) =>
            {
                if (!all.Checked && tools.CheckedItems.Count == 0)
                {
                    MessageBox.Show(this, "Tick at least one tool, or Every tool.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    DialogResult = DialogResult.None;
                }
            };
            Controls.AddRange(new Control[] { l1, label, l2, all, tools, ok, cancel });
            AcceptButton = ok;
            CancelButton = cancel;
        }
    }

    /// <summary>Popai Admin: your keys and who has installed.</summary>
    sealed class AdminWindow : Form
    {
        readonly TabControl tabs = new TabControl();
        readonly ListView keys = new ListView(), people = new ListView();
        readonly Label status = new Label();
        readonly Button add = new Button(), edit = new Button(), cancelKey = new Button(), free = new Button(), delete = new Button(), copy = new Button(), refresh = new Button(), password = new Button();
        readonly string admin;
        List<KeyValuePair<string, string>> catalog = new List<KeyValuePair<string, string>>();
        List<KeyInfo> keyList = new List<KeyInfo>();

        public AdminWindow(string adminPassword)
        {
            admin = adminPassword;
            Text = "Popai Admin";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
            Font = new Font("Segoe UI", 9.75f);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(940, 560);
            MinimumSize = new Size(760, 420);
            StartPosition = FormStartPosition.CenterScreen;

            tabs.Dock = DockStyle.Fill;
            var keysPage = new TabPage("Keys");
            var peoplePage = new TabPage("People who installed");
            tabs.TabPages.Add(keysPage);
            tabs.TabPages.Add(peoplePage);

            Setup(keys, new object[] { "Key", 210, "For", 150, "Tools", 190, "Made", 120, "Status", 230 });
            keys.SelectedIndexChanged += delegate { UpdateButtons(); };
            keys.DoubleClick += delegate { EditKey(); };
            keysPage.Controls.Add(keys);
            Setup(people, new object[] { "When", 125, "For", 140, "Key", 200, "PC", 140, "Windows user", 120, "Result", 160 });
            peoplePage.Controls.Add(people);

            var bar = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, Padding = new Padding(6, 6, 6, 0) };
            foreach (var pair in new[] {
                Tuple.Create(add, "New key…"), Tuple.Create(edit, "Change…"), Tuple.Create(cancelKey, "Cancel key"),
                Tuple.Create(free, "Free for new PC"), Tuple.Create(delete, "Delete"), Tuple.Create(copy, "Copy key"),
                Tuple.Create(refresh, "Refresh"), Tuple.Create(password, "Password…") })
            {
                pair.Item1.Text = pair.Item2;
                pair.Item1.AutoSize = true;
                pair.Item1.MinimumSize = new Size(90, 30);
                bar.Controls.Add(pair.Item1);
            }
            status.Dock = DockStyle.Bottom;
            status.Height = 24;
            status.Padding = new Padding(8, 4, 0, 0);
            status.ForeColor = Color.DimGray;
            Controls.Add(tabs);
            Controls.Add(status);
            Controls.Add(bar);

            add.Click += delegate { NewKey(); };
            edit.Click += delegate { EditKey(); };
            cancelKey.Click += delegate { ToggleCancel(); };
            free.Click += delegate { FreeKey(); };
            delete.Click += delegate { DeleteKey(); };
            copy.Click += delegate { CopyKey(); };
            refresh.Click += delegate { Reload(); };
            password.Click += delegate { ChangePassword(); };
            tabs.SelectedIndexChanged += delegate { UpdateButtons(); };
            Shown += delegate { Reload(); };
            UpdateButtons();
        }

        static void Setup(ListView v, object[] columns)
        {
            v.View = View.Details;
            v.FullRowSelect = true;
            v.MultiSelect = false;
            v.HideSelection = false;
            v.Dock = DockStyle.Fill;
            for (int i = 0; i < columns.Length; i += 2) v.Columns.Add((string)columns[i], (int)columns[i + 1]);
        }

        KeyInfo Selected
        {
            get
            {
                if (tabs.SelectedIndex != 0 || keys.SelectedItems.Count != 1) return null;
                return keys.SelectedItems[0].Tag as KeyInfo;
            }
        }

        void UpdateButtons()
        {
            bool onKeys = tabs.SelectedIndex == 0;
            var k = Selected;
            add.Enabled = onKeys;
            edit.Enabled = copy.Enabled = delete.Enabled = k != null;
            cancelKey.Enabled = k != null;
            cancelKey.Text = k != null && k.Revoked ? "Allow again" : "Cancel key";
            free.Enabled = k != null && k.Used.Length > 0;
        }

        void Background(string doing, Action work, Action done)
        {
            UseWaitCursor = true;
            status.Text = doing;
            foreach (Control c in new Control[] { add, edit, cancelKey, free, delete, copy, refresh, password }) c.Enabled = false;
            var t = new Thread(() =>
            {
                string error = null;
                try { work(); }
                catch (Exception ex) { error = ex.Message; }
                BeginInvoke(new Action(() =>
                {
                    UseWaitCursor = false;
                    refresh.Enabled = password.Enabled = true;
                    UpdateButtons();
                    status.Text = error ?? "";
                    if (error != null && error.Contains("Wrong admin password"))
                    {
                        Licence.ForgetPassword();
                        MessageBox.Show(this, error + " Open Popai Admin again and type the right one.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        Close();
                        return;
                    }
                    if (error == null && done != null) done();
                }));
            });
            t.IsBackground = true;
            t.Start();
        }

        string ToolNames(string tools)
        {
            var set = Licence.ParseTools(tools);
            if (set == null) return "Every tool";
            var names = catalog.Where(kv => set.Contains(kv.Key)).Select(kv => kv.Value).ToList();
            foreach (var id in set) if (!catalog.Any(kv => kv.Key.Equals(id, StringComparison.OrdinalIgnoreCase))) names.Add(id);
            return string.Join(", ", names);
        }

        void Reload()
        {
            List<KeyInfo> k = null;
            List<InstallRecord> p = null;
            List<KeyValuePair<string, string>> c = null;
            Background("Loading…", () => { c = Licence.Catalog(admin); k = Licence.Keys(admin); p = Licence.Installs(admin); }, () =>
            {
                catalog = c;
                keyList = k;
                string selected = Selected != null ? Selected.Key : null;
                keys.BeginUpdate();
                keys.Items.Clear();
                int unused = 0;
                foreach (var key in k)
                {
                    string state = key.Revoked ? "Cancelled" : key.Used.Length > 0 ? "Used " + key.Used + (key.UsedPc.Length > 0 ? " on " + key.UsedPc : "") : "Not used yet";
                    if (!key.Revoked && key.Used.Length == 0) unused++;
                    var item = new ListViewItem(new[] { key.Key, key.Label, ToolNames(key.Tools), key.Created, state }) { Tag = key };
                    if (key.Revoked) item.ForeColor = Color.Firebrick;
                    else if (key.Used.Length > 0) item.ForeColor = Color.DimGray;
                    keys.Items.Add(item);
                    if (key.Key == selected) item.Selected = true;
                }
                keys.EndUpdate();
                people.BeginUpdate();
                people.Items.Clear();
                foreach (var r in p)
                {
                    string result = r.Result == "installed" ? "Installed" : r.Result == "reinstalled" ? "Installed again (same PC)"
                        : r.Result == "used" ? "Refused: key already used" : r.Result == "revoked" ? "Refused: key cancelled" : "Refused: wrong key";
                    var item = new ListViewItem(new[] { r.When, r.Label, r.Key, r.Pc, r.User, result });
                    if (!r.Ok) item.ForeColor = Color.Firebrick;
                    people.Items.Add(item);
                }
                people.EndUpdate();
                int installedPcs = p.Where(r => r.Ok).Select(r => r.Pc + "|" + r.User).Distinct().Count();
                status.Text = k.Count + " keys (" + unused + " not used yet) · installed on " + installedPcs + " PC" + (installedPcs == 1 ? "" : "s");
                UpdateButtons();
            });
        }

        void NewKey()
        {
            using (var f = new KeyEditor("New key", "", "*", catalog))
            {
                if (f.ShowDialog(this) != DialogResult.OK) return;
                string label = f.Label, tools = f.Tools, key = null;
                Background("Making a key…", () => key = Licence.NewKey(admin, label, tools), () =>
                {
                    try { Clipboard.SetText(key); } catch (Exception) { }
                    MessageBox.Show(this, "New key" + (label.Length > 0 ? " for " + label : "") + ":\r\n\r\n" + key + "\r\n\r\nUnlocks: " + ToolNames(tools) +
                        "\r\n\r\nIt is copied, ready to paste and send. It works on one PC.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    Reload();
                });
            }
        }

        void EditKey()
        {
            var k = Selected;
            if (k == null) return;
            using (var f = new KeyEditor("Change " + k.Key, k.Label, k.Tools, catalog))
            {
                if (f.ShowDialog(this) != DialogResult.OK) return;
                string label = f.Label, tools = f.Tools;
                Background("Saving…", () => Licence.UpdateKey(admin, k.Key, label, null, false, tools), () =>
                {
                    if (k.Used.Length > 0)
                        MessageBox.Show(this, "Saved. " + (k.Label.Length > 0 ? k.Label : "The person") + " gets the change by running the installer again on the same PC with the same key.",
                            Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    Reload();
                });
            }
        }

        void ToggleCancel()
        {
            var k = Selected;
            if (k == null) return;
            bool cancel = !k.Revoked;
            if (cancel && MessageBox.Show(this, "Cancel " + k.Key + "? It will no longer install (already installed tools stay where they are).", Text,
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            Background(cancel ? "Cancelling…" : "Allowing again…", () => Licence.UpdateKey(admin, k.Key, null, cancel, false, null), Reload);
        }

        void FreeKey()
        {
            var k = Selected;
            if (k == null) return;
            if (MessageBox.Show(this, "Free " + k.Key + " so it can be used on another PC (for example after " + (k.Label.Length > 0 ? k.Label : "the person") + " gets a new PC)?",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            Background("Freeing…", () => Licence.UpdateKey(admin, k.Key, null, null, true, null), Reload);
        }

        void DeleteKey()
        {
            var k = Selected;
            if (k == null) return;
            if (MessageBox.Show(this, "Delete " + k.Key + " for good? Its install history stays in People who installed.", Text,
                    MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
            Background("Deleting…", () => Licence.DeleteKey(admin, k.Key), Reload);
        }

        void CopyKey()
        {
            var k = Selected;
            if (k == null) return;
            try { Clipboard.SetText(k.Key); status.Text = "Copied " + k.Key; } catch (Exception) { }
        }

        void ChangePassword()
        {
            bool remember;
            string pw = Prompt.Ask(this, "New admin password", "New admin password (at least 10 characters):", true, out remember, true);
            if (pw == null) return;
            Background("Changing the password…", () => Licence.ChangePassword(admin, pw), () =>
            {
                if (remember) Licence.SavePassword(pw); else Licence.ForgetPassword();
                MessageBox.Show(this, "Password changed. Use the new one from now on.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                Close();
            });
        }
    }
}
