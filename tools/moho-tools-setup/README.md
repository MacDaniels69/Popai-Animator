# Popai Moho Tools (installer maker)

One small Windows program, `Popai Moho Tools.exe`, with two jobs:

1. **On the PC that has the tools:** open it and click **Make installer**. It packs the Popai Moho
   scripts from Moho's content folder and the Popai AI LipSync engine (Python, its libraries and the
   Meta MMS model from `%LOCALAPPDATA%\MohoAILipsync`) into a folder called `Popai Moho Tools Setup`.
   Nothing is downloaded.
2. **On the other PC:** open `Install Popai Moho Tools.exe` in that folder and click **Install**.
   It copies the scripts into that PC's Moho content folder (replaced files are kept in
   `Scripts\_popai_backup_<date>`), adds the Popai tools to Moho's Tools panel, puts the AI in
   `%LOCALAPPDATA%\MohoAILipsync`, points its Python at the new location and checks that it starts.

**Keys.** Installing needs a Popai key (POPAI-XXXX-XXXX-XXXX-XXXX) and the internet. The installer sends
the key to the Popai key server (Supabase project `tevqmwtculosfyqudaqc`, set up by `supabase/popai_keys.sql`);
a key works on one PC (that PC may reinstall), says which tools it unlocks, and only a valid key gets the
package key, because the package parts are AES-256 encrypted. Every attempt is logged.
`Popai Admin.exe` (and the "Keys and people…" button) makes keys, changes which tools they unlock, cancels,
frees or deletes them, changes the admin password, and lists who installed on which PC.

Left out on purpose: Magic VFX Pro (a paid script whose licence forbids sharing), Popai Mocap,
old test copies and `.before-…` backups. Changed copies of Moho's own tools (Create Shape and
Transform Points with extra buttons) are only installed where Moho's original file is identical.

The package is split into 1 GB parts (`PopaiMohoTools.pak.001`, …) so it fits on FAT32 flash drives;
`PopaiMohoTools.pak.txt` lists the parts so a missing or half-copied part is caught before installing.
Every file carries a CRC-32 that is checked while installing. See `Pak.cs` for the format.

Built by `.github/workflows/moho-tools-setup.yml` on the `moho-tools-setup` branch; the exe is published
on the `moho-tools-setup` release.
