using System;
using System.Text;
using System.Text.RegularExpressions;

// The website emits one unpadded base64url segment containing a UTF-8 relative
// path. Parse the literal command argument before any URL or path normalization.
internal static class Paths
{
    internal const string Formats = "sldprt sldasm slddrw step stp stl iges igs dwg dxf pdf x_t x_b prt asm ipt iam idw catpart catproduct fcstd f3d f3z 3mf obj sat parasolid mcam mcamx mcx mcx-5 mcx-6 mcx-7 mcx-8 mcx-9";
    internal const string SoftwareProjects = "sln slnx csproj vcxproj fsproj vbproj code-workspace ino pdf zip";
    internal const string SoftwareText = "c cpp cc cxx h hpp hxx py js jsx ts tsx json jsonc yaml yml toml ini cfg conf txt md csv xml html htm css scss sql rs go cs fs vb java kt swift sh bash ps1 bat cmd rb php lua pl r asm s log cmake makefile gitignore env";
    static readonly Regex Device = new Regex(@"\A(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|\z)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    internal static string Check(string path, bool folder, bool software = false)
    {
        if (string.IsNullOrEmpty(path) || path.Length > 480 || path != path.Trim() ||
            Regex.IsMatch(path, @"[\x00-\x1f\x7f<>:""|?*\u202a-\u202e\u2066-\u2069]"))
            throw new ArgumentException("Use a relative path inside the configured Dropbox folder.");
        path = path.Replace('\\', '/');
        foreach (string piece in path.Split('/'))
            if (piece.Length == 0 || piece.Length > 255 || piece.EndsWith(".", StringComparison.Ordinal) ||
                piece.EndsWith(" ", StringComparison.Ordinal) || Device.IsMatch(piece))
                throw new ArgumentException("Invalid or reserved Windows path.");
        Utf8.GetByteCount(path);
        if (!folder && !software)
        {
            string name = path.Substring(path.LastIndexOf('/') + 1);
            int dot = name.LastIndexOf('.');
            if (dot < 1 || Array.IndexOf(Formats.Split(' '), name.Substring(dot + 1).ToLowerInvariant()) < 0)
                throw new ArgumentException("Choose a supported CAD, Mastercam or PDF file.");
        }
        return path;
    }

    internal static string SoftwareMode(string path)
    {
        string name = path.Substring(path.LastIndexOf('/') + 1).ToLowerInvariant();
        string ext = name.Substring(name.LastIndexOf('.') + 1);
        if (name.LastIndexOf('.') > 0 && Array.IndexOf(SoftwareProjects.Split(' '), ext) >= 0) return "open";
        if (Array.IndexOf(SoftwareText.Split(' '), ext) >= 0) return "edit";
        return "show";
    }

    internal static string Decode(string request, out string action)
    {
        if (request == null || request.Length > 2048) throw new ArgumentException("Invalid CAD request.");
        var match = Regex.Match(request, @"\Abuildingschmidt://(open|show|folder|software-open|software-edit|software-show)/([A-Za-z0-9_-]+)\z");
        if (!match.Success) throw new ArgumentException("Invalid CAD request.");
        action = match.Groups[1].Value;
        var token = match.Groups[2].Value.Replace('-', '+').Replace('_', '/');
        var bytes = Convert.FromBase64String(token.PadRight((token.Length+3)/4*4, '='));
        if (Convert.ToBase64String(bytes).TrimEnd('=') != token) throw new FormatException();
        bool software = action.StartsWith("software-", StringComparison.Ordinal);
        string path = Check(Utf8.GetString(bytes), action == "folder", software);
        if (software && action != "software-show" && action != "software-" + SoftwareMode(path))
            throw new ArgumentException("This file type can only be opened safely through its permitted action.");
        return path;
    }
}
