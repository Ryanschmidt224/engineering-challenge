using System;
using System.Text;
using System.Text.RegularExpressions;

// The website emits one unpadded base64url segment containing a UTF-8 relative
// path. Parse the literal command argument before any URL or path normalization.
internal static class Paths
{
    internal const string Formats = "sldprt sldasm slddrw step stp stl iges igs dwg dxf pdf x_t x_b prt asm ipt iam idw catpart catproduct fcstd f3d f3z 3mf obj sat parasolid mcam mcamx mcx mcx-5 mcx-6 mcx-7 mcx-8 mcx-9";
    static readonly Regex Device = new Regex(@"\A(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|\z)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    internal static string Check(string path, bool folder)
    {
        if (string.IsNullOrEmpty(path) || path.Length > 480 || path != path.Trim() ||
            Regex.IsMatch(path, @"[\x00-\x1f\x7f<>:""|?*\u202a-\u202e\u2066-\u2069]"))
            throw new ArgumentException("Use a relative path inside the configured Dropbox folder.");
        path = path.Replace('\\', '/');
        foreach (string piece in path.Split('/'))
            if (piece.Length == 0 || piece.Length > 255 || piece.EndsWith(".", StringComparison.Ordinal) ||
                piece.EndsWith(" ", StringComparison.Ordinal) || Device.IsMatch(piece))
                throw new ArgumentException("Invalid or reserved Windows path.");
        if (!folder)
        {
            string name = path.Substring(path.LastIndexOf('/') + 1);
            int dot = name.LastIndexOf('.');
            if (dot < 1 || Array.IndexOf(Formats.Split(' '), name.Substring(dot + 1).ToLowerInvariant()) < 0)
                throw new ArgumentException("Choose a supported CAD, Mastercam or PDF file.");
        }
        return path;
    }

    internal static string Decode(string request, out string action)
    {
        if (request == null || request.Length > 2048) throw new ArgumentException("Invalid CAD request.");
        var match = Regex.Match(request, @"\Abuildingschmidt://(open|show|folder)/([A-Za-z0-9_-]+)\z");
        if (!match.Success) throw new ArgumentException("Invalid CAD request.");
        action = match.Groups[1].Value;
        var token = match.Groups[2].Value.Replace('-', '+').Replace('_', '/');
        var bytes = Convert.FromBase64String(token.PadRight((token.Length+3)/4*4, '='));
        if (Convert.ToBase64String(bytes).TrimEnd('=') != token) throw new FormatException();
        return Check(Utf8.GetString(bytes), action == "folder");
    }
}
