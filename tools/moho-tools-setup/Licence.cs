// Licence keys, checked online with the Popai key server (a Supabase project).
//
// - Keys look like POPAI-ABCD-EFGH-JKLM-NPQR. You make them; each works on one PC only
//   (the same PC may install again, e.g. after a failed install).
// - The package is encrypted (AES-256). The key server hands out the package key only for a
//   valid key, so the package cannot be installed without one.
// - The server's address and its publishable key below are public by design: the database only
//   lets the public call the functions in supabase/popai_keys.sql, never read the tables.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace PopaiMohoTools
{
    sealed class LicenceException : Exception
    {
        public LicenceException(string message) : base(message) { }
    }

    sealed class KeyInfo
    {
        public string Key, Label, Created, Used, UsedPc, Tools;
        public bool Revoked;
    }

    sealed class InstallRecord
    {
        public string When, Key, Label, Result, Pc, User, Version;
        public bool Ok;
    }

    sealed class Redeemed
    {
        public byte[] Secret;
        public HashSet<string> Tools; // null = every tool
        public string Label;
    }

    static class Licence
    {
        // The Popai key server (Supabase project tevqmwtculosfyqudaqc).
        const string ServerUrl = "https://tevqmwtculosfyqudaqc.supabase.co";
        const string PublicKey = "sb_publishable_ilrLPNqgYqla7Xr-rQSd-w_hkByeVpo"; // publishable: safe to ship

        static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

        static Licence()
        {
            // TLS 1.2 (and 1.3 where Windows has it) for the key server.
            try { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12 | (SecurityProtocolType)12288; }
            catch (Exception) { ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; }
        }

        public static bool Configured { get { return !PublicKey.StartsWith("@@"); } }

        public static string Normalise(string key)
        {
            var sb = new StringBuilder();
            foreach (char c in (key ?? "").ToUpperInvariant()) if (char.IsLetterOrDigit(c)) sb.Append(c);
            string s = sb.ToString();
            if (s.StartsWith("POPAI")) s = s.Substring(5);
            if (s.Length != 16) return null;
            return "POPAI-" + s.Substring(0, 4) + "-" + s.Substring(4, 4) + "-" + s.Substring(8, 4) + "-" + s.Substring(12, 4);
        }

        /// <summary>An ID for this PC that does not reveal anything about it.</summary>
        public static string MachineId()
        {
            string guid = null;
            try
            {
                using (var k = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64).OpenSubKey(@"SOFTWARE\Microsoft\Cryptography"))
                    if (k != null) guid = k.GetValue("MachineGuid") as string;
            }
            catch (Exception) { }
            if (string.IsNullOrEmpty(guid)) guid = Environment.MachineName + "|" + Environment.UserName;
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes("popai-moho-tools|" + guid))).Replace("-", "").Substring(0, 32);
        }

        static string Call(string function, Dictionary<string, object> args)
        {
            if (!Configured) throw new LicenceException("This copy was built without the key server address.");
            var req = (HttpWebRequest)WebRequest.Create(ServerUrl + "/rest/v1/rpc/" + function);
            req.Method = "POST";
            req.ContentType = "application/json";
            req.Accept = "application/json";
            req.Timeout = 30000;
            req.Headers["apikey"] = PublicKey;
            if (PublicKey.StartsWith("eyJ")) req.Headers["Authorization"] = "Bearer " + PublicKey; // older-style anon key
            byte[] body = Encoding.UTF8.GetBytes(Json.Serialize(args));
            try
            {
                using (var s = req.GetRequestStream()) s.Write(body, 0, body.Length);
                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    return r.ReadToEnd();
            }
            catch (WebException ex)
            {
                var resp = ex.Response as HttpWebResponse;
                if (resp == null)
                    throw new LicenceException("Couldn't reach the Popai key server. Connect to the internet and try again.");
                string text = "";
                try { using (var r = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) text = r.ReadToEnd(); } catch (Exception) { }
                string message = null;
                try
                {
                    var err = Json.Deserialize<Dictionary<string, object>>(text);
                    object m;
                    if (err != null && err.TryGetValue("message", out m)) message = m as string;
                }
                catch (Exception) { }
                if (message != null && message.StartsWith("popai:")) throw new LicenceException(message.Substring(6).Trim());
                throw new LicenceException("The Popai key server answered with an error (" + (int)resp.StatusCode + "). Try again later.");
            }
        }

        static byte[] Secret(string base64)
        {
            byte[] s;
            try { s = Convert.FromBase64String(base64 ?? ""); } catch (Exception) { s = null; }
            if (s == null || s.Length != 32) throw new LicenceException("The key server sent an unexpected answer. Try again later.");
            return s;
        }

        public const string Version = "1.1";

        /// <summary>"*" or a comma list into a set (null = every tool).</summary>
        public static HashSet<string> ParseTools(string tools)
        {
            if (string.IsNullOrWhiteSpace(tools) || tools.Trim() == "*") return null;
            var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var t in tools.Split(',')) if (t.Trim().Length > 0) set.Add(t.Trim());
            return set;
        }

        /// <summary>Uses up the key for this PC; returns the package key and the tools the key allows.</summary>
        public static Redeemed Redeem(string key)
        {
            string k = Normalise(key);
            if (k == null) throw new LicenceException("That doesn't look like a Popai key. Keys look like POPAI-ABCD-EFGH-JKLM-NPQR.");
            string text = Call("popai_redeem_key", new Dictionary<string, object> {
                { "p_key", k }, { "p_machine", MachineId() }, { "p_pc", Environment.MachineName }, { "p_user", Environment.UserName }, { "p_version", Version } });
            var result = Json.Deserialize<Dictionary<string, object>>(text);
            object ok, reason, secret;
            if (result == null || !result.TryGetValue("ok", out ok)) throw new LicenceException("The key server sent an unexpected answer. Try again later.");
            if (!(ok is bool) || !(bool)ok)
            {
                result.TryGetValue("reason", out reason);
                if ("used".Equals(reason)) throw new LicenceException("This key has already been used on another PC. Ask for a new key.");
                if ("revoked".Equals(reason)) throw new LicenceException("This key has been cancelled. Ask for a new key.");
                throw new LicenceException("This key is not valid. Check it, or ask for a new key.");
            }
            result.TryGetValue("secret", out secret);
            object tools, label;
            result.TryGetValue("tools", out tools);
            result.TryGetValue("label", out label);
            return new Redeemed { Secret = Secret(secret as string), Tools = ParseTools(tools as string), Label = label as string ?? "" };
        }

        // ---------- for you (the maker of the keys) ----------

        public static byte[] AdminSecret(string password)
        {
            string text = Call("popai_admin_secret", new Dictionary<string, object> { { "p_password", password } });
            return Secret(Json.DeserializeObject(text) as string);
        }

        public static string NewKey(string password, string label, string tools)
        {
            string text = Call("popai_admin_new_key", new Dictionary<string, object> { { "p_password", password }, { "p_label", label ?? "" }, { "p_tools", tools ?? "*" } });
            return Json.DeserializeObject(text) as string;
        }

        /// <summary>Change a key. Pass null for anything that should stay as it is.</summary>
        public static void UpdateKey(string password, string key, string label, bool? revoked, bool free, string tools)
        {
            Call("popai_admin_update_key", new Dictionary<string, object> {
                { "p_password", password }, { "p_key", key }, { "p_label", label }, { "p_revoked", revoked }, { "p_free", free }, { "p_tools", tools } });
        }

        public static void DeleteKey(string password, string key)
        {
            Call("popai_admin_delete_key", new Dictionary<string, object> { { "p_password", password }, { "p_key", key } });
        }

        public static void ChangePassword(string password, string newPassword)
        {
            Call("popai_admin_change_password", new Dictionary<string, object> { { "p_password", password }, { "p_new", newPassword } });
        }

        /// <summary>Tools in the latest installer, as id → name (for the tick boxes in the admin app).</summary>
        public static void SetCatalog(string password, List<KeyValuePair<string, string>> catalog)
        {
            var sb = new StringBuilder();
            foreach (var kv in catalog) sb.Append(kv.Key).Append('\t').Append(kv.Value).Append('\n');
            Call("popai_admin_set_catalog", new Dictionary<string, object> { { "p_password", password }, { "p_catalog", sb.ToString() } });
        }

        public static List<KeyValuePair<string, string>> Catalog(string password)
        {
            string text = Json.DeserializeObject(Call("popai_admin_catalog", new Dictionary<string, object> { { "p_password", password } })) as string ?? "";
            var list = new List<KeyValuePair<string, string>>();
            foreach (var line in text.Split('\n'))
            {
                int tab = line.IndexOf('\t');
                if (tab > 0) list.Add(new KeyValuePair<string, string>(line.Substring(0, tab), line.Substring(tab + 1)));
            }
            return list;
        }

        public static List<InstallRecord> Installs(string password)
        {
            string text = Call("popai_admin_installs", new Dictionary<string, object> { { "p_password", password } });
            var rows = Json.Deserialize<List<Dictionary<string, object>>>(text) ?? new List<Dictionary<string, object>>();
            var list = new List<InstallRecord>();
            foreach (var r in rows)
            {
                Func<string, string> s = name => { object v; return r.TryGetValue(name, out v) && v != null ? v.ToString() : ""; };
                list.Add(new InstallRecord { When = When(s("at")), Key = s("key"), Label = s("label"), Ok = s("ok") == "True", Result = s("result"), Pc = s("pc"), User = s("win_user"), Version = s("version") });
            }
            return list;
        }

        public static List<KeyInfo> Keys(string password)
        {
            string text = Call("popai_admin_keys", new Dictionary<string, object> { { "p_password", password } });
            var rows = Json.Deserialize<List<Dictionary<string, object>>>(text) ?? new List<Dictionary<string, object>>();
            var list = new List<KeyInfo>();
            foreach (var r in rows)
            {
                Func<string, string> s = name => { object v; return r.TryGetValue(name, out v) && v != null ? v.ToString() : ""; };
                list.Add(new KeyInfo { Key = s("key"), Label = s("label"), Created = When(s("created_at")), Used = When(s("used_at")), UsedPc = s("used_pc"), Tools = s("tools"), Revoked = s("revoked") == "True" });
            }
            return list;
        }

        static string When(string iso)
        {
            DateTime t;
            if (DateTime.TryParse(iso, null, System.Globalization.DateTimeStyles.RoundtripKind, out t)) return t.ToLocalTime().ToString("yyyy-MM-dd HH:mm");
            return iso;
        }

        // ---------- remembering your password on this PC (Windows-protected, this user only) ----------

        static string PasswordFile()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Popai Moho Tools", "admin.dat");
        }

        public static string SavedPassword()
        {
            try
            {
                byte[] data = File.ReadAllBytes(PasswordFile());
                return Encoding.UTF8.GetString(ProtectedData.Unprotect(data, null, DataProtectionScope.CurrentUser));
            }
            catch (Exception) { return null; }
        }

        public static void SavePassword(string password)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(PasswordFile()));
                File.WriteAllBytes(PasswordFile(), ProtectedData.Protect(Encoding.UTF8.GetBytes(password), null, DataProtectionScope.CurrentUser));
            }
            catch (Exception) { }
        }

        public static void ForgetPassword()
        {
            try { File.Delete(PasswordFile()); } catch (Exception) { }
        }
    }
}
