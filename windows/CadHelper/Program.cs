using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

[assembly: AssemblyTitle("Building Schmidt CAD Helper")]
[assembly: AssemblyProduct("Building Schmidt CAD Helper")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

internal static class Program
{
    static readonly IntPtr User = new IntPtr(unchecked((int)0x80000001));
    const string Key = @"Software\Classes\buildingschmidt";
    const string Command = Key + @"\shell\open\command";
    static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BuildingSchmidt", "CAD Helper");
    static readonly string Exe = Path.Combine(Home, "BuildingSchmidtCAD.exe");
    static readonly string Handler = "\"" + Exe + "\" \"%1\"";

    [DllImport("advapi32.dll", CharSet=CharSet.Unicode)]
    static extern int RegSetKeyValueW(IntPtr key, string sub, string name, uint type, string value, uint count);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode)]
    static extern int RegGetValueW(IntPtr key, string sub, string name, uint flags, IntPtr type, StringBuilder value, ref uint count);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode)]
    static extern int RegDeleteTreeW(IntPtr key, string sub);
    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int change, uint flags, IntPtr a, IntPtr b);

    static string Read(string sub, string name)
    {
        var text = new StringBuilder(4096);
        uint bytes = (uint)text.Capacity * 2;
        int result = RegGetValueW(User, sub, name, 2, IntPtr.Zero, text, ref bytes);
        if (result == 2 || result == 3) return "";
        if (result != 0) throw new IOException("Cannot read helper settings (" + result + ").");
        return text.ToString();
    }
    static void Put(string sub, string name, string value)
    {
        int status = RegSetKeyValueW(User, sub, name, 1, value, (uint)(value.Length + 1) * 2);
        if (status != 0) throw new IOException("Cannot save helper settings (" + status + ").");
    }

    static void Setup(bool fromBrowser)
    {
        string current = Read(Command, null);
        bool installed = current.Equals(Handler, StringComparison.OrdinalIgnoreCase);
        if (current != "" && !installed) throw new IOException("Another application handles buildingschmidt links. No settings changed.");
        string source = Assembly.GetExecutingAssembly().Location;
        bool outside = !source.Equals(Exe, StringComparison.OrdinalIgnoreCase);
        if (installed && !fromBrowser)
        {
            int choice = Windows.Message("Current Dropbox folder\n" + Read(Key,"DropboxRoot") +
                "\n\nYes — update the helper or choose a folder\nNo — remove the helper\nCancel — keep current settings", 0x243);
            if (choice == 2) return;
            if (choice == 7)
            {
                if (Windows.Message("Remove the CAD link handler and its folder setting for this user? Your Dropbox files will stay in place.", 0x124) != 6) return;
                if (RegDeleteTreeW(User, Key) != 0) throw new IOException("Unable to unregister the helper.");
                SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
                if (outside) File.Delete(Exe);
                Windows.Message(outside ? "CAD Helper removed." : "CAD Helper unregistered. After closing, remove this file to finish:\n" + Exe);
                return;
            }
        }
        if (!installed && Windows.Message("Install Building Schmidt CAD Helper for this Windows user?\n\nIt opens buildingschmidt links after confirmation. Choose the local Dropbox folder shared across your PCs.\n\nInstall location\n" + Exe, 0x24) != 6) return;
        string selected = null;
        if (installed && outside && !fromBrowser)
        {
            try { selected = Windows.LocalRoot(Read(Key, "DropboxRoot")); }
            catch (IOException) { }
            catch (ArgumentException) { }
        }
        if (selected == null) selected = Windows.Browse(true, installed ? Read(Key, "DropboxRoot") : null);
        if (string.IsNullOrEmpty(selected)) return;
        string root = Windows.LocalRoot(selected);
        if (Windows.Message("Use this folder for Building Schmidt links on this PC?\n\n" + root, 0x24) != 6) return;
        Directory.CreateDirectory(Home);
        if (outside)
        {
            if (File.Exists(Exe) && (!installed || (File.GetAttributes(Exe) & FileAttributes.ReparsePoint) != 0))
                throw new IOException("The install location is already in use. Check " + Exe);
            File.Copy(source, Exe, installed);
        }
        Put(Key, null, "URL:Building Schmidt CAD Helper");
        Put(Key, "URL Protocol", "");
        Put(Key, "DropboxRoot", root);
        Put(Command, null, Handler);
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
        if (Read(Command, null) != Handler || Read(Key,"DropboxRoot") != root) throw new IOException("Windows could not verify the settings.");
        Windows.Message("Ready. In CAD or Software files, add or edit a link and choose a synced file. Paste the copied path into the local path field, then save.");
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--self-test")
        {
            try
            {
                string action;
                if (Paths.Decode("buildingschmidt://open/Q0FEL8OYMS5zdGVw", out action) != "CAD/\u00d81.step" || action != "open") return 2;
                foreach (string invalid in new[] { "../x.step", @"C:\x.step", "bad.exe", "NUL.pdf", @"\\server\other.step" })
                {
                    try { Paths.Check(invalid, false); return 3; }
                    catch (ArgumentException) {}
                }
                if (Paths.Decode("buildingschmidt://software-edit/U3JjL21haW4uY3Bw", out action) != "Src/main.cpp" || action != "software-edit") return 4;
                if (Paths.Decode("buildingschmidt://software-show/U3JjL2FwcC5leGU", out action) != "Src/app.exe" || action != "software-show") return 5;
                foreach (string invalid in new[] { "buildingschmidt://software-open/U3JjL2FwcC5leGU", "buildingschmidt://software-open/U3JjL21haW4ucHk" })
                {
                    try { Paths.Decode(invalid, out action); return 6; }
                    catch (ArgumentException) {}
                }
                if (Environment.OSVersion.Platform == PlatformID.Win32NT)
                {
                    Read(Command, null);
                    Windows.TestDesktop();
                }
                return 0;
            }
            catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        }
        Run(args);
        return 0;
    }

    static void Run(string[] args)
    {
        try
        {
            if (args.Length == 0) { Setup(false); return; }
            if (args.Length != 1) throw new ArgumentException("Unexpected arguments.");
            string url = args[0];
            if (url == "buildingschmidt://setup/") { Setup(true); return; }
            bool pickSoftware = url == "buildingschmidt://pick/software";
            bool pickFile = url == "buildingschmidt://pick/file" || pickSoftware;
            bool pickFolder = url == "buildingschmidt://pick/folder";
            string action = "";
            string path = pickFile || pickFolder ? null : Paths.Decode(url, out action);
            string configured = Read(Key,"DropboxRoot");
            if (configured == "") throw new IOException("Run BuildingSchmidtCAD.exe first to choose a Dropbox folder.");
            string root = Windows.LocalRoot(configured);
            if (path != null) { Windows.Launch(root, path, action); return; }
            string selected = Windows.Browse(pickFolder, root, pickSoftware);
            if (string.IsNullOrEmpty(selected)) return;
            if (!selected.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase))
                throw new IOException("Choose an item inside " + root);
            string relative = Paths.Check(selected.Substring(root.Length + 1), pickFolder, pickSoftware);
            Windows.Resolve(root, relative, pickFolder, pickSoftware);
            Windows.Copy(relative);
            Windows.Message("Copied this relative path. Paste it into Local path in the link editor.\n\n" + relative);
        }
        catch (Exception error)
        {
            Windows.Message(error.GetBaseException().Message, 16);
        }
    }
}
