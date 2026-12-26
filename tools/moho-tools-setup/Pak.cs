// Popai Moho Tools: the package format.
//
// A package is a series of part files (PopaiMohoTools.pak.001, .002, ...), each at most PartSize
// bytes, so it fits on FAT32 flash drives and can be sent in pieces. Read back to back, the parts
// form one stream:
//
//   "POPAIPK1"
//   entry*  :  "PPKE" | flags (1 byte: 1 = deflate) | path length (u16) | path (UTF-8, '/' separators)
//              | original length (i64) | stored length (i64) | data | CRC-32 of the original bytes (u32)
//   "PPKX"
//
// Paths start with "meta/", "scripts/", "override/" or "engine/". Meta entries come first.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;

namespace PopaiMohoTools
{
    static class Crc32
    {
        static readonly uint[] Table = Build();
        static uint[] Build()
        {
            var t = new uint[256];
            for (uint i = 0; i < 256; i++)
            {
                uint c = i;
                for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
                t[i] = c;
            }
            return t;
        }
        public static uint Update(uint crc, byte[] data, int offset, int count)
        {
            crc = ~crc;
            for (int i = offset; i < offset + count; i++) crc = Table[(crc ^ data[i]) & 0xFF] ^ (crc >> 8);
            return ~crc;
        }
    }

    /// <summary>Write-only stream that spreads its bytes over numbered part files.</summary>
    sealed class PartWriter : Stream
    {
        readonly string basePath;
        readonly long partSize;
        FileStream current;
        int index;
        long written;
        public readonly List<string> Parts = new List<string>();

        public PartWriter(string basePath, long partSize) { this.basePath = basePath; this.partSize = partSize; }

        void Next()
        {
            if (current != null) current.Dispose();
            index++;
            string path = basePath + "." + index.ToString("000");
            current = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20);
            Parts.Add(path);
            written = 0;
        }

        public override void Write(byte[] buffer, int offset, int count)
        {
            while (count > 0)
            {
                if (current == null || written >= partSize) Next();
                int n = (int)Math.Min(count, partSize - written);
                current.Write(buffer, offset, n);
                written += n; offset += n; count -= n;
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && current != null) { current.Flush(); current.Dispose(); current = null; }
            base.Dispose(disposing);
        }

        public override bool CanRead { get { return false; } }
        public override bool CanSeek { get { return false; } }
        public override bool CanWrite { get { return true; } }
        public override long Length { get { throw new NotSupportedException(); } }
        public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
        public override void Flush() { if (current != null) current.Flush(); }
        public override int Read(byte[] b, int o, int c) { throw new NotSupportedException(); }
        public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); }
        public override void SetLength(long v) { throw new NotSupportedException(); }
    }

    /// <summary>Read-only stream over the part files, in order.</summary>
    sealed class PartReader : Stream
    {
        readonly List<string> parts;
        int index = -1;
        FileStream current;
        public long BytesRead;

        public PartReader(List<string> parts) { this.parts = parts; }

        public static List<string> FindParts(string basePath)
        {
            var list = new List<string>();
            for (int i = 1; ; i++)
            {
                string p = basePath + "." + i.ToString("000");
                if (!File.Exists(p)) break;
                list.Add(p);
            }
            return list;
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            while (true)
            {
                if (current == null)
                {
                    index++;
                    if (index >= parts.Count) return 0;
                    current = new FileStream(parts[index], FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20);
                }
                int n = current.Read(buffer, offset, count);
                if (n > 0) { BytesRead += n; return n; }
                current.Dispose();
                current = null;
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && current != null) { current.Dispose(); current = null; }
            base.Dispose(disposing);
        }

        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return false; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { throw new NotSupportedException(); } }
        public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
        public override void Flush() { }
        public override long Seek(long o, SeekOrigin s) { throw new NotSupportedException(); }
        public override void SetLength(long v) { throw new NotSupportedException(); }
        public override void Write(byte[] b, int o, int c) { throw new NotSupportedException(); }
    }

    static class Pak
    {
        public const string Magic = "POPAIPK1";
        public const string BaseName = "PopaiMohoTools.pak";
        // 1 GB parts: safe on FAT32 drives and for sending (POPAI_PART_SIZE overrides it for testing)
        public static readonly long PartSize = EnvLong("POPAI_PART_SIZE", 1000L * 1000 * 1000);
        static long EnvLong(string name, long fallback) { long v; return long.TryParse(Environment.GetEnvironmentVariable(name), out v) && v > 0 ? v : fallback; }
        const long CompressLimit = 300L * 1024 * 1024;  // bigger files are stored as they are

        static readonly HashSet<string> NoCompress = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".safetensors", ".bin", ".pt", ".pth", ".onnx", ".zip", ".gz", ".whl", ".png", ".jpg", ".jpeg", ".7z", ".xz", ".bz2"
        };

        static void ReadFully(Stream s, byte[] buf, int count)
        {
            int got = 0;
            while (got < count)
            {
                int n = s.Read(buf, got, count - got);
                if (n <= 0) throw new EndOfStreamException("The package is incomplete. Copy all of its PopaiMohoTools.pak parts again.");
                got += n;
            }
        }

        public const string EncryptedMagic = "POPAIENC";
        public const string MetaFile = "PopaiMohoTools.meta";

        static SymmetricAlgorithm Cipher(byte[] secret, byte[] iv)
        {
            var aes = Aes.Create();
            aes.KeySize = 256;
            aes.Mode = CipherMode.CBC;
            aes.Padding = PaddingMode.PKCS7;
            aes.Key = secret;
            aes.IV = iv;
            return aes;
        }

        /// <summary>Starts an encrypted package on <paramref name="raw"/>; write the package into the returned stream.</summary>
        public static Stream Encrypt(Stream raw, byte[] secret)
        {
            var iv = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(iv);
            var magic = Encoding.ASCII.GetBytes(EncryptedMagic);
            raw.Write(magic, 0, magic.Length);
            raw.Write(iv, 0, iv.Length);
            return new CryptoStream(raw, Cipher(secret, iv).CreateEncryptor(), CryptoStreamMode.Write);
        }

        /// <summary>True when the package needs a key (the first bytes say so).</summary>
        public static bool IsEncrypted(List<string> parts)
        {
            if (parts.Count == 0) return false;
            var b = new byte[8];
            using (var f = File.OpenRead(parts[0])) if (f.Read(b, 0, 8) != 8) return false;
            return Encoding.ASCII.GetString(b) == EncryptedMagic;
        }

        /// <summary>Opens the package for reading: decrypts it when it is encrypted.</summary>
        public static Stream Open(PartReader raw, byte[] secret)
        {
            var magic = new byte[8];
            ReadFully(raw, magic, 8);
            string m = Encoding.ASCII.GetString(magic);
            Stream s;
            if (m == EncryptedMagic)
            {
                if (secret == null) throw new InvalidDataException("This package needs a licence key.");
                var iv = new byte[16];
                ReadFully(raw, iv, 16);
                s = new CryptoStream(raw, Cipher(secret, iv).CreateDecryptor(), CryptoStreamMode.Read);
                var inner = new byte[8];
                try { ReadFully(s, inner, 8); }
                catch (CryptographicException) { inner = new byte[8]; }
                if (Encoding.ASCII.GetString(inner) != Magic)
                    throw new InvalidDataException("This installer was made with a different package key than the key server has now. Make the installer again.");
                return s;
            }
            if (m != Magic) throw new InvalidDataException("This is not a Popai Moho Tools package.");
            return raw;
        }

        public static void WriteHeader(Stream s)
        {
            var b = Encoding.ASCII.GetBytes(Magic);
            s.Write(b, 0, b.Length);
        }

        public static void WriteEnd(Stream s)
        {
            var b = Encoding.ASCII.GetBytes("PPKX");
            s.Write(b, 0, b.Length);
        }

        static void WriteEntryHeader(Stream s, string path, bool deflate, long original, long stored)
        {
            var bw = new BinaryWriter(s, Encoding.UTF8, true);
            bw.Write(Encoding.ASCII.GetBytes("PPKE"));
            bw.Write((byte)(deflate ? 1 : 0));
            var p = Encoding.UTF8.GetBytes(path);
            bw.Write((ushort)p.Length);
            bw.Write(p);
            bw.Write(original);
            bw.Write(stored);
            bw.Flush();
        }

        public static void WriteBytes(Stream s, string path, byte[] data)
        {
            using (var ms = new MemoryStream(data)) WriteEntry(s, path, ms, data.LongLength, false, null);
        }

        /// <summary>Write one entry. <paramref name="progress"/> receives source bytes as they are read.</summary>
        public static void WriteEntry(Stream s, string path, Stream source, long length, bool allowCompress, Action<long> progress)
        {
            var buf = new byte[1 << 20];
            string ext = Path.GetExtension(path);
            if (allowCompress && length > 512 && length < CompressLimit && !NoCompress.Contains(ext))
            {
                var data = new byte[length];
                ReadFully(source, data, (int)length);
                uint crc = Crc32.Update(0, data, 0, data.Length);
                byte[] packed;
                using (var ms = new MemoryStream())
                {
                    using (var z = new DeflateStream(ms, CompressionLevel.Optimal, true)) z.Write(data, 0, data.Length);
                    packed = ms.ToArray();
                }
                bool deflate = packed.Length < data.Length * 0.95;
                byte[] body = deflate ? packed : data;
                WriteEntryHeader(s, path, deflate, length, body.LongLength);
                s.Write(body, 0, body.Length);
                s.Write(BitConverter.GetBytes(crc), 0, 4);
                if (progress != null) progress(length);
                return;
            }
            WriteEntryHeader(s, path, false, length, length);
            uint c = 0;
            long left = length;
            while (left > 0)
            {
                int n = source.Read(buf, 0, (int)Math.Min(buf.Length, left));
                if (n <= 0) throw new IOException("The file " + path + " changed size while it was being packed.");
                c = Crc32.Update(c, buf, 0, n);
                s.Write(buf, 0, n);
                left -= n;
                if (progress != null) progress(n);
            }
            s.Write(BitConverter.GetBytes(c), 0, 4);
        }

        public sealed class Entry
        {
            public string Path;
            public bool Deflate;
            public long Original;
            public long Stored;
        }

        public static void ReadHeader(Stream s)
        {
            var b = new byte[8];
            ReadFully(s, b, 8);
            if (Encoding.ASCII.GetString(b) != Magic) throw new InvalidDataException("This is not a Popai Moho Tools package.");
        }

        /// <summary>Next entry header, or null at the end of the package.</summary>
        public static Entry Next(Stream s)
        {
            var tag = new byte[4];
            ReadFully(s, tag, 4);
            string t = Encoding.ASCII.GetString(tag);
            if (t == "PPKX") return null;
            if (t != "PPKE") throw new InvalidDataException("The package is damaged. Copy its PopaiMohoTools.pak parts again.");
            var br = new BinaryReader(s, Encoding.UTF8, true);
            var e = new Entry();
            e.Deflate = br.ReadByte() == 1;
            int len = br.ReadUInt16();
            var p = new byte[len];
            ReadFully(s, p, len);
            e.Path = Encoding.UTF8.GetString(p);
            e.Original = br.ReadInt64();
            e.Stored = br.ReadInt64();
            if (e.Path.Contains("..") || e.Path.StartsWith("/") || e.Path.Contains(":"))
                throw new InvalidDataException("The package contains an unsafe path: " + e.Path);
            return e;
        }

        /// <summary>Copy the entry's data to <paramref name="target"/> (or discard it when null) and check its CRC.</summary>
        public static void Extract(Stream s, Entry e, Stream target)
        {
            var buf = new byte[1 << 20];
            uint crc = 0;
            if (e.Deflate)
            {
                var stored = new byte[e.Stored];
                ReadFully(s, stored, (int)e.Stored);
                using (var z = new DeflateStream(new MemoryStream(stored), CompressionMode.Decompress))
                {
                    long left = e.Original;
                    while (left > 0)
                    {
                        int n = z.Read(buf, 0, (int)Math.Min(buf.Length, left));
                        if (n <= 0) throw new InvalidDataException("The package is damaged (" + e.Path + ").");
                        crc = Crc32.Update(crc, buf, 0, n);
                        if (target != null) target.Write(buf, 0, n);
                        left -= n;
                    }
                }
            }
            else
            {
                long left = e.Stored;
                while (left > 0)
                {
                    int n = s.Read(buf, 0, (int)Math.Min(buf.Length, left));
                    if (n <= 0) throw new EndOfStreamException("The package is incomplete. Copy all of its PopaiMohoTools.pak parts again.");
                    crc = Crc32.Update(crc, buf, 0, n);
                    if (target != null) target.Write(buf, 0, n);
                    left -= n;
                }
            }
            var c = new byte[4];
            ReadFully(s, c, 4);
            if (BitConverter.ToUInt32(c, 0) != crc)
                throw new InvalidDataException("A file in the package is damaged (" + e.Path + "). Copy the PopaiMohoTools.pak parts again.");
        }
    }
}
