// The pet's window: shows frames and bubbles, reports clicks and dropped files to serve.mjs, decides nothing about files.
// Compiled in memory by host.ps1 when the pet starts (C# 5, no exe or dll is left on disk). ASCII only; all words come from serve.mjs.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using D = System.Drawing;
using F = System.Windows.Forms;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace JaJa {
  // ---------- pictures ----------
  sealed class Anim { public bool Loop; public int At; public int[] Cut, Ms; }
  sealed class Page {
    public BitmapSource Bmp; public Int32Rect[] Src; public Point[] Off; public long Bytes, Used;
    BitmapSource[] cut;
    public BitmapSource At(int n) {
      if (cut == null) cut = new BitmapSource[Src.Length];
      if (cut[n] == null) { CroppedBitmap c = new CroppedBitmap(Bmp, Src[n]); c.Freeze(); cut[n] = c; }
      return cut[n];
    }
  }
  /// One look at one body size: either a single picture with a regular grid, or one picture per animation (made from a photo).
  sealed class Sheet {
    public string Key, File, Dir; public int Cols, W, H, Top, Ground, Px, Gap, Faces;
    public Dictionary<string, Anim> Anims = new Dictionary<string, Anim>();
    public readonly Dictionary<string, Page> Pages = new Dictionary<string, Page>();
    internal static BitmapSource Load(string file) {
      BitmapImage b = new BitmapImage(); b.BeginInit(); b.CacheOption = BitmapCacheOption.OnLoad; b.CreateOptions = BitmapCreateOptions.IgnoreImageCache; b.UriSource = new Uri(file); b.EndInit(); b.Freeze(); return b;
    }
    /// Null while the picture of this animation is not there yet.
    public Page Get(string anim) {
      string name = Dir == null ? "all" : anim; Page p;
      if (Pages.TryGetValue(name, out p)) return p;
      p = new Page();
      if (Dir == null) {
        p.Bmp = Load(File); int rows = p.Bmp.PixelHeight / H; p.Src = new Int32Rect[Cols * rows]; p.Off = new Point[p.Src.Length];
        for (int i = 0; i < p.Src.Length; i++) p.Src[i] = new Int32Rect(i % Cols * W, i / Cols * H, W, H);
      } else {
        string png = Path.Combine(Dir, anim + ".png"), txt = Path.Combine(Dir, anim + ".txt");
        if (!System.IO.File.Exists(txt)) return null;
        int[][] rows = System.IO.File.ReadAllLines(txt).Where(l => l.Length > 0).Select(l => l.Split(' ').Select(int.Parse).ToArray()).ToArray();
        p.Bmp = Load(png); p.Src = rows.Select(r => new Int32Rect(r[0], r[1], r[2], r[3])).ToArray(); p.Off = rows.Select(r => new Point(r[4], r[5])).ToArray();
      }
      p.Bytes = (long)p.Bmp.PixelWidth * p.Bmp.PixelHeight * 4; Pages[name] = p; return p;
    }
  }

  public sealed class Pet {
    [StructLayout(LayoutKind.Sequential)] struct Info { public uint Size, Time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Info i);
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
    // Only the time of the last key or mouse use, never which key.
    static uint LastInput() { Info i = new Info(); i.Size = 8; GetLastInputInfo(ref i); return i.Time; }

    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static object Get(Map m, string k) { object v; return m != null && m.TryGetValue(k, out v) ? v : null; }
    static string Str(Map m, string k) { object v = Get(m, k); return v == null ? null : Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture); }
    static bool Yes(Map m, string k) { object v = Get(m, k); return v is bool && (bool)v; }
    static double Num(Map m, string k, double other) { object v = Get(m, k); return v == null || v is string || v is bool ? other : Convert.ToDouble(v); }
    static object[] List(Map m, string k) { object[] a = Get(m, k) as object[]; return a ?? new object[0]; }
    static SolidColorBrush Brush(string c) { SolidColorBrush b = new SolidColorBrush((Color)ColorConverter.ConvertFromString(c)); b.Freeze(); return b; }

    readonly string dir, box;
    readonly Random dice = new Random();
    readonly SolidColorBrush ink = Brush("#3A2A33"), paper = Brush("#FFFDF7"), mint = Brush("#8FE0BD");
    readonly FontFamily font = new FontFamily("Microsoft YaHei UI");

    Pet(string dir, string box) { this.dir = dir; this.box = box; }
    public static void Run(string dir, string box) {
      bool first; System.Threading.Mutex one = new System.Threading.Mutex(true, box == null ? "JaJaPet" : "JaJaPetTest", out first);
      if (!first) return;
      // A small still picture needs no graphics card, and without one it takes less memory.
      RenderOptions.ProcessRenderMode = System.Windows.Interop.RenderMode.SoftwareOnly;
      new Pet(dir, box).Start();
      one.ReleaseMutex();
    }
    /// The Node that came with the installer, else the one on this computer.
    string Node { get { string own = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(dir)), "node\\node.exe"); return File.Exists(own) ? own : "node.exe"; } }

    // ---------- the head: node serve.mjs ----------
    Process head; int crashes; bool closing;
    void StartHead() {
      ProcessStartInfo i = new ProcessStartInfo(Node, "\"" + Path.Combine(dir, "serve.mjs") + "\"");
      i.UseShellExecute = false; i.CreateNoWindow = true; i.RedirectStandardInput = true; i.RedirectStandardOutput = true;
      Process p = new Process(); p.StartInfo = i;
      // Lines arrive on another thread; nothing has to ask for them again and again.
      p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) {
        win.Dispatcher.BeginInvoke(new Action(delegate {
          if (p != head || closing) return;
          if (e.Data != null) { Safe(delegate { Read((Map)Json.DeserializeObject(e.Data)); }); return; }
          if (++crashes > 3) { win.Close(); return; }
          StartHead();
        }));
      };
      p.Start(); head = p; p.BeginOutputReadLine();
      Send("{\"t\":\"hello\"}");
    }
    void Send(string json) {
      StringBuilder b = new StringBuilder(json.Length + 16);
      foreach (char c in json) if (c < 128) b.Append(c); else b.Append("\\u").Append(((int)c).ToString("x4"));
      try { head.StandardInput.WriteLine(b.ToString()); head.StandardInput.Flush(); } catch { }
    }
    void Send(params object[] pairs) { Map m = new Map(); for (int i = 0; i < pairs.Length; i += 2) m[(string)pairs[i]] = pairs[i + 1]; Send(Json.Serialize(m)); }

    // A timer whose tick throws must go on; the problem goes to a small log.
    string ErrorLog { get { return box != null ? Path.Combine(box, "errors.txt") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JaJa\\pet\\errors.txt"); } }
    void Problem(Exception e) { try { if (!File.Exists(ErrorLog) || new FileInfo(ErrorLog).Length < 200000) File.AppendAllText(ErrorLog, DateTime.Now + " " + e + "\r\n"); } catch { } }
    void Safe(Action f) { try { f(); } catch (Exception e) { Problem(e); } }

    // ---------- windows: a small one for the pet, and one for the bubble that is only there while something is said ----------
    // The third one is what lies on the floor; it is only there while there is something to eat.
    readonly Window win = new Window(), talk = new Window(), crumbs = new Window();
    readonly Canvas floor = new Canvas(); readonly Image pic = new Image(); readonly ScaleTransform turn = new ScaleTransform(1, 1);
    readonly Border bubble = new Border(); readonly StackPanel stack = new StackPanel(); readonly WrapPanel buttons = new WrapPanel(); readonly TextBlock text = new TextBlock();
    readonly ContextMenu menu = new ContextMenu();
    readonly DispatcherTimer anim = new DispatcherTimer(DispatcherPriority.Normal), pump = new DispatcherTimer(DispatcherPriority.Normal);
    TextBox input; double dpi = 1;

    static void Bare(Window w) { w.WindowStyle = WindowStyle.None; w.AllowsTransparency = true; w.Background = Brushes.Transparent; w.Topmost = true; w.ShowInTaskbar = false; w.ShowActivated = false; w.ResizeMode = ResizeMode.NoResize; w.WindowStartupLocation = WindowStartupLocation.Manual; w.UseLayoutRounding = true; w.Left = -4000; w.Top = 0; w.Width = 10; w.Height = 10; }

    // ---------- state ----------
    readonly Dictionary<string, Sheet> sheets = new Dictionary<string, Sheet>(); Sheet sheet, next; long clock;
    readonly Queue<Map> queue = new Queue<Map>();
    int size = 3, frame, shown = -1, gaze = 4, steps, dir1 = 1; double x = double.NaN, y;
    string name = "", mood = "idle"; string[] idles = { "look" };
    bool walk = true, keys = true, shy = true, waiting, asleep, held, tap, paw, hidden, covered, locked, menuOpen, asking; Map menuLater;
    DateTime touched = DateTime.Now, varyAt = DateTime.Now.AddSeconds(9), hush = DateTime.MaxValue, readUntil, tapUntil, curAt = DateTime.Now, strokeAt, checkAt, coverAt;
    D.Point cur = F.Cursor.Position; D.Point? press; uint lastKey; int rubX, rubDir;
    readonly List<DateTime> rubs = new List<DateTime>(), clicks = new List<DateTime>();
    double Cell { get { return sheet.Px / dpi; } }
    // The pile on the floor: what the head said about it, its pictures, which one is shown (left), on which side of the pet it lies.
    Map pile; BitmapSource heap; readonly Image scraps = new Image(); int left, side = -1; bool bite; DateTime pileUntil;
    // home = where it stood before it walked to the pile; goal = where it is walking to right now.
    double pileX, home = double.NaN, goal = double.NaN;
    bool Going { get { return !double.IsNaN(goal); } }

    Sheet Take(Map d) {
      string key = Str(d, "key"); Sheet s;
      if (!sheets.TryGetValue(key, out s)) {
        s = new Sheet { Key = key, File = Str(d, "file"), Dir = Str(d, "dir"), Cols = (int)Num(d, "cols", 1), W = (int)Num(d, "w", 1), H = (int)Num(d, "h", 1), Top = (int)Num(d, "top", 0), Ground = (int)Num(d, "ground", 0), Px = (int)Num(d, "px", 1), Gap = (int)Num(d, "gap", 3), Faces = (int)Num(d, "faces", 0) };
        foreach (KeyValuePair<string, object> p in (Map)Get(d, "anims")) {
          Map a = (Map)p.Value; object[] f = List(a, "frames");
          s.Anims[p.Key] = new Anim { Loop = Yes(a, "loop"), At = (int)Num(a, "at", 0), Cut = f.Select(q => Convert.ToInt32(((object[])q)[0])).ToArray(), Ms = f.Select(q => Convert.ToInt32(((object[])q)[1])).ToArray() };
        }
        sheets[key] = s;
        foreach (string old in sheets.Keys.Where(k => k != key && (sheet == null || k != sheet.Key) && (next == null || k != next.Key)).ToArray()) if (sheets.Count > 8) sheets.Remove(old);
      }
      return s;
    }
    /// The picture of an animation; the least used ones are let go when they take too much memory.
    Page Look(string anim) {
      Page p = sheet.Get(anim);
      if (p == null) return null;
      p.Used = ++clock;
      long sum = 0; foreach (Sheet s in sheets.Values) foreach (Page q in s.Pages.Values) sum += q.Bytes;
      while (sum > 28000000) {
        Sheet from = null; string who = null; long oldest = clock;
        foreach (Sheet s in sheets.Values) foreach (KeyValuePair<string, Page> q in s.Pages) if (q.Value.Used < oldest) { oldest = q.Value.Used; from = s; who = q.Key; }
        if (from == null) break;
        sum -= from.Pages[who].Bytes; from.Pages.Remove(who);
      }
      return p;
    }

    void Place() {
      double cell = Cell; Rect area = SystemParameters.WorkArea;
      win.Width = floor.Width = sheet.W * cell; win.Height = floor.Height = sheet.H * cell;
      // x, y = where its feet stand (bottom centre), kept on the screen.
      double vl = SystemParameters.VirtualScreenLeft, vt = SystemParameters.VirtualScreenTop, vr = vl + SystemParameters.VirtualScreenWidth, vb = vt + SystemParameters.VirtualScreenHeight;
      if (double.IsNaN(x)) { x = area.Right - 170; y = area.Bottom; }
      x = Math.Min(Math.Max(x, vl + 60), vr - 60); y = Math.Min(Math.Max(y, vt + 120), vb);
      win.Left = Math.Round((x - win.Width / 2) * dpi) / dpi; win.Top = Math.Round((y - win.Height + (sheet.H - sheet.Ground - sheet.Gap) * cell) * dpi) / dpi;
      turn.CenterX = 0;
      if (talk.IsVisible) PlaceBubble();
      if (pile != null) PlacePile();
    }

    // ---------- the pile on the floor ----------
    void Drop(Map m) {
      if (m == null) { Sweep(); return; }
      DateTime until = DateTime.Now.AddMilliseconds(Num(m, "ms", 60000));
      if (Yes(m, "keep")) { if (pile != null) pileUntil = until; return; }
      heap = Sheet.Load(Str(m, "file")); pile = m; left = (int)Num(m, "from", 0); pileUntil = until;
      Rect area = SystemParameters.WorkArea; double vl = SystemParameters.VirtualScreenLeft, vr = vl + SystemParameters.VirtualScreenWidth, one = size / dpi;
      side = x > area.Right - 260 ? -1 : x < area.Left + 260 ? 1 : dice.Next(2) * 2 - 1;
      pileX = Math.Min(Math.Max(x + side * (Num(m, "reach", 20) + Num(m, "far", 0)) * one, vl + 60), vr - 60);
      if (double.IsNaN(home)) home = x;
      steps = 0; PlacePile(); if (!hidden && !covered) crumbs.Show();
    }
    void PlacePile() {
      int w = (int)Num(pile, "w", 1), h = (int)Num(pile, "h", 1); double one = size / dpi;
      CroppedBitmap c = new CroppedBitmap(heap, new Int32Rect(0, left * h, w, h)); c.Freeze(); scraps.Source = c;
      crumbs.Width = w * one; crumbs.Height = h * one;
      crumbs.Left = Math.Round((pileX - crumbs.Width / 2) * dpi) / dpi; crumbs.Top = Math.Round((y - sheet.Gap * Cell + one - crumbs.Height) * dpi) / dpi;
    }
    void Bite() { bite = false; if (pile == null) return; if (++left >= (int)Num(pile, "n", 1)) Sweep(); else PlacePile(); }
    void Sweep() { pile = null; heap = null; bite = false; if (crumbs.IsVisible) crumbs.Hide(); }
    /// Picked up or told something else: the walk is off, and where it is now is where it lives.
    void Forget() { Sweep(); home = goal = double.NaN; }
    /// "L" or "R": where the pile lies, seen in the picture (which may be shown mirrored).
    string Beside() { if (sheet.Faces != 0) Turn(side != sheet.Faces); return side * turn.ScaleX < 0 ? "L" : "R"; }
    void PlaceBubble() {
      double vl = SystemParameters.VirtualScreenLeft, vt = SystemParameters.VirtualScreenTop, vr = vl + SystemParameters.VirtualScreenWidth;
      // Without this WPF answers with the size of the words said before.
      foreach (UIElement e in new UIElement[] { text, buttons, stack, bubble }) e.InvalidateMeasure();
      // Measured a little narrower than it will be: a line that just fits must not wrap afterwards and push the buttons out.
      bubble.Measure(new Size(284, 2000)); double w = Math.Ceiling(bubble.DesiredSize.Width) + 4, h = Math.Ceiling(bubble.DesiredSize.Height);
      talk.Width = w; talk.Height = h;
      double top = win.Top + sheet.Top * Cell - h - 5;
      if (top < vt + 4) top = win.Top + (sheet.Ground + 2) * Cell;
      talk.Left = Math.Round(Math.Min(Math.Max(x - w / 2, vl + 4), vr - w - 4) * dpi) / dpi; talk.Top = Math.Round(top * dpi) / dpi;
    }

    // ---------- bubble ----------
    bool Talking { get { return talk.IsVisible; } }
    void HideBubble() { if (talk.IsVisible) talk.Hide(); hush = DateTime.MaxValue; asking = false; input = null; }
    void ShowBubble(Map m) {
      text.Text = Str(m, "say"); buttons.Children.Clear();
      while (stack.Children.Count > 2) stack.Children.RemoveAt(1);
      input = null;
      if (Get(m, "input") != null) {
        input = new TextBox { Text = Str(m, "input"), MaxLength = 30, Width = 170, Margin = new Thickness(0, 6, 0, 0), Padding = new Thickness(4, 3, 4, 3), FontFamily = font, FontSize = 14, BorderBrush = ink, Foreground = ink };
        input.KeyDown += delegate(object s, KeyEventArgs e) { if (e.Key == Key.Return) { e.Handled = true; SendName(); } };
        stack.Children.Insert(1, input);
      }
      foreach (object o in List(m, "buttons")) {
        Map b = o as Map; if (b == null) continue;
        Border x1 = new Border { BorderBrush = ink, BorderThickness = new Thickness(1.5), CornerRadius = new CornerRadius(5), Padding = new Thickness(12, 2, 12, 3), Margin = new Thickness(8, 7, 0, 0), Cursor = Cursors.Hand, Background = buttons.Children.Count == 0 ? mint : paper };
        x1.Child = new TextBlock { Text = Str(b, "label"), FontFamily = font, FontSize = 13, Foreground = ink };
        string line = Json.Serialize(Get(b, "send")); bool named = Yes(b, "input"); if (named) inputFor = Str((Map)Get(b, "send"), "t");
        x1.Tag = line;
        x1.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e) { e.Handled = true; if (named) SendName(); else { HideBubble(); Send(line); } };
        buttons.Children.Add(x1);
      }
      double ms = Num(m, "ms", 6000);
      asking = buttons.Children.Count > 0 && !Yes(m, "soft"); readUntil = DateTime.Now.AddMilliseconds(Math.Min(3500, ms)); hush = DateTime.Now.AddMilliseconds(ms);
      PlaceBubble(); if (!hidden && !covered) talk.Show();
      if (input != null) { talk.Activate(); input.Focus(); input.SelectAll(); }
    }
    void SendName() { if (input == null || input.Text.Trim() == "") return; string v = input.Text; HideBubble(); Send("t", inputFor, "value", v); }
    string inputFor = "name";   // which question the box in the bubble belongs to

    // ---------- animation ----------
    string Base() {
      if (held) return "held";
      if (waiting) return "wait";
      if (mood == "dnd") return "dnd";
      if (steps > 0) return "walk";
      if (mood == "sniff" && pile != null) return "sniff" + Beside();
      return asleep && mood == "idle" ? "sleep" : mood;
    }
    // Something can be played now. Words wait while a question is still open, and until the last ones could be read.
    bool Ready() { return queue.Count > 0 && !held && !(Get(queue.Peek(), "say") != null && Talking && (asking || DateTime.Now < readUntil)); }
    bool Has(string n) { return sheet.Anims.ContainsKey(n) && sheet.Get(n == "idle" ? "idle4" : n) != null; }
    void Next() {
      if (Going && !held) { name = "walk"; frame = 0; return; }
      while (Ready()) {
        Map q = queue.Dequeue();
        if (Get(q, "say") != null) { ShowBubble(q); continue; }
        if (q.ContainsKey("pile")) { Drop((Map)Get(q, "pile")); continue; }
        if (Get(q, "go") != null) {
          bool back = Str(q, "go") == "home"; double to = back ? home : pile == null ? double.NaN : pileX - side * Num(pile, "reach", 20) * size / dpi;
          if (back) { home = double.NaN; Sweep(); }
          if (double.IsNaN(to) || Math.Abs(to - x) < 2) continue;
          if (!Has("walk")) { x = to; Place(); continue; }
          goal = to; steps = 0; name = "walk"; frame = 0; if (sheet.Faces != 0) Turn(Math.Sign(goal - x) != sheet.Faces);
          return;
        }
        if (Yes(q, "side")) {
          // Moves beside the pile make no sense once it is gone.
          if (pile == null) continue;
          name = Str(q, "play") + Beside(); frame = 0; bite = Yes(q, "bite");
          if (Has(name)) return;
          if (bite) Bite();
          continue;
        }
        next = Get(q, "sheet") != null ? Take((Map)Get(q, "sheet")) : null; name = Str(q, "play"); frame = 0;
        if (Has(name)) return;
        // Its picture is not drawn yet: go on without the show, but keep the new body size.
        if (next != null) { sheet = next; next = null; Place(); }
      }
      DateTime now = DateTime.Now; bool quiet = !waiting && !Talking && !menuOpen;
      // Left alone for ten minutes it naps for five, then is up again for ten.
      double alone = (now - touched).TotalMinutes;
      asleep = quiet && mood == "idle" && alone >= 10 && alone % 15 >= 10;
      if (quiet && !held && !asleep && (mood == "idle" || mood == "work") && steps <= 0 && now >= varyAt) {
        varyAt = now.AddSeconds(mood == "work" ? dice.Next(40, 90) : dice.Next(9, 24));
        if (walk && mood == "idle" && !win.IsMouseOver && dice.Next(3) == 0) {
          Rect area = SystemParameters.WorkArea;
          dir1 = x > area.Right - 260 ? -1 : x < area.Left + 260 ? 1 : dice.Next(2) * 2 - 1;
          steps = dice.Next(1800, 5000);
          if (sheet.Faces != 0) Turn(dir1 != sheet.Faces);
        } else if (idles.Length > 0) { name = idles[dice.Next(idles.Length)]; frame = 0; if (Has(name)) return; }
      }
      if (!quiet) steps = 0;
      name = Base(); frame = 0;
      if (!Has(name)) name = "idle";
    }
    void Turn(bool other) { turn.ScaleX = other ? -1 : 1; }
    void Show(string anim, int at) {
      Page p = Look(anim); if (p == null) return;
      int n = sheet.Anims[anim].Cut[at]; double cell = Cell; Int32Rect r = p.Src[n]; Point o = p.Off[n];
      pic.Source = p.At(n); pic.Width = r.Width * cell; pic.Height = r.Height * cell;
      Canvas.SetLeft(pic, o.X * cell); Canvas.SetTop(pic, o.Y * cell);
      if (sheet.Faces != 0) turn.CenterX = (sheet.W / 2.0 - o.X) * cell; else if (turn.ScaleX != 1) Turn(false);
    }
    // The picture of the current moment; while it only sits there, the one that looks where the mouse is.
    void ShowNow(int at) { Show(name == "idle" ? "idle" + gaze : name, at); }
    void Step() {
      Anim a; sheet.Anims.TryGetValue(name, out a);
      bool cut = a != null && a.Loop && !(Going && !held) && (Ready() || held != (name == "held") || waiting != (name == "wait") || (menuOpen && name == "walk"));
      if (a == null || frame >= a.Cut.Length || cut) { Next(); a = sheet.Anims[name]; }
      if (next != null && frame >= a.At) { sheet = next; next = null; Place(); a = sheet.Anims[name]; }
      if (bite && frame >= a.At) Bite();
      int ms = a.Ms[frame]; shown = frame; bool there = false;
      if (DateTime.Now >= tapUntil) { tap = false; ShowNow(frame); }
      if (name == "walk") {
        double by = 1.5 * size * ms / 112.0 / dpi;
        if (!Going) { steps -= ms; x += dir1 * by; } else if (Math.Abs(goal - x) <= by * 1.8) { x = goal; goal = double.NaN; there = true; } else x += Math.Sign(goal - x) * by * 1.8;
        win.Left = Math.Round((x - win.Width / 2) * dpi) / dpi; if (Talking) PlaceBubble(); }
      frame = there ? 1 << 20 : frame + 1;
      anim.Interval = TimeSpan.FromMilliseconds(ms);
    }
    void Restart() { frame = 1 << 20; Safe(Step); }

    // ---------- messages from the head ----------
    void Read(Map m) {
      switch (Str(m, "t")) {
        case "look": {
          if (sheet == null) hidden = Yes(m, "hidden");
          sheet = Take((Map)Get(m, "sheet")); size = (int)Num(m, "size", 3); walk = Yes(m, "walk"); keys = Yes(m, "keys"); shy = Yes(m, "shy"); mood = Str(m, "base"); idles = List(m, "idles").Cast<string>().ToArray(); next = null;
          object[] pos = List(m, "pos"); if (double.IsNaN(x) && pos.Length == 2) { x = Convert.ToDouble(pos[0]); y = Convert.ToDouble(pos[1]); }
          steps = 0; if (sheet.Faces == 0) Turn(false); Place(); Restart(); Wake(); break;
        }
        case "queue": {
          bool changed = mood != Str(m, "base"); mood = Str(m, "base"); idles = List(m, "idles").Cast<string>().ToArray(); object[] items = List(m, "items");
          // A new word replaces the old bubble; questions stay until answered or replaced by another one.
          // While it is hidden nobody sees it: only its size is kept up to date.
          foreach (object q in items) if (!hidden || Get((Map)q, "sheet") != null) queue.Enqueue((Map)q);
          if (sheet == null) break;
          Anim a; bool loop = sheet.Anims.TryGetValue(name, out a) && a.Loop;
          if (loop && !hidden && (changed || Ready())) { if (items.Length > 0) asleep = false; steps = 0; Restart(); }
          break;
        }
        case "menu": SetMenu(m); break;
        case "clear": {
          // Skip what was still waiting, but keep the last body size it would have ended at.
          Sheet last = next; foreach (Map q in queue) if (Get(q, "sheet") != null) last = Take((Map)Get(q, "sheet"));
          queue.Clear(); next = null; HideBubble(); if (last != null) { sheet = last; Place(); }
          Forget(); frame = 1 << 20; break;
        }
        case "open": Open(Str(m, "url")); break;
        // Nobody sees the bubble while the pet is hidden or a film fills the screen.
        case "alarm": if ((hidden || covered) && box == null) tray.ShowBalloonTip(20000, Str(m, "title"), Str(m, "text"), F.ToolTipIcon.Warning); break;
      }
    }
    /// Our own page on this computer, in a window of its own when Edge is there, otherwise in the browser.
    void Open(string url) {
      if (url == null || !url.StartsWith("http://127.0.0.1:")) return;
      object edge = Microsoft.Win32.Registry.GetValue("HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe", "", null);
      if (box != null) { File.WriteAllText(Path.Combine(box, "open.txt"), url); return; }
      try { if (edge != null && File.Exists((string)edge)) { Process.Start((string)edge, "--app=" + url + " --window-size=1080,800"); return; } } catch { }
      Process.Start(url);
    }

    // ---------- several times a second: eyes, paws, bubble; twice a minute: what the head wants to know ----------
    void Tick() {
      DateTime now = DateTime.Now;
      if (now >= hush) HideBubble();
      if (pile != null && now >= pileUntil) { Sweep(); queue.Enqueue(new Map { { "go", "home" } }); }
      if ((now - checkAt).TotalSeconds >= 30) {
        checkAt = now;
        List<int> ids = new List<int>();
        foreach (string n in new[] { "claude", "codex" }) foreach (Process p in Process.GetProcessesByName(n)) { ids.Add(p.Id); p.Dispose(); }
        if (!asking && sheet != null) Send("t", "tick", "away", unchecked((uint)Environment.TickCount - LastInput()) / 1000, "pids", ids.ToArray(), "battery", F.SystemInformation.PowerStatus.PowerLineStatus == F.PowerLineStatus.Offline);
      }
      if ((now - coverAt).TotalSeconds >= 2) { coverAt = now; int state; bool full = shy && SHQueryUserNotificationState(out state) == 0 && state >= 2 && state <= 4; if (full != covered) { covered = full; Wake(); } }
      if (sheet != null && !hidden && !covered) Senses(now);
      if (box != null) Test();
    }
    void Senses(DateTime now) {
      D.Point c = F.Cursor.Position; bool moved = c != cur;
      if (moved) { cur = c; curAt = now; }
      if (tap && now >= tapUntil) { tap = false; ShowNow(Math.Min(shown, sheet.Anims[name].Cut.Length - 1)); }
      uint last = LastInput(); bool used = last != lastKey; lastKey = last;
      if (name != "idle") return;
      double dx = c.X - x * dpi, dy = c.Y - (y * dpi - 14 * size); int gx = 1, gy = 1;
      if ((now - curAt).TotalSeconds < 5) {
        if (dx < -70) gx = 0; else if (dx > 70) gx = 2;
        if (dy < -60 && Math.Abs(dy) > Math.Abs(dx) * 0.35) gy = 0; else if (dy > 40) gy = 2;
      }
      if (turn.ScaleX < 0) gx = 2 - gx;
      int g = gx * 3 + gy;
      if (g != gaze && sheet.Get("idle" + g) != null) { gaze = g; if (!tap) ShowNow(Math.Min(shown, sheet.Anims[name].Cut.Length - 1)); }
      if (used && keys && !moved && input == null && F.Control.MouseButtons == F.MouseButtons.None && (now - curAt).TotalMilliseconds > 200) Tap(now);
    }
    void Tap(DateTime now) { paw = !paw; string n = paw ? "tapR" : "tapL"; if (sheet.Get(n) == null) return; tap = true; tapUntil = now.AddMilliseconds(150); Show(n, 0); }

    // ---------- mouse and food ----------
    // Stroking: the mouse goes back and forth over it, no button needed.
    void Rub(int at) {
      int d = at - rubX; if (Math.Abs(d) < 8) return;
      rubX = at; int to = Math.Sign(d); if (to == rubDir) return;
      rubDir = to; DateTime now = DateTime.Now;
      rubs.RemoveAll(t => (now - t).TotalSeconds >= 1.8); rubs.Add(now);
      if (rubs.Count < 4) return;
      rubs.Clear();
      if (asking || asleep || queue.Count > 0 || (now - strokeAt).TotalSeconds < 4) return;
      strokeAt = touched = now; Send("{\"t\":\"stroke\"}");
    }
    void Moved(object s, MouseEventArgs e) {
      D.Point p = F.Cursor.Position;
      if (e.LeftButton != MouseButtonState.Pressed) { Rub(p.X); return; }
      if (press == null || Math.Abs(p.X - press.Value.X) + Math.Abs(p.Y - press.Value.Y) < 6) return;
      press = null; steps = 0; pic.ReleaseMouseCapture(); HideBubble(); Forget(); asleep = false; held = true; Restart();
      try { win.DragMove(); } finally { held = false; }
      touched = DateTime.Now; x = win.Left + win.Width / 2; y = win.Top + win.Height - (sheet.H - sheet.Ground - sheet.Gap) * Cell; Place();
      Send("t", "pos", "x", (int)x, "y", (int)y);
      queue.Enqueue(new Map { { "play", "land" } }); Restart();
    }
    void Released(object s, MouseButtonEventArgs e) {
      pic.ReleaseMouseCapture(); if (press == null) return;
      press = null; DateTime now = DateTime.Now; touched = now;
      if (asking) return;
      if (asleep) { asleep = false; Send("{\"t\":\"wake\"}"); return; }
      clicks.RemoveAll(t => (now - t).TotalSeconds >= 1.5); clicks.Add(now);
      if (clicks.Count >= 3) { clicks.Clear(); queue.Clear(); Send("{\"t\":\"tickle\"}"); } else if (queue.Count < 2) Send("{\"t\":\"pat\"}");
    }
    void Dropped(object s, DragEventArgs e) {
      waiting = false; touched = DateTime.Now; e.Handled = true; e.Effects = DragDropEffects.None;
      if (!e.Data.GetDataPresent("FileDrop")) return;
      HideBubble(); Send("t", "check", "paths", e.Data.GetData("FileDrop"));
    }

    // ---------- right-click menu, tray ----------
    readonly F.NotifyIcon tray = new F.NotifyIcon(); F.ToolStripItem trayShow, trayExit;
    void SetMenu(Map m) {
      if (menuOpen) { menuLater = m; return; }
      Map t = (Map)Get(m, "tray"); string tip = Str(t, "tip"); tray.Text = tip.Length > 60 ? tip.Substring(0, 60) : tip; trayShow.Text = Str(t, "show"); trayExit.Text = Str(t, "exit");
      menu.Items.Clear(); Add(menu, List(m, "items"));
    }
    void Add(ItemsControl parent, object[] items) {
      foreach (object o in items) {
        Map i = o as Map; if (i == null) { parent.Items.Add(new Separator()); continue; }
        MenuItem x1 = new MenuItem { Header = Str(i, "label"), IsChecked = Yes(i, "on"), IsEnabled = !Yes(i, "off") }; string host = Str(i, "host"), run = Str(i, "run");
        if (Get(i, "items") != null) Add(x1, List(i, "items"));
        else if (Get(i, "send") != null) { string line = Json.Serialize(Get(i, "send")); x1.Click += delegate { HideBubble(); Send(line); }; }
        else if (run != null) x1.Click += delegate { Process.Start(run); };
        else if (host == "startup") x1.Click += delegate { Safe(Startup); Send("{\"t\":\"menu\"}"); };
        else if (host == "hide") x1.Click += delegate { Rest(true); };
        else if (host == "exit") x1.Click += delegate { win.Close(); };
        parent.Items.Add(x1);
      }
    }
    // Start with Windows: a shortcut in the Startup folder, made or removed only by the user's own click.
    void Startup() {
      string link = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "JaJa Pet.lnk");
      if (File.Exists(link)) { File.Delete(link); return; }
      Link.Pet(link, dir);
    }
    /// Out of sight, also after the next start: only the guard goes on, and its pictures leave the memory. The icon beside the clock brings it back.
    void Rest(bool on) {
      hidden = on; touched = DateTime.Now; Send("t", "hid", "on", on);
      if (on) { queue.Clear(); Sweep(); foreach (Sheet s in sheets.Values) s.Pages.Clear(); GC.Collect(); }
      Wake();
    }
    /// Shown or not, moving or not: nothing runs while nobody can see it.
    void Wake() {
      bool seen = !hidden && !covered && sheet != null;
      if (seen) { if (!win.IsVisible) win.Show(); win.Topmost = true; Place(); if (pile != null && !crumbs.IsVisible) crumbs.Show(); } else { if (talk.IsVisible) talk.Hide(); if (crumbs.IsVisible) crumbs.Hide(); if (win.IsVisible && sheet != null) win.Hide(); }
      if (seen && !locked) anim.Start(); else anim.Stop();
      pump.Interval = TimeSpan.FromMilliseconds(locked || !seen ? 1000 : 90);
    }

    // Tests only (JAJA_SANDBOX set): run the lines of <sandbox>\do.txt; "shot <file>" saves a picture of pet and bubble.
    void Test() {
      string file = Path.Combine(box, "do.txt"); if (!File.Exists(file)) return;
      string[] lines = File.ReadAllLines(file); File.Delete(file);
      foreach (string l in lines) {
        string arg = l.Contains(" ") ? l.Substring(l.IndexOf(' ') + 1) : "";
        if (l.StartsWith("{")) Send(l);
        else if (l == "exit") win.Close();
        else if (l == "yes" || l.StartsWith("press ")) { Border b = (Border)buttons.Children[l == "yes" ? 0 : int.Parse(arg)]; string t = (string)b.Tag; HideBubble(); Send(t); }
        else if (l == "wait") waiting = !waiting;
        else if (l == "walk") { steps = 3000; dir1 = arg == "" ? -1 : 1; varyAt = DateTime.Now.AddSeconds(30); if (sheet.Faces != 0) Turn(dir1 != sheet.Faces); Restart(); }
        else if (l == "walkright") { steps = 3000; dir1 = 1; varyAt = DateTime.Now.AddSeconds(30); if (sheet.Faces != 0) Turn(dir1 != sheet.Faces); Restart(); }
        else if (l.StartsWith("drop ")) {
          // The same event Explorer causes, with a real file list, sent to the window's own handlers.
          System.Collections.Specialized.StringCollection list = new System.Collections.Specialized.StringCollection(); list.Add(arg); DataObject data = new DataObject(); data.SetFileDropList(list);
          ConstructorInfo make = typeof(DragEventArgs).GetConstructors(BindingFlags.Instance | BindingFlags.NonPublic)[0];
          foreach (RoutedEvent ev in new[] { DragDrop.DragEnterEvent, DragDrop.DropEvent }) { DragEventArgs a = (DragEventArgs)make.Invoke(new object[] { data, DragDropKeyStates.None, DragDropEffects.All, pic, new Point(5, 5) }); a.RoutedEvent = ev; pic.RaiseEvent(a); }
        }
        else if (l == "click") foreach (RoutedEvent ev in new[] { UIElement.MouseLeftButtonDownEvent, UIElement.MouseLeftButtonUpEvent }) { MouseButtonEventArgs a = new MouseButtonEventArgs(Mouse.PrimaryDevice, 0, MouseButton.Left); a.RoutedEvent = ev; pic.RaiseEvent(a); }
        else if (l == "where") File.WriteAllText(Path.Combine(box, "where.txt"), string.Format(System.Globalization.CultureInfo.InvariantCulture, "{0} {1} {2} {3} {4} {5} dpi={6} talk={7} covered={8} memory={9} pile={10} at={11} seen={12}", win.Left * dpi, win.Top * dpi, win.ActualWidth * dpi, win.ActualHeight * dpi, name, x, dpi, Talking, covered, sheets.Values.SelectMany(s => s.Pages.Values).Sum(p => p.Bytes), pile == null ? -1 : left, pileX, win.IsVisible));
        else if (l == "tap") { Tap(DateTime.Now); tapUntil = DateTime.Now.AddSeconds(2); }
        else if (l == "hold") { held = !held; Restart(); }
        else if (l == "grab") { if (!held) Forget(); held = !held; Restart(); }
        else if (l == "rub") foreach (int k in new[] { 0, 20, 0, 20, 0, 20 }) Rub(k);
        else if (l.StartsWith("name ")) { input.Text = arg; SendName(); }
        else if (l == "calm") varyAt = DateTime.Now.AddMinutes(10);
        else if (l == "nap") touched = DateTime.Now.AddMinutes(-11);
        else if (l == "menu") menu.IsOpen = !menu.IsOpen;
        else if (l == "hide") Rest(!hidden);
        else if (l.StartsWith("shot ")) Shot(arg);
      }
    }
    void Shot(string file) {
      Rect a = new Rect(win.Left, win.Top, win.ActualWidth, win.ActualHeight), all = a; if (Talking) all.Union(new Rect(talk.Left, talk.Top, talk.ActualWidth, talk.ActualHeight)); Rect low = new Rect(crumbs.Left, crumbs.Top, crumbs.ActualWidth, crumbs.ActualHeight); if (crumbs.IsVisible) all.Union(low);
      DrawingVisual v = new DrawingVisual();
      using (DrawingContext dc = v.RenderOpen()) {
        Action<Visual, Rect> put = (what, r) => { RenderTargetBitmap one = new RenderTargetBitmap(Math.Max(1, (int)(r.Width * dpi)), Math.Max(1, (int)(r.Height * dpi)), 96 * dpi, 96 * dpi, PixelFormats.Pbgra32); one.Render(what); dc.DrawImage(one, new Rect(r.X - all.X, r.Y - all.Y, r.Width, r.Height)); };
        put(floor, a); if (crumbs.IsVisible) put(scraps, low); if (Talking) put(bubble, new Rect(talk.Left, talk.Top, talk.ActualWidth, talk.ActualHeight));
      }
      RenderTargetBitmap rt = new RenderTargetBitmap((int)Math.Ceiling(all.Width * dpi), (int)Math.Ceiling(all.Height * dpi), 96 * dpi, 96 * dpi, PixelFormats.Pbgra32); rt.Render(v);
      PngBitmapEncoder e = new PngBitmapEncoder(); e.Frames.Add(BitmapFrame.Create(rt)); using (FileStream o = File.Create(file)) e.Save(o);
    }

    void Start() {
      Bare(win); Bare(talk); Bare(crumbs); win.Title = "JaJa"; talk.Title = "JaJa"; crumbs.Title = "JaJa";
      scraps.Stretch = Stretch.Fill; RenderOptions.SetBitmapScalingMode(scraps, BitmapScalingMode.NearestNeighbor); crumbs.Content = scraps; crumbs.IsHitTestVisible = false;
      win.AllowDrop = true; pic.Stretch = Stretch.Fill; pic.RenderTransform = turn; RenderOptions.SetBitmapScalingMode(pic, BitmapScalingMode.NearestNeighbor); floor.Children.Add(pic); win.Content = floor;
      bubble.Background = paper; bubble.BorderBrush = ink; bubble.BorderThickness = new Thickness(2); bubble.CornerRadius = new CornerRadius(7); bubble.Padding = new Thickness(11, 7, 11, 8); bubble.MaxWidth = 290;
      text.TextWrapping = TextWrapping.Wrap; text.FontFamily = font; text.FontSize = 13; text.LineHeight = 20; text.Foreground = ink;
      buttons.HorizontalAlignment = HorizontalAlignment.Right;
      stack.Children.Add(text); stack.Children.Add(buttons); bubble.Child = stack; talk.Content = bubble;
      bubble.MouseLeftButtonUp += delegate { if (!asking) HideBubble(); };

      pic.MouseLeftButtonDown += delegate { press = F.Cursor.Position; pic.CaptureMouse(); };
      pic.MouseMove += delegate(object s, MouseEventArgs e) { Safe(delegate { Moved(s, e); }); }; pic.MouseLeftButtonUp += delegate(object s, MouseButtonEventArgs e) { Safe(delegate { Released(s, e); }); };
      win.DragEnter += delegate(object s, DragEventArgs e) { if (e.Data.GetDataPresent("FileDrop")) { waiting = true; touched = DateTime.Now; if (sheet.Anims[name].Loop) Safe(Step); } };
      win.DragOver += delegate(object s, DragEventArgs e) { e.Effects = e.Data.GetDataPresent("FileDrop") ? DragDropEffects.Copy : DragDropEffects.None; e.Handled = true; };
      win.DragLeave += delegate { waiting = false; }; win.Drop += delegate(object s, DragEventArgs e) { Safe(delegate { Dropped(s, e); }); };

      menu.FontFamily = font; menu.FontSize = 13; pic.ContextMenu = menu;
      menu.Opened += delegate { menuOpen = true; touched = DateTime.Now; }; menu.Closed += delegate { menuOpen = false; if (menuLater != null) { Map m = menuLater; menuLater = null; Safe(delegate { SetMenu(m); }); } };
      D.Icon icon; using (D.Bitmap b = new D.Bitmap(Path.Combine(dir, "icon.png"))) { IntPtr h = b.GetHicon(); using (D.Icon i = D.Icon.FromHandle(h)) icon = (D.Icon)i.Clone(); DestroyIcon(h); }
      F.ContextMenuStrip strip = new F.ContextMenuStrip(); trayShow = strip.Items.Add("Show"); trayExit = strip.Items.Add("Exit");
      Action back = delegate { Rest(false); };
      trayShow.Click += delegate { back(); }; trayExit.Click += delegate { win.Close(); };
      tray.Icon = icon; tray.Text = "JaJa"; tray.ContextMenuStrip = strip; tray.Visible = true; tray.MouseClick += delegate(object s, F.MouseEventArgs e) { if (e.Button == F.MouseButtons.Left) back(); };

      anim.Tick += delegate { try { Step(); } catch (Exception e) { Problem(e); next = null; name = "idle"; frame = 0; anim.Interval = TimeSpan.FromSeconds(1); } };
      pump.Interval = TimeSpan.FromMilliseconds(90); pump.Tick += delegate { Safe(Tick); };
      Microsoft.Win32.SessionSwitchEventHandler sw = delegate(object s, Microsoft.Win32.SessionSwitchEventArgs e) {
        bool? now = e.Reason == Microsoft.Win32.SessionSwitchReason.SessionLock ? true : e.Reason == Microsoft.Win32.SessionSwitchReason.SessionUnlock ? (bool?)false : null;
        if (now != null) win.Dispatcher.BeginInvoke(new Action(delegate { locked = now.Value; Safe(Wake); }));
      };
      Microsoft.Win32.SystemEvents.SessionSwitch += sw;
      win.SourceInitialized += delegate { dpi = VisualTreeHelper.GetDpi(win).DpiScaleX; };
      win.Loaded += delegate { if (head == null) { StartHead(); pump.Start(); } };
      win.Closed += delegate { closing = true; Microsoft.Win32.SystemEvents.SessionSwitch -= sw; pump.Stop(); anim.Stop(); tray.Visible = false; tray.Dispose(); talk.Close(); crumbs.Close(); try { head.StandardInput.Close(); } catch { } win.Dispatcher.InvokeShutdown(); };
      // One bad frame or message must not take the pet away.
      win.Dispatcher.UnhandledException += delegate(object s, DispatcherUnhandledExceptionEventArgs e) { e.Handled = true; Problem(e.Exception); };
      // The installer asks the pet to leave before it replaces or removes its files.
      leave = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.AutoReset, box == null ? "JaJaPetLeave" : "JaJaPetTestLeave");
      System.Threading.ThreadPool.RegisterWaitForSingleObject(leave, delegate { win.Dispatcher.BeginInvoke(new Action(win.Close)); }, null, -1, true);
      win.Show(); Dispatcher.Run();
    }
    System.Threading.EventWaitHandle leave;
  }
}
