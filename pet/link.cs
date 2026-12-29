// Shortcuts that also work with Chinese folder names on a Windows in another language (WScript.Shell turns those into "?").
// Compiled in memory together with host.cs, and by setup.ps1. ASCII only.
namespace JaJa {
  [System.Runtime.InteropServices.ComImport, System.Runtime.InteropServices.Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
  [System.Runtime.InteropServices.ComImport, System.Runtime.InteropServices.Guid("000214F9-0000-0000-C000-000000000046"), System.Runtime.InteropServices.InterfaceType(System.Runtime.InteropServices.ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellLinkW {
    void GetPath(System.IntPtr file, int n, System.IntPtr data, uint flags);
    void GetIDList(out System.IntPtr list); void SetIDList(System.IntPtr list);
    void GetDescription(System.IntPtr s, int n); void SetDescription([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string s);
    void GetWorkingDirectory(System.IntPtr s, int n); void SetWorkingDirectory([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string s);
    void GetArguments(System.IntPtr s, int n); void SetArguments([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string s);
    void GetHotkey(out short key); void SetHotkey(short key);
    void GetShowCmd(out int how); void SetShowCmd(int how);
    void GetIconLocation(System.IntPtr s, int n, out int index); void SetIconLocation([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string s, int index);
    void SetRelativePath([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string s, uint reserved);
    void Resolve(System.IntPtr window, uint flags); void SetPath([System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.LPWStr)] string s);
  }
  public static class Link {
    /// A shortcut that starts the pet in `pet` (the folder with host.ps1). No working folder is set: the pet must not keep its own folder busy.
    public static void Pet(string file, string pet) {
      Save(file, pet, System.IO.Path.Combine(System.Environment.SystemDirectory, "WindowsPowerShell\\v1.0\\powershell.exe"), "-NoProfile -STA -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File \"" + System.IO.Path.Combine(pet, "host.ps1") + "\"");
    }
    /// A shortcut that opens only the page, without the pet. It runs in a small window of its own, so everybody sees when it has ended.
    public static void Page(string file, string pet, string node) {
      Save(file, pet, node, "\"" + System.IO.Path.Combine(System.IO.Path.GetDirectoryName(pet), "jaja.mjs") + "\" page");
    }
    static void Save(string file, string pet, string program, string arguments) {
      IShellLinkW l = (IShellLinkW)new ShellLink();
      l.SetPath(program); l.SetArguments(arguments); l.SetShowCmd(7); l.SetDescription("JaJa");
      string icon = System.IO.Path.Combine(pet, "jaja.ico"); if (System.IO.File.Exists(icon)) l.SetIconLocation(icon, 0);
      ((System.Runtime.InteropServices.ComTypes.IPersistFile)l).Save(file, true);
    }
  }
}
