using System;
using System.IO;
using System.Text;
using System.Reflection;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

internal static class Windows
{
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr window, string message, string caption, uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern uint GetFinalPathNameByHandleW(SafeFileHandle handle, StringBuilder path, uint size, uint flags);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern uint GetDriveTypeW(string path);
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr ShellExecuteW(IntPtr owner, string verb, string file, string args, string directory, int show);

    internal static int Message(string text, uint flags=64)
    {
        return MessageBoxW(IntPtr.Zero, text, "Building Schmidt CAD Helper", flags | 0x10000);
    }

    // Windows Forms comes from the installed .NET Framework desktop runtime.
    // Keep the build independent of Office, SolidWorks and Dropbox installations.
    static Type Forms(string name)
    {
        return Type.GetType("System.Windows.Forms." + name + ", System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089", true);
    }
    internal static string Browse(bool folder, string root, bool software = false)
    {
        Type type = Forms(folder ? "FolderBrowserDialog" : "OpenFileDialog");
        using (var dialog = (IDisposable)Activator.CreateInstance(type))
        {
            string title = root == null ? "Select your Dropbox folder on this PC" : "Select a synced " + (folder ? "folder" : software ? "software file" : "CAD file") + " inside " + root;
            type.GetProperty(folder ? "Description" : "Title").SetValue(dialog, title);
            if (folder) type.GetProperty("ShowNewFolderButton").SetValue(dialog, false);
            else
            {
                type.GetProperty("DereferenceLinks").SetValue(dialog, false);
                type.GetProperty("RestoreDirectory").SetValue(dialog, true);
                type.GetProperty("Filter").SetValue(dialog, software ? "All files|*.*" : "CAD, Mastercam and PDF|*." + Paths.Formats.Replace(" ", ";*."));
            }
            if (root != null) type.GetProperty(folder ? "SelectedPath" : "InitialDirectory").SetValue(dialog, root);
            object result = type.GetMethod("ShowDialog", Type.EmptyTypes).Invoke(dialog, null);
            return result.ToString() == "OK" ? (string)type.GetProperty(folder ? "SelectedPath" : "FileName").GetValue(dialog) : null;
        }
    }
    internal static void Copy(string path)
    {
        Forms("Clipboard").GetMethod("SetText", new Type[] { typeof(string) }).Invoke(null, new object[] { path });
    }

    internal static string LocalRoot(string selection)
    {
        string root = Path.GetFullPath(selection).TrimEnd('\\');
        if (root.Length < 4 || root[1] != ':' || root[2] != '\\' || GetDriveTypeW(root.Substring(0,3)) != 3 || !Directory.Exists(root))
            throw new IOException("Select a Dropbox folder on a local fixed drive.");
        Verify(root, true);
        return root;
    }

    // Resolve handles so a symlink, junction, short name or redirected drive
    // cannot send the launch outside the selected root. Cloud placeholders
    // which still resolve to the expected file are allowed.
    static void Verify(string path, bool folder)
    {
        if (!(folder ? Directory.Exists(path) : File.Exists(path)))
            throw new IOException("Check the Dropbox folder and make sure this item is synced on this PC.\n\n" + path);
        using (var file = CreateFileW(path, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero))
        {
            var final = new StringBuilder(32768);
            if (file.IsInvalid) throw new IOException("Windows could not verify the selected item.");
            uint length = GetFinalPathNameByHandleW(file, final, (uint)final.Capacity, 0);
            if (length == 0 || length >= final.Capacity ||
                !string.Equals(final.ToString(), @"\\?\" + path, StringComparison.OrdinalIgnoreCase))
                throw new IOException("Only direct paths in your Dropbox folder are supported. Check for shortcuts or redirected folders.");
        }
    }
    internal static string Resolve(string root, string relative, bool folder, bool software = false)
    {
        string combined = Path.Combine(root, Paths.Check(relative, folder, software).Replace('/', '\\'));
        string path = Path.GetFullPath(combined);
        if (!path.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase) || !path.Equals(combined, StringComparison.Ordinal))
            throw new IOException("Choose an item inside the configured Dropbox folder.");
        Verify(path, folder);
        return path;
    }
    internal static void TestDesktop()
    {
        if (System.Threading.Thread.CurrentThread.GetApartmentState() != System.Threading.ApartmentState.STA)
            throw new InvalidOperationException("The picker requires an STA thread.");
        foreach (string name in new[] { "OpenFileDialog", "FolderBrowserDialog" })
            using (var dialog = (IDisposable)Activator.CreateInstance(Forms(name))) {}
        if (Forms("Clipboard").GetMethod("SetText", new Type[] { typeof(string) }) == null)
            throw new MissingMethodException();
        string test = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(test);
        try
        {
            string root = LocalRoot(test);
            Directory.CreateDirectory(Path.Combine(root, "CAD"));
            File.WriteAllText(Path.Combine(root, "CAD", "part.step"), "test");
            Resolve(root, "CAD", true);
            Resolve(root, "CAD/part.step", false);
            File.WriteAllText(Path.Combine(root, "CAD", "main.cpp"), "test");
            Resolve(root, "CAD/main.cpp", false, true);
        }
        finally { Directory.Delete(test, true); }
    }

    internal static void Launch(string root, string relative, string action)
    {
        bool folder = action == "folder";
        bool software = action.StartsWith("software-", StringComparison.Ordinal);
        bool reveal = action == "show" || action == "software-show";
        bool edit = action == "software-edit";
        string path = Resolve(root, relative, folder, software);
        if (reveal) path = Path.GetDirectoryName(path);
        string verb = edit ? "Open this file in Notepad" : reveal || folder ? "Open this folder" : "Open this file";
        if (Message(verb + " on your PC?\n\n" + path +
            "\n\nOnly continue if you requested this item and trust its source.", 0x124) != 6) return;
        // Repeat the check after the confirmation dialog.
        Resolve(root, relative, folder, software);
        if (reveal) Verify(path, true);
        // Script/source extensions must not execute through their default association.
        string executable = edit ? Path.Combine(Environment.SystemDirectory, "notepad.exe") : path;
        string arguments = edit ? "\"" + path + "\"" : null;
        if (ShellExecuteW(IntPtr.Zero, "open", executable, arguments, Environment.SystemDirectory, 1).ToInt64() <= 32)
            throw new IOException("Windows could not open this item. Check the default app for its file type.");
    }
}
