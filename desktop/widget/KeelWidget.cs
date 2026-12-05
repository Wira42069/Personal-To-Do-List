// Keel Ultra-Lightweight Native Windows Desktop Clock / Stopwatch Widget + Opt-In Context Sticky Notes.
// Zero Electron, zero DirectX/WPF: pure Win32 UpdateLayeredWindow (per-pixel ARGB alpha) + GDI+ + WinForms.
// ~20 MB RAM, 0.0% idle CPU, instant startup, never grey-boxes, never steals focus.
// Pure C# 5 — compiles directly with Windows' built-in .NET Framework 4.x csc.exe.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;
using Microsoft.Win32;

namespace KeelDesktopWidget
{
    // =========================================================================
    // Win32 Native Interop
    // =========================================================================
    internal static class Native
    {
        public const int WS_EX_LAYERED = 0x00080000;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WS_EX_TOPMOST = 0x00000008;

        public const int WM_HOTKEY = 0x0312;
        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int MA_NOACTIVATE = 3;

        public const uint MOD_ALT = 0x0001;
        public const uint MOD_SHIFT = 0x0004;
        public const uint MOD_NOREPEAT = 0x4000;
        public const uint VK_K = 0x4B;
        public const uint VK_S = 0x53;

        public const int SW_SHOWNOACTIVATE = 4;
        public const int ULW_ALPHA = 0x02;
        public const byte AC_SRC_OVER = 0x00;
        public const byte AC_SRC_ALPHA = 0x01;

        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint EVENT_OBJECT_NAMECHANGE = 0x800C;
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
        public const uint WINEVENT_SKIPOWNPROCESS = 0x0002;
        public const int OBJID_WINDOW = 0;

        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOACTIVATE = 0x0010;

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X, Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct SIZE { public int cx, cy; }

        [StructLayout(LayoutKind.Sequential, Pack = 1)]
        public struct BLENDFUNCTION
        {
            public byte BlendOp;
            public byte BlendFlags;
            public byte SourceConstantAlpha;
            public byte AlphaFormat;
        }

        public delegate void WinEventDelegate(
            IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
            int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool UpdateLayeredWindow(
            IntPtr hwnd, IntPtr hdcDst, ref POINT pptDst, ref SIZE psize,
            IntPtr hdcSrc, ref POINT pptSrc, int crKey, ref BLENDFUNCTION pblend, int dwFlags);

        [DllImport("user32.dll")]
        public static extern IntPtr GetDC(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

        [DllImport("gdi32.dll")]
        public static extern IntPtr CreateCompatibleDC(IntPtr hDC);

        [DllImport("gdi32.dll")]
        public static extern bool DeleteDC(IntPtr hDC);

        [DllImport("gdi32.dll")]
        public static extern IntPtr SelectObject(IntPtr hDC, IntPtr hObject);

        [DllImport("gdi32.dll")]
        public static extern bool DeleteObject(IntPtr hObject);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        public static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(
            uint eventMin, uint eventMax, IntPtr hmodWinEventProc,
            WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("kernel32.dll")]
        public static extern bool SetProcessWorkingSetSize(IntPtr proc, IntPtr min, IntPtr max);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        public static void TrimMemory()
        {
            try { SetProcessWorkingSetSize(Process.GetCurrentProcess().Handle, new IntPtr(-1), new IntPtr(-1)); } catch { }
        }
    }

    // =========================================================================
    // JSON, Config, Palettes & Data Models
    // =========================================================================
    internal static class JsonUtil
    {
        public static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false);

        private static JavaScriptSerializer NewSer()
        {
            JavaScriptSerializer s = new JavaScriptSerializer();
            s.MaxJsonLength = 8 * 1024 * 1024;
            return s;
        }

        public static Dictionary<string, object> ParseDict(string json)
        {
            if (string.IsNullOrWhiteSpace(json)) return null;
            if (json.Length > 0 && json[0] == '\uFEFF') json = json.Substring(1);
            try { return NewSer().DeserializeObject(json) as Dictionary<string, object>; }
            catch { return null; }
        }

        public static string Serialize(object obj) { return NewSer().Serialize(obj); }

        public static Dictionary<string, object> Obj(Dictionary<string, object> d, string k)
        {
            object v;
            if (d != null && d.TryGetValue(k, out v)) return v as Dictionary<string, object>;
            return null;
        }

        public static object[] Arr(Dictionary<string, object> d, string k)
        {
            object v;
            if (d != null && d.TryGetValue(k, out v)) return v as object[];
            return null;
        }

        public static string Str(Dictionary<string, object> d, string k, string def)
        {
            object v;
            if (d != null && d.TryGetValue(k, out v) && v != null) return Convert.ToString(v);
            return def;
        }

        public static bool Bool(Dictionary<string, object> d, string k, bool def)
        {
            object v;
            if (d != null && d.TryGetValue(k, out v) && v != null)
            {
                if (v is bool) return (bool)v;
                bool b;
                if (bool.TryParse(Convert.ToString(v), out b)) return b;
            }
            return def;
        }

        public static double Num(Dictionary<string, object> d, string k, double def)
        {
            object v;
            if (d != null && d.TryGetValue(k, out v) && v != null)
            {
                try { return Convert.ToDouble(v); } catch { }
            }
            return def;
        }
    }

    internal sealed class WidgetConfig
    {
        public string Style = "pill";       // "pill" | "card" | "floating"
        public bool SyncPalette = true;
        public string BgColor = "#1a1a22";
        public string TextColor = "#f2f2f6";
        public string AccentColor = "#8b6cef";
        public double BgOpacity = 0.78;
        public double Opacity = 0.96;
        public double IdleOpacity = 0.82;
        public bool Border = true;
        public double Radius = 20.0;
        public double Scale = 1.0;
        public string Font = "sans";        // "sans" | "serif" | "mono"
        public bool Format24h = true;
        public bool ShowSeconds = true;
        public bool ShowDate = false;
        public bool ShowFocusTimer = true;
        public string DefaultMode = "clock";
        public bool AlwaysOnTop = true;
        public bool HoverControls = true;
        public bool HasPosition = false;
        public int PosX = 0;
        public int PosY = 0;
        public bool StickyEnabled = false;
        public bool RepopOnRevisit = false;
        public bool SilenceInFocus = true;

        public string Theme = "dark";
        public string Palette = "obsidian";

        public static WidgetConfig FromBundle(Dictionary<string, object> root)
        {
            WidgetConfig c = new WidgetConfig();
            if (root == null) return c;
            c.Theme = JsonUtil.Str(root, "theme", "dark");
            c.Palette = JsonUtil.Str(root, "palette", "obsidian");
            Dictionary<string, object> w = JsonUtil.Obj(root, "widget");
            if (w == null) return c;

            c.Style = JsonUtil.Str(w, "style", c.Style);
            c.SyncPalette = JsonUtil.Bool(w, "syncPalette", c.SyncPalette);
            c.BgColor = JsonUtil.Str(w, "bgColor", c.BgColor);
            c.TextColor = JsonUtil.Str(w, "textColor", c.TextColor);
            c.AccentColor = JsonUtil.Str(w, "accentColor", c.AccentColor);
            c.BgOpacity = Clamp(JsonUtil.Num(w, "bgOpacity", c.BgOpacity), 0.0, 1.0);
            c.Opacity = Clamp(JsonUtil.Num(w, "opacity", c.Opacity), 0.25, 1.0);
            c.IdleOpacity = Clamp(JsonUtil.Num(w, "idleOpacity", c.IdleOpacity), 0.20, 1.0);
            c.Border = JsonUtil.Bool(w, "border", c.Border);
            c.Radius = Clamp(JsonUtil.Num(w, "radius", c.Radius), 0.0, 32.0);
            c.Scale = Clamp(JsonUtil.Num(w, "scale", c.Scale), 0.65, 1.80);
            c.Font = JsonUtil.Str(w, "font", c.Font);
            c.Format24h = JsonUtil.Bool(w, "format24h", c.Format24h);
            c.ShowSeconds = JsonUtil.Bool(w, "showSeconds", c.ShowSeconds);
            c.ShowDate = JsonUtil.Bool(w, "showDate", c.ShowDate);
            c.ShowFocusTimer = JsonUtil.Bool(w, "showFocusTimer", c.ShowFocusTimer);
            c.DefaultMode = JsonUtil.Str(w, "defaultMode", c.DefaultMode);
            c.AlwaysOnTop = JsonUtil.Bool(w, "alwaysOnTop", c.AlwaysOnTop);
            c.HoverControls = JsonUtil.Bool(w, "hoverControls", c.HoverControls);
            c.StickyEnabled = JsonUtil.Bool(w, "stickyEnabled", c.StickyEnabled);
            c.RepopOnRevisit = JsonUtil.Bool(w, "repopOnRevisit", c.RepopOnRevisit);
            c.SilenceInFocus = JsonUtil.Bool(w, "silenceInFocus", c.SilenceInFocus);

            Dictionary<string, object> pos = JsonUtil.Obj(w, "position");
            if (pos != null && pos.ContainsKey("x") && pos.ContainsKey("y"))
            {
                c.HasPosition = true;
                c.PosX = (int)Math.Round(JsonUtil.Num(pos, "x", 0));
                c.PosY = (int)Math.Round(JsonUtil.Num(pos, "y", 0));
            }
            return c;
        }

        public Dictionary<string, object> ToBundleDict()
        {
            Dictionary<string, object> w = new Dictionary<string, object>();
            w["style"] = Style;
            w["syncPalette"] = SyncPalette;
            w["bgColor"] = BgColor;
            w["textColor"] = TextColor;
            w["accentColor"] = AccentColor;
            w["bgOpacity"] = Math.Round(BgOpacity, 3);
            w["opacity"] = Math.Round(Opacity, 3);
            w["idleOpacity"] = Math.Round(IdleOpacity, 3);
            w["border"] = Border;
            w["radius"] = Math.Round(Radius, 1);
            w["scale"] = Math.Round(Scale, 2);
            w["font"] = Font;
            w["format24h"] = Format24h;
            w["showSeconds"] = ShowSeconds;
            w["showDate"] = ShowDate;
            w["showFocusTimer"] = ShowFocusTimer;
            w["defaultMode"] = DefaultMode;
            w["alwaysOnTop"] = AlwaysOnTop;
            w["hoverControls"] = HoverControls;
            w["stickyEnabled"] = StickyEnabled;
            w["repopOnRevisit"] = RepopOnRevisit;
            w["silenceInFocus"] = SilenceInFocus;
            if (HasPosition)
            {
                Dictionary<string, object> p = new Dictionary<string, object>();
                p["x"] = PosX; p["y"] = PosY;
                w["position"] = p;
            }
            else w["position"] = null;

            Dictionary<string, object> root = new Dictionary<string, object>();
            root["theme"] = Theme;
            root["palette"] = Palette;
            root["widget"] = w;
            root["updatedAt"] = DateTime.UtcNow.ToString("o");
            return root;
        }

        private static double Clamp(double v, double lo, double hi) { return v < lo ? lo : (v > hi ? hi : v); }
    }

    internal sealed class ResolvedColors
    {
        public Color Bg, Text, Accent, Surface, Sidebar, Line;
        public bool IsLight;

        public static ResolvedColors Resolve(WidgetConfig cfg)
        {
            bool dark = true;
            if (cfg.Theme == "light") dark = false;
            else if (cfg.Theme == "system")
            {
                try
                {
                    object val = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 0);
                    if (val is int && (int)val == 1) dark = false;
                }
                catch { }
            }

            string p = (cfg.Palette ?? "obsidian").ToLowerInvariant();
            string bgHex = "#1b1b20", textHex = "#ebebef", accHex = "#8b6cef";
            string surfHex = "#262626", sideHex = "#161616", lineHex = "#363636";

            if (p == "gemini")
            {
                if (dark) { bgHex = "#17191d"; textHex = "#e6eaf2"; accHex = "#a8c7fa"; surfHex = "#1e1f20"; sideHex = "#1b1c1d"; lineHex = "#333537"; }
                else { bgHex = "#ffffff"; textHex = "#1f1f1f"; accHex = "#0b57d0"; surfHex = "#ffffff"; sideHex = "#f0f4f9"; lineHex = "#dde3ea"; }
            }
            else if (p == "claude")
            {
                if (dark) { bgHex = "#242320"; textHex = "#f5f4ef"; accHex = "#d97757"; surfHex = "#30302e"; sideHex = "#1f1e1d"; lineHex = "#3e3e3a"; }
                else { bgHex = "#faf9f5"; textHex = "#1a1918"; accHex = "#c96442"; surfHex = "#ffffff"; sideHex = "#f0eee6"; lineHex = "#e3e0d6"; }
            }
            else if (p == "chatgpt")
            {
                if (dark) { bgHex = "#1c1c1c"; textHex = "#ececec"; accHex = "#10a37f"; surfHex = "#2f2f2f"; sideHex = "#171717"; lineHex = "#3a3a3a"; }
                else { bgHex = "#ffffff"; textHex = "#0d0d0d"; accHex = "#10a37f"; surfHex = "#ffffff"; sideHex = "#f9f9f9"; lineHex = "#e5e5e5"; }
            }
            else if (p == "sea")
            {
                if (dark) { bgHex = "#112026"; textHex = "#dce6e8"; accHex = "#6fb8c4"; surfHex = "#152328"; sideHex = "#111d22"; lineHex = "#26363b"; }
                else { bgHex = "#f6f7f5"; textHex = "#1c2830"; accHex = "#0e4a57"; surfHex = "#ffffff"; sideHex = "#edf0ee"; lineHex = "#d8dfdc"; }
            }
            else
            {
                if (dark) { bgHex = "#1b1b20"; textHex = "#ebebef"; accHex = "#8b6cef"; surfHex = "#262626"; sideHex = "#161616"; lineHex = "#363636"; }
                else { bgHex = "#ffffff"; textHex = "#1e1e24"; accHex = "#7852ee"; surfHex = "#ffffff"; sideHex = "#f6f6f6"; lineHex = "#e0e0e0"; }
            }

            if (!cfg.SyncPalette)
            {
                if (!string.IsNullOrEmpty(cfg.BgColor)) bgHex = cfg.BgColor;
                if (!string.IsNullOrEmpty(cfg.TextColor)) textHex = cfg.TextColor;
                if (!string.IsNullOrEmpty(cfg.AccentColor)) accHex = cfg.AccentColor;
            }

            ResolvedColors r = new ResolvedColors();
            r.Bg = ParseHex(bgHex, Color.FromArgb(27, 27, 32));
            r.Text = ParseHex(textHex, Color.FromArgb(235, 235, 239));
            r.Accent = ParseHex(accHex, Color.FromArgb(139, 108, 239));
            r.Surface = ParseHex(surfHex, r.Bg);
            r.Sidebar = ParseHex(sideHex, r.Bg);
            r.Line = ParseHex(lineHex, Color.FromArgb(54, 54, 54));
            r.IsLight = (0.299 * r.Bg.R + 0.587 * r.Bg.G + 0.114 * r.Bg.B) / 255.0 > 0.60;
            return r;
        }

        public static Color ParseHex(string hex, Color fallback)
        {
            if (string.IsNullOrEmpty(hex)) return fallback;
            string s = hex.Trim();
            if (s.StartsWith("#")) s = s.Substring(1);
            if (s.Length != 6) return fallback;
            try
            {
                return Color.FromArgb(255,
                    Convert.ToByte(s.Substring(0, 2), 16),
                    Convert.ToByte(s.Substring(2, 2), 16),
                    Convert.ToByte(s.Substring(4, 2), 16));
            }
            catch { return fallback; }
        }

        public static Color Alpha(Color c, double a)
        {
            if (a < 0) a = 0;
            if (a > 1) a = 1;
            return Color.FromArgb((int)Math.Round(a * 255.0), c.R, c.G, c.B);
        }
    }

    internal sealed class FocusInfo
    {
        public string TaskId, Title, VisionColor;
        public DateTime StartedUtc;
        public double TargetSec, PausedMs;
        public bool HasPausedAt;
        public DateTime PausedUtc;

        public static FocusInfo FromDict(Dictionary<string, object> d)
        {
            if (d == null) return null;
            string title = JsonUtil.Str(d, "title", "");
            string started = JsonUtil.Str(d, "startedAt", "");
            if (string.IsNullOrEmpty(title) || string.IsNullOrEmpty(started)) return null;
            DateTime st;
            if (!DateTime.TryParse(started, null, System.Globalization.DateTimeStyles.AdjustToUniversal, out st)) return null;
            FocusInfo f = new FocusInfo();
            f.TaskId = JsonUtil.Str(d, "taskId", "");
            f.Title = title;
            f.VisionColor = JsonUtil.Str(d, "visionColor", "");
            f.StartedUtc = st;
            f.TargetSec = JsonUtil.Num(d, "targetSec", 1500);
            f.PausedMs = JsonUtil.Num(d, "pausedMs", 0);
            string pa = JsonUtil.Str(d, "pausedAt", "");
            DateTime pt;
            if (!string.IsNullOrEmpty(pa) && DateTime.TryParse(pa, null, System.Globalization.DateTimeStyles.AdjustToUniversal, out pt))
            {
                f.HasPausedAt = true;
                f.PausedUtc = pt;
            }
            return f;
        }

        public string FormatRemaining()
        {
            DateTime refUtc = HasPausedAt ? PausedUtc : DateTime.UtcNow;
            double elapsed = Math.Max(0, (refUtc - StartedUtc).TotalSeconds - (PausedMs / 1000.0));
            double rem = TargetSec - elapsed;
            int abs = (int)Math.Abs(Math.Floor(rem));
            string txt = string.Format("{0:D2}:{1:D2}", abs / 60, abs % 60);
            return rem >= 0 ? txt : "+" + txt;
        }
    }

    internal sealed class NoteItem
    {
        public string Id, Title, Content, Scope, Process, AppLabel, Host, DocId, Url, TitleMatch, Status;
        public bool AutoPop, Minimized, HasPos;
        public int PosX, PosY, PosW, PosH;

        public static NoteItem FromDict(Dictionary<string, object> d)
        {
            if (d == null) return null;
            string id = JsonUtil.Str(d, "id", "");
            if (string.IsNullOrEmpty(id)) return null;
            NoteItem n = new NoteItem();
            n.Id = id;
            n.Title = JsonUtil.Str(d, "title", "Untitled flow");
            n.Content = JsonUtil.Str(d, "content", "");
            n.Scope = JsonUtil.Str(d, "scope", "exact");
            n.Status = JsonUtil.Str(d, "status", "active");
            n.AutoPop = JsonUtil.Bool(d, "autoPop", true);
            n.Minimized = JsonUtil.Bool(d, "minimized", false);

            Dictionary<string, object> m = JsonUtil.Obj(d, "matcher");
            if (m != null)
            {
                n.Process = JsonUtil.Str(m, "process", "");
                n.AppLabel = JsonUtil.Str(m, "appLabel", "");
                n.Host = JsonUtil.Str(m, "host", "");
                n.DocId = JsonUtil.Str(m, "docId", "");
                n.Url = JsonUtil.Str(m, "url", "");
                n.TitleMatch = JsonUtil.Str(m, "titleMatch", "");
            }
            Dictionary<string, object> pos = JsonUtil.Obj(d, "position");
            if (pos != null && pos.ContainsKey("x") && pos.ContainsKey("y"))
            {
                n.HasPos = true;
                n.PosX = (int)Math.Round(JsonUtil.Num(pos, "x", 0));
                n.PosY = (int)Math.Round(JsonUtil.Num(pos, "y", 0));
                n.PosW = Math.Max(260, (int)Math.Round(JsonUtil.Num(pos, "w", 356)));
                n.PosH = Math.Max(200, (int)Math.Round(JsonUtil.Num(pos, "h", 316)));
            }
            return n;
        }

        public string ScopeDisplayLabel()
        {
            if (Scope == "site") return !string.IsNullOrEmpty(Host) ? Host : "Whole site";
            if (Scope == "app") return !string.IsNullOrEmpty(AppLabel) ? AppLabel : (!string.IsNullOrEmpty(Process) ? Process : "Whole app");
            if (!string.IsNullOrEmpty(DocId)) return "This document";
            if (!string.IsNullOrEmpty(Host)) return "This tab";
            return "This thread";
        }
    }

    // =========================================================================
    // Lazy-Loaded UIAutomation Helper (NOT loaded into RAM until Sticky Notes are ON!)
    // =========================================================================
    internal static class BrowserUrlReader
    {
        public static string TryRead(IntPtr hwnd)
        {
            try
            {
                AutomationElement root = AutomationElement.FromHandle(hwnd);
                if (root == null) return "";
                string fallback = "";
                string hit = FindOmnibox(root, 0, ref fallback);
                return !string.IsNullOrEmpty(hit) ? hit : fallback;
            }
            catch { return ""; }
        }

        private static string FindOmnibox(AutomationElement el, int depth, ref string fallback)
        {
            if (el == null || depth > 10) return "";
            ControlType ct;
            try { ct = el.Current.ControlType; } catch { return ""; }
            if (ct == ControlType.Document) return "";

            if (ct == ControlType.Edit)
            {
                string name = "";
                try { name = el.Current.Name ?? ""; } catch { }
                bool isBar =
                    name.IndexOf("address", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf("url", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf("location", StringComparison.OrdinalIgnoreCase) >= 0;

                object pat;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
                {
                    string val = "";
                    try { val = ((ValuePattern)pat).Current.Value ?? ""; } catch { }
                    val = val.Trim();
                    if (!string.IsNullOrEmpty(val))
                    {
                        if (isBar) return val;
                        if (string.IsNullOrEmpty(fallback) && LooksLikeUrl(val)) fallback = val;
                    }
                }
                return "";
            }

            TreeWalker walker = TreeWalker.ControlViewWalker;
            AutomationElement child = null;
            try { child = walker.GetFirstChild(el); } catch { return ""; }
            int visited = 0;
            while (child != null && visited < 40)
            {
                visited++;
                string hit = FindOmnibox(child, depth + 1, ref fallback);
                if (!string.IsNullOrEmpty(hit)) return hit;
                try { child = walker.GetNextSibling(child); } catch { break; }
            }
            return "";
        }

        private static bool LooksLikeUrl(string val)
        {
            if (val.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                val.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return true;
            return val.Contains(".") && !val.Contains(" ") && val.Length < 400;
        }
    }

    // =========================================================================
    // Built-In WinEvent Foreground Context Watcher (zero extra child processes)
    // =========================================================================
    internal sealed class BuiltInContextWatcher
    {
        private static readonly HashSet<string> BrowserProcs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "brave", "chrome", "msedge", "firefox", "vivaldi", "opera", "arc", "zen"
        };

        private readonly int _ownPid;
        private readonly Action<string, string, string> _onContext;
        private Native.WinEventDelegate _hookDelegate;
        private IntPtr _hookFg = IntPtr.Zero;
        private IntPtr _hookName = IntPtr.Zero;
        private readonly System.Windows.Forms.Timer _debounce;
        private string _lastSig = "";
        private int _version = 0;
        private bool _running = false;

        public BuiltInContextWatcher(Action<string, string, string> onContext)
        {
            _ownPid = Process.GetCurrentProcess().Id;
            _onContext = onContext;
            _debounce = new System.Windows.Forms.Timer();
            _debounce.Interval = 140;
            _debounce.Tick += delegate
            {
                _debounce.Stop();
                InspectForeground();
            };
        }

        public void Start()
        {
            if (_running) return;
            _running = true;
            _lastSig = "";
            _hookDelegate = new Native.WinEventDelegate(OnWinEvent);
            _hookFg = Native.SetWinEventHook(
                Native.EVENT_SYSTEM_FOREGROUND, Native.EVENT_SYSTEM_FOREGROUND,
                IntPtr.Zero, _hookDelegate, 0, 0,
                Native.WINEVENT_OUTOFCONTEXT | Native.WINEVENT_SKIPOWNPROCESS);
            _hookName = Native.SetWinEventHook(
                Native.EVENT_OBJECT_NAMECHANGE, Native.EVENT_OBJECT_NAMECHANGE,
                IntPtr.Zero, _hookDelegate, 0, 0,
                Native.WINEVENT_OUTOFCONTEXT | Native.WINEVENT_SKIPOWNPROCESS);
            InspectForeground();
        }

        public void Stop()
        {
            if (!_running) return;
            _running = false;
            _debounce.Stop();
            if (_hookFg != IntPtr.Zero) { Native.UnhookWinEvent(_hookFg); _hookFg = IntPtr.Zero; }
            if (_hookName != IntPtr.Zero) { Native.UnhookWinEvent(_hookName); _hookName = IntPtr.Zero; }
            _hookDelegate = null;
        }

        private void OnWinEvent(IntPtr hHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwThread, uint dwTime)
        {
            if (!_running) return;
            if (eventType == Native.EVENT_OBJECT_NAMECHANGE)
            {
                if (idObject != Native.OBJID_WINDOW || hwnd != Native.GetForegroundWindow()) return;
            }
            _debounce.Stop();
            _debounce.Start();
        }

        public void InspectForeground()
        {
            IntPtr hwnd = Native.GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return;

            uint pidRaw;
            Native.GetWindowThreadProcessId(hwnd, out pidRaw);
            int pid = (int)pidRaw;
            if (pid <= 0 || pid == _ownPid) return;

            StringBuilder sb = new StringBuilder(512);
            int len = Native.GetWindowText(hwnd, sb, sb.Capacity);
            string title = len > 0 ? sb.ToString() : "";
            if (title.StartsWith("Keel Clock Widget", StringComparison.OrdinalIgnoreCase) ||
                title.StartsWith("Keel Sticky Note", StringComparison.OrdinalIgnoreCase)) return;

            string procName = "";
            try { using (Process p = Process.GetProcessById(pid)) { procName = p.ProcessName ?? ""; } } catch { }
            if (string.IsNullOrEmpty(procName) && string.IsNullOrEmpty(title)) return;
            if (procName.Equals("ShellExperienceHost", StringComparison.OrdinalIgnoreCase) ||
                procName.Equals("SearchHost", StringComparison.OrdinalIgnoreCase)) return;

            int reqVer = Interlocked.Increment(ref _version);
            bool isBrowser = BrowserProcs.Contains(procName);

            ThreadPool.QueueUserWorkItem(delegate
            {
                string url = isBrowser ? BrowserUrlReader.TryRead(hwnd) : "";
                if (reqVer != Volatile.Read(ref _version)) return;
                string sig = procName.ToLowerInvariant() + "|" + title + "|" + url;
                if (sig == _lastSig) return;
                _lastSig = sig;
                _onContext(procName, title, url);
            });
        }
    }

    // =========================================================================
    // Ultra-Lightweight Per-Pixel Alpha Clock / Stopwatch Window (UpdateLayeredWindow)
    // =========================================================================
    internal sealed class ClockLayeredForm : Form
    {
        private sealed class HitBtn
        {
            public string Id;
            public RectangleF Rect;
            public string Tip;
            public bool Enabled = true;
        }

        private readonly AppController _ctl;
        private WidgetConfig _cfg;
        private ResolvedColors _colors;
        private FocusInfo _activeFocus;
        private NoteItem _matchedNote;
        private bool _hasMinimizedNote;
        private string _activeCtxLabel = "";

        private string _mode = "clock";
        private readonly Stopwatch _sw = new Stopwatch();
        private bool _swRunning = false;

        private bool _hovered = false;
        private double _curOpacity = 0.85;
        private double _curChrome = 0.0;
        private string _hoverBtnId = null;
        private readonly List<HitBtn> _buttons = new List<HitBtn>();
        private RectangleF _resizeRect = RectangleF.Empty;

        private bool _dragging = false;
        private Point _dragCursorStart;
        private Point _dragFormStart;
        private bool _resizing = false;
        private int _resizeStartX;
        private double _resizeStartScale;

        private readonly System.Windows.Forms.Timer _tickTimer;
        private readonly System.Windows.Forms.Timer _animTimer;
        private readonly ToolTip _toolTip;
        private string _lastTipBtn = null;
        private string _lastClockSig = "";
        private readonly ContextMenuStrip _menu;

        public string CurrentMode { get { return _mode; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_LAYERED | Native.WS_EX_TOOLWINDOW | Native.WS_EX_NOACTIVATE;
                if (_cfg == null || _cfg.AlwaysOnTop) cp.ExStyle |= Native.WS_EX_TOPMOST;
                return cp;
            }
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        public ClockLayeredForm(AppController ctl, WidgetConfig initialConfig)
        {
            _ctl = ctl;
            _cfg = initialConfig;
            _colors = ResolvedColors.Resolve(initialConfig);
            _mode = initialConfig.DefaultMode == "stopwatch" ? "stopwatch" : "clock";
            _curOpacity = Math.Min(_cfg.Opacity, _cfg.IdleOpacity);
            _curChrome = _cfg.HoverControls ? 0.0 : 1.0;

            Text = "Keel Clock Widget";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = initialConfig.AlwaysOnTop;
            Size = new Size(260, 120);

            _toolTip = new ToolTip { InitialDelay = 350, AutoPopDelay = 4000 };
            _menu = BuildContextMenu();

            _tickTimer = new System.Windows.Forms.Timer();
            _tickTimer.Interval = 250;
            _tickTimer.Tick += OnTick;

            _animTimer = new System.Windows.Forms.Timer();
            _animTimer.Interval = 16; // smooth 60fps only during brief 160ms hover transitions, stopped otherwise (0% idle CPU!)
            _animTimer.Tick += OnAnimTick;

            MouseEnter += delegate { SetHovered(true); };
            MouseLeave += OnMouseLeaveCheck;
            MouseMove += OnMouseMoveForm;
            MouseDown += OnMouseDownForm;
            MouseUp += OnMouseUpForm;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Native.RegisterHotKey(Handle, 9001, Native.MOD_ALT | Native.MOD_SHIFT | Native.MOD_NOREPEAT, Native.VK_K);
            Native.RegisterHotKey(Handle, 9002, Native.MOD_ALT | Native.MOD_SHIFT | Native.MOD_NOREPEAT, Native.VK_S);
            RestoreOrDefaultPosition();
            RenderFrame();
            _tickTimer.Start();
            // Trim unused startup pages once shown so RAM stays ultra-low
            Native.TrimMemory();
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            try
            {
                Native.UnregisterHotKey(Handle, 9001);
                Native.UnregisterHotKey(Handle, 9002);
            }
            catch { }
            base.OnHandleDestroyed(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Native.WM_MOUSEACTIVATE)
            {
                m.Result = new IntPtr(Native.MA_NOACTIVATE);
                return;
            }
            if (m.Msg == Native.WM_HOTKEY)
            {
                int id = m.WParam.ToInt32();
                if (id == 9001) _ctl.AttachOrToggleStickyNote();
                else if (id == 9002) ToggleStopwatchFromHotkey();
                return;
            }
            base.WndProc(ref m);
        }

        private ContextMenuStrip BuildContextMenu()
        {
            ContextMenuStrip cm = new ContextMenuStrip();
            cm.Opening += delegate
            {
                cm.Items.Clear();
                cm.Items.Add(_mode == "stopwatch" ? "Switch to Clock" : "Switch to Stopwatch", null, delegate { SwitchMode(); });
                cm.Items.Add(new ToolStripSeparator());
                ToolStripMenuItem stickyItem = new ToolStripMenuItem("Context Sticky Notes") { Checked = _cfg.StickyEnabled };
                stickyItem.Click += delegate { _ctl.SetStickyEnabled(!_cfg.StickyEnabled); };
                cm.Items.Add(stickyItem);
                cm.Items.Add("Attach / Toggle Sticky Note  (Alt+Shift+K)", null, delegate { _ctl.AttachOrToggleStickyNote(); });
                cm.Items.Add(new ToolStripSeparator());
                cm.Items.Add("Open Keel", null, delegate { _ctl.OpenKeelApp("/today"); });
                cm.Items.Add("Widget Settings…", null, delegate { _ctl.OpenKeelApp("/settings"); });
                cm.Items.Add("Reset Position", null, delegate { ResetPosition(); });
                cm.Items.Add(new ToolStripSeparator());
                cm.Items.Add("Close Widget", null, delegate { _ctl.RequestShutdown(); });
            };
            return cm;
        }

        public void ApplyConfig(WidgetConfig cfg)
        {
            _cfg = cfg;
            _colors = ResolvedColors.Resolve(cfg);
            if (!_swRunning && _sw.ElapsedMilliseconds == 0)
            {
                string want = cfg.DefaultMode == "stopwatch" ? "stopwatch" : "clock";
                if (_mode != want) _mode = want;
            }
            if (IsHandleCreated)
            {
                Native.SetWindowPos(
                    Handle,
                    cfg.AlwaysOnTop ? Native.HWND_TOPMOST : Native.HWND_NOTOPMOST,
                    0, 0, 0, 0,
                    Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
            }
            _lastClockSig = "";
            StartAnimIfNeeded();
            RenderFrame();
        }

        public void SetFocusInfo(FocusInfo focus)
        {
            _activeFocus = focus;
            _lastClockSig = "";
            RenderFrame();
        }

        public void SetMatchedNote(NoteItem note, bool minimized, string ctxLabel)
        {
            _matchedNote = note;
            _hasMinimizedNote = minimized;
            _activeCtxLabel = ctxLabel ?? "";
            _lastClockSig = "";
            RenderFrame();
        }

        public void BringToFrontSmooth()
        {
            if (!IsHandleCreated) return;
            Native.ShowWindow(Handle, Native.SW_SHOWNOACTIVATE);
            Native.SetWindowPos(Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
            if (!_cfg.AlwaysOnTop)
                Native.SetWindowPos(Handle, Native.HWND_NOTOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
        }

        public void SwitchMode()
        {
            _mode = _mode == "clock" ? "stopwatch" : "clock";
            _tickTimer.Interval = (_mode == "stopwatch" && _swRunning) ? 50 : 250;
            _lastClockSig = "";
            StartAnimIfNeeded();
            RenderFrame();
            _ctl.NotifyModeChanged(_mode);
        }

        public void ToggleStopwatchFromHotkey()
        {
            if (_mode != "stopwatch")
            {
                _mode = "stopwatch";
                _ctl.NotifyModeChanged(_mode);
            }
            ToggleStopwatch();
        }

        private void ToggleStopwatch()
        {
            if (_swRunning)
            {
                _sw.Stop();
                _swRunning = false;
                _tickTimer.Interval = 250;
            }
            else
            {
                _sw.Start();
                _swRunning = true;
                _tickTimer.Interval = 50;
            }
            _lastClockSig = "";
            StartAnimIfNeeded();
            RenderFrame();
        }

        private void ResetStopwatch()
        {
            _sw.Reset();
            _swRunning = false;
            _tickTimer.Interval = 250;
            _lastClockSig = "";
            StartAnimIfNeeded();
            RenderFrame();
        }

        private void OnTick(object sender, EventArgs e)
        {
            if (_mode == "stopwatch" && _swRunning)
            {
                RenderFrame();
                return;
            }
            DateTime now = DateTime.Now;
            string focusSig = (_cfg.ShowFocusTimer && _activeFocus != null) ? _activeFocus.FormatRemaining() : "";
            string sig = (_cfg.ShowSeconds ? now.ToString("HHmmss") : now.ToString("HHmm")) + "|" + focusSig;
            if (sig != _lastClockSig)
            {
                _lastClockSig = sig;
                RenderFrame();
            }
        }

        private void SetHovered(bool h)
        {
            if (_hovered == h) return;
            _hovered = h;
            if (!h) { _hoverBtnId = null; _toolTip.Hide(this); _lastTipBtn = null; }
            StartAnimIfNeeded();
        }

        private void OnMouseLeaveCheck(object sender, EventArgs e)
        {
            if (_dragging || _resizing) return;
            Point pt = PointToClient(Cursor.Position);
            if (!ClientRectangle.Contains(pt)) SetHovered(false);
        }

        private void StartAnimIfNeeded()
        {
            if (!_animTimer.Enabled) _animTimer.Start();
        }

        private void OnAnimTick(object sender, EventArgs e)
        {
            double targetOp = _hovered ? _cfg.Opacity : Math.Min(_cfg.Opacity, _cfg.IdleOpacity);
            bool chromeOn = !_cfg.HoverControls || _hovered || _swRunning || _resizing;
            double targetCh = chromeOn ? 1.0 : 0.0;

            double dOp = targetOp - _curOpacity;
            double dCh = targetCh - _curChrome;

            if (Math.Abs(dOp) < 0.015 && Math.Abs(dCh) < 0.015)
            {
                _curOpacity = targetOp;
                _curChrome = targetCh;
                _animTimer.Stop();
            }
            else
            {
                _curOpacity += dOp * 0.28;
                _curChrome += dCh * 0.30;
            }
            RenderFrame();
        }

        private void OnMouseMoveForm(object sender, MouseEventArgs e)
        {
            if (_dragging)
            {
                Point cur = Cursor.Position;
                Location = new Point(_dragFormStart.X + (cur.X - _dragCursorStart.X), _dragFormStart.Y + (cur.Y - _dragCursorStart.Y));
                return;
            }
            if (_resizing)
            {
                int dx = Cursor.Position.X - _resizeStartX;
                double next = Math.Round(Math.Max(0.65, Math.Min(1.80, _resizeStartScale + dx / 180.0)) * 20.0) / 20.0;
                if (Math.Abs(next - _cfg.Scale) >= 0.04)
                {
                    _cfg.Scale = next;
                    RenderFrame();
                }
                return;
            }

            if (!_hovered) SetHovered(true);

            if (_resizeRect.Contains(e.Location))
            {
                Cursor = Cursors.SizeWE;
                if (_hoverBtnId != null) { _hoverBtnId = null; RenderFrame(); }
                return;
            }

            string hitId = null;
            string hitTip = null;
            foreach (HitBtn b in _buttons)
            {
                if (b.Enabled && b.Rect.Contains(e.Location))
                {
                    hitId = b.Id;
                    hitTip = b.Tip;
                    break;
                }
            }

            Cursor = hitId != null ? Cursors.Hand : Cursors.SizeAll;
            if (hitId != _hoverBtnId)
            {
                _hoverBtnId = hitId;
                RenderFrame();
            }
            if (hitId != _lastTipBtn)
            {
                _lastTipBtn = hitId;
                if (!string.IsNullOrEmpty(hitTip)) _toolTip.SetToolTip(this, hitTip);
                else _toolTip.SetToolTip(this, "");
            }
        }

        private void OnMouseDownForm(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right)
            {
                _menu.Show(Cursor.Position);
                return;
            }
            if (e.Button != MouseButtons.Left) return;

            if (_resizeRect.Contains(e.Location))
            {
                _resizing = true;
                _resizeStartX = Cursor.Position.X;
                _resizeStartScale = _cfg.Scale;
                Capture = true;
                return;
            }

            foreach (HitBtn b in _buttons)
            {
                if (b.Enabled && b.Rect.Contains(e.Location))
                {
                    HandleButtonClick(b.Id);
                    return;
                }
            }

            // Drag anywhere on the widget surface smoothly
            _dragging = true;
            _dragCursorStart = Cursor.Position;
            _dragFormStart = Location;
            Capture = true;
        }

        private void OnMouseUpForm(object sender, MouseEventArgs e)
        {
            if (_dragging)
            {
                _dragging = false;
                Capture = false;
                ClampPositionAndSave();
            }
            else if (_resizing)
            {
                _resizing = false;
                Capture = false;
                _ctl.SaveWidgetPatch(new Dictionary<string, object> { { "scale", Math.Round(_cfg.Scale, 2) } });
            }
        }

        private void HandleButtonClick(string id)
        {
            if (id == "mode") SwitchMode();
            else if (id == "sticky")
            {
                if (_cfg.StickyEnabled && _matchedNote != null) _ctl.ToggleCurrentStickyNote();
                else _ctl.SetStickyEnabled(!_cfg.StickyEnabled);
            }
            else if (id == "attach") _ctl.AttachOrToggleStickyNote();
            else if (id == "idle-dot") _ctl.ToggleCurrentStickyNote();
            else if (id == "keel") _ctl.OpenKeelApp("/today");
            else if (id == "close") _ctl.RequestShutdown();
            else if (id == "sw-start") ToggleStopwatch();
            else if (id == "sw-reset") ResetStopwatch();
        }

        public void RestoreOrDefaultPosition()
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            if (_cfg.HasPosition)
            {
                Location = ClampPoint(new Point(_cfg.PosX, _cfg.PosY), Size);
            }
            else
            {
                Location = new Point(wa.Right - Width - 22, wa.Top + 20);
            }
        }

        public void ResetPosition()
        {
            _cfg.HasPosition = false;
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(wa.Right - Width - 22, wa.Top + 20);
            _ctl.SaveWidgetPatch(new Dictionary<string, object> { { "position", null } });
        }

        private Point ClampPoint(Point pt, Size sz)
        {
            Screen scr = Screen.FromPoint(new Point(pt.X + sz.Width / 2, pt.Y + sz.Height / 2));
            Rectangle wa = scr.WorkingArea;
            int x = Math.Max(wa.Left + 4, Math.Min(pt.X, wa.Right - sz.Width - 4));
            int y = Math.Max(wa.Top + 4, Math.Min(pt.Y, wa.Bottom - sz.Height - 4));
            return new Point(x, y);
        }

        private void ClampPositionAndSave()
        {
            Point clamped = ClampPoint(Location, Size);
            Location = clamped;
            _cfg.HasPosition = true;
            _cfg.PosX = clamped.X;
            _cfg.PosY = clamped.Y;
            Dictionary<string, object> p = new Dictionary<string, object>();
            p["x"] = clamped.X; p["y"] = clamped.Y;
            _ctl.SaveWidgetPatch(new Dictionary<string, object> { { "position", p } });
        }

        // ------------------------------------------------------------------ High-Craft GDI+ Per-Pixel Alpha Renderer
        private string ResolveFontName()
        {
            if (_cfg.Font == "serif") return "Georgia";
            if (_cfg.Font == "mono") return "Consolas";
            return "Segoe UI";
        }

        private void RenderFrame()
        {
            if (!IsHandleCreated || IsDisposed) return;

            float sc = (float)_cfg.Scale;
            bool isFloating = _cfg.Style == "floating";
            bool isCard = _cfg.Style == "card";
            string fontName = ResolveFontName();

            // Format time text
            string mainText, secText = "", ampmText = "", dateText = "";
            if (_mode == "clock")
            {
                DateTime now = DateTime.Now;
                int h = now.Hour;
                if (!_cfg.Format24h)
                {
                    ampmText = h >= 12 ? "PM" : "AM";
                    h = h % 12; if (h == 0) h = 12;
                    mainText = string.Format("{0}:{1:D2}", h, now.Minute);
                }
                else
                {
                    mainText = string.Format("{0:D2}:{1:D2}", h, now.Minute);
                }
                if (_cfg.ShowSeconds) secText = string.Format(":{0:D2}", now.Second);
                if (_cfg.ShowDate) dateText = now.ToString("ddd, MMM d");
            }
            else
            {
                TimeSpan ts = _sw.Elapsed;
                int th = (int)ts.TotalHours;
                if (th > 0) mainText = string.Format("{0:D2}:{1:D2}:{2:D2}", th, ts.Minutes, ts.Seconds);
                else { mainText = string.Format("{0:D2}:{1:D2}", ts.Minutes, ts.Seconds); secText = "." + (ts.Milliseconds / 100).ToString(); }
            }

            bool showFocus = _cfg.ShowFocusTimer && _activeFocus != null;
            string focusRem = showFocus ? _activeFocus.FormatRemaining() : "";
            string focusTitle = showFocus ? _activeFocus.Title : "";
            if (focusTitle.Length > 20) focusTitle = focusTitle.Substring(0, 19) + "…";

            int padGutter = 16; // soft drop-shadow margin
            float padX = (isFloating ? 14f : (isCard ? 20f : 18f)) * sc;
            float padTop = (isFloating ? 8f : 10f) * sc;
            float padBot = (isFloating ? 10f : (isCard ? 15f : 13f)) * sc;
            float barH = 22f;
            float barGap = 4f * sc;

            using (Font mainFont = new Font(fontName, 27f * sc, FontStyle.Regular, GraphicsUnit.Point))
            using (Font secFont = new Font(fontName, 16.5f * sc, FontStyle.Regular, GraphicsUnit.Point))
            using (Font ampmFont = new Font(fontName, 9.5f * sc, FontStyle.Bold, GraphicsUnit.Point))
            using (Font dateFont = new Font(fontName, 8.8f * sc, FontStyle.Regular, GraphicsUnit.Point))
            using (Font uiFont = new Font("Segoe UI", 8.3f, FontStyle.Regular, GraphicsUnit.Point))
            using (Font uiBold = new Font("Segoe UI", 8.5f, FontStyle.Bold, GraphicsUnit.Point))
            using (Bitmap probe = new Bitmap(4, 4, PixelFormat.Format32bppPArgb))
            using (Graphics mg = Graphics.FromImage(probe))
            {
                mg.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                StringFormat sf = StringFormat.GenericTypographic;
                sf.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces;

                SizeF mainSz = mg.MeasureString(mainText, mainFont, 1000, sf);
                SizeF secSz = string.IsNullOrEmpty(secText) ? SizeF.Empty : mg.MeasureString(secText, secFont, 1000, sf);
                SizeF ampmSz = string.IsNullOrEmpty(ampmText) ? SizeF.Empty : mg.MeasureString(ampmText, ampmFont, 1000, sf);
                SizeF dateSz = string.IsNullOrEmpty(dateText) ? SizeF.Empty : mg.MeasureString(dateText, dateFont, 1000, sf);

                bool hasNote = _cfg.StickyEnabled && (_matchedNote != null || _hasMinimizedNote);
                bool showIdleDot = _mode == "clock" && hasNote && _curChrome < 0.2;
                bool showPulse = _mode == "stopwatch" && _swRunning;
                float leadDotW = (showPulse || showIdleDot) ? (14f * sc) : 0f;

                float timeRowW = leadDotW + mainSz.Width + (secSz.Width > 0 ? secSz.Width + 2f : 0f) + (ampmSz.Width > 0 ? ampmSz.Width + 5f : 0f);
                float timeRowH = mainSz.Height;

                // Top toolbar minimum width
                float minBarW = _cfg.StickyEnabled ? 214f : 186f;
                float contentW = Math.Max(Math.Max(timeRowW, minBarW), Math.Max(dateSz.Width, (isCard ? 190f : 172f) * sc));

                float focusH = showFocus ? (24f * Math.Max(0.9f, sc)) : 0f;
                float swBarH = _mode == "stopwatch" ? 32f : 0f;
                float dateH = dateSz.Height > 0 ? dateSz.Height + 3f : 0f;

                float cardW = contentW + padX * 2f;
                float cardH = padTop + barH + barGap + timeRowH + dateH + (showFocus ? focusH + 5f : 0f) + swBarH + padBot;

                int bmpW = (int)Math.Ceiling(cardW) + padGutter * 2;
                int bmpH = (int)Math.Ceiling(cardH) + padGutter * 2;

                // Keep right edge anchored smoothly when resizing while docked on the right side of screen
                if (Width != bmpW || Height != bmpH)
                {
                    Screen scr = Screen.FromPoint(new Point(Left + Width / 2, Top + Height / 2));
                    bool nearRight = (Left + Width / 2) > (scr.WorkingArea.Left + scr.WorkingArea.Width / 2);
                    int nextX = nearRight ? Left + (Width - bmpW) : Left;
                    Size = new Size(bmpW, bmpH);
                    Location = ClampPoint(new Point(nextX, Top), Size);
                }

                _buttons.Clear();

                using (Bitmap bmp = new Bitmap(bmpW, bmpH, PixelFormat.Format32bppPArgb))
                using (Graphics g = Graphics.FromImage(bmp))
                {
                    g.SmoothingMode = SmoothingMode.AntiAlias;
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                    g.Clear(Color.Transparent);

                    RectangleF cardRect = new RectangleF(padGutter, padGutter, cardW, cardH);
                    float radius = (float)(_cfg.Style == "pill" ? Math.Max(16.0, _cfg.Radius) : _cfg.Radius);
                    radius = Math.Min(radius, Math.Min(cardW, cardH) / 2f);

                    double bgAlpha = isFloating ? (_curChrome * Math.Max(0.28, _cfg.BgOpacity * 0.45)) : _cfg.BgOpacity;

                    // Soft multi-pass shadow when card surface is visible
                    if (bgAlpha > 0.04)
                    {
                        double shBase = (_colors.IsLight ? 0.055 : 0.14) * Math.Min(1.0, bgAlpha * 1.4);
                        for (int pass = 4; pass >= 1; pass--)
                        {
                            float spread = pass * 2.2f;
                            RectangleF sr = new RectangleF(cardRect.X - spread * 0.6f, cardRect.Y + pass * 1.3f, cardRect.Width + spread * 1.2f, cardRect.Height + spread * 1.1f);
                            using (GraphicsPath sp = RoundedRect(sr, radius + spread * 0.5f))
                            using (SolidBrush sb = new SolidBrush(Color.FromArgb((int)(255 * shBase * (5 - pass) * 0.35), 0, 0, 0)))
                            {
                                g.FillPath(sb, sp);
                            }
                        }
                    }

                    // Card background (1/255 alpha floor in floating mode so mouse hover/drag hits cleanly!)
                    using (GraphicsPath cardPath = RoundedRect(cardRect, radius))
                    {
                        int fillAlpha = Math.Max(2, (int)Math.Round(bgAlpha * 255.0));
                        using (SolidBrush bgBrush = new SolidBrush(Color.FromArgb(fillAlpha, _colors.Bg.R, _colors.Bg.G, _colors.Bg.B)))
                        {
                            g.FillPath(bgBrush, cardPath);
                        }

                        // Subtle glass top sheen & hairline border
                        if (_cfg.Border && (!isFloating || _curChrome > 0.08))
                        {
                            double bMul = isFloating ? _curChrome : 1.0;
                            Color borderCol = _colors.IsLight
                                ? ResolvedColors.Alpha(Color.Black, 0.11 * bMul)
                                : ResolvedColors.Alpha(Color.White, 0.14 * bMul);
                            using (Pen bp = new Pen(borderCol, 1f))
                            {
                                g.DrawPath(bp, cardPath);
                            }
                        }
                    }

                    // ---- Top hover micro-toolbar
                    float barY = cardRect.Y + padTop;
                    float barLeft = cardRect.X + padX;
                    float barRight = cardRect.Right - padX;
                    if (_curChrome > 0.03)
                    {
                        float chA = (float)_curChrome;
                        Color chipBase = _colors.IsLight ? Color.Black : Color.White;
                        double chipAlpha = (_colors.IsLight ? 0.075 : 0.095) * chA;
                        double chipHoverAlpha = (_colors.IsLight ? 0.14 : 0.19) * chA;

                        // Left: Mode toggle ("Stopwatch" / "Clock")
                        string modeTxt = _mode == "clock" ? "Stopwatch" : "Clock";
                        SizeF mSz = g.MeasureString(modeTxt, uiFont, 200, sf);
                        RectangleF modeRect = new RectangleF(barLeft, barY, mSz.Width + 14f, barH);
                        DrawPillBtn(g, modeRect, modeTxt, uiFont, "mode", chipBase, chipAlpha, chipHoverAlpha, ResolvedColors.Alpha(_colors.Text, 0.72 * chA), ResolvedColors.Alpha(_colors.Text, chA));
                        _buttons.Add(new HitBtn { Id = "mode", Rect = modeRect, Tip = _mode == "clock" ? "Switch to Stopwatch" : "Switch to Clock" });

                        // Right buttons (laid out right-to-left)
                        float rx = barRight;

                        // Close ×
                        RectangleF closeRect = new RectangleF(rx - 22f, barY, 22f, barH);
                        bool closeHov = _hoverBtnId == "close";
                        DrawPillBtnCustom(g, closeRect, "×", uiBold,
                            closeHov ? Color.FromArgb((int)(65 * chA), 239, 68, 68) : ResolvedColors.Alpha(chipBase, chipAlpha),
                            closeHov ? Color.FromArgb((int)(255 * chA), 248, 113, 113) : ResolvedColors.Alpha(_colors.Text, 0.72 * chA));
                        _buttons.Add(new HitBtn { Id = "close", Rect = closeRect, Tip = "Close widget" });
                        rx -= 26f;

                        // Open Keel
                        SizeF kSz = g.MeasureString("Keel", uiFont, 120, sf);
                        float kW = kSz.Width + 14f;
                        RectangleF keelRect = new RectangleF(rx - kW, barY, kW, barH);
                        DrawPillBtn(g, keelRect, "Keel", uiFont, "keel", chipBase, chipAlpha, chipHoverAlpha, ResolvedColors.Alpha(_colors.Text, 0.78 * chA), ResolvedColors.Alpha(_colors.Text, chA));
                        _buttons.Add(new HitBtn { Id = "keel", Rect = keelRect, Tip = "Open Keel desktop app" });
                        rx -= (kW + 4f);

                        // + Attach note (when sticky enabled)
                        if (_cfg.StickyEnabled)
                        {
                            RectangleF attRect = new RectangleF(rx - 22f, barY, 22f, barH);
                            DrawPillBtn(g, attRect, "+", uiBold, "attach", chipBase, chipAlpha, chipHoverAlpha, ResolvedColors.Alpha(_colors.Text, 0.80 * chA), ResolvedColors.Alpha(_colors.Text, chA));
                            _buttons.Add(new HitBtn
                            {
                                Id = "attach",
                                Rect = attRect,
                                Tip = !string.IsNullOrEmpty(_activeCtxLabel) ? "Attach sticky note to " + _activeCtxLabel + " (Alt+Shift+K)" : "Attach sticky note here (Alt+Shift+K)"
                            });
                            rx -= 26f;
                        }

                        // Sticky Notes toggle
                        SizeF nSz = g.MeasureString("Notes", uiFont, 120, sf);
                        float nW = nSz.Width + 14f;
                        RectangleF stickyRect = new RectangleF(rx - nW, barY, nW, barH);
                        bool stHov = _hoverBtnId == "sticky";
                        Color stBg = _cfg.StickyEnabled
                            ? ResolvedColors.Alpha(_colors.Accent, (stHov ? 0.32 : 0.22) * chA)
                            : ResolvedColors.Alpha(chipBase, stHov ? chipHoverAlpha : chipAlpha);
                        Color stFg = _cfg.StickyEnabled
                            ? ResolvedColors.Alpha(_colors.Accent, chA)
                            : ResolvedColors.Alpha(_colors.Text, (stHov ? 1.0 : 0.72) * chA);
                        DrawPillBtnCustom(g, stickyRect, "Notes", uiFont, stBg, stFg);
                        if (hasNote)
                        {
                            using (SolidBrush dotB = new SolidBrush(ResolvedColors.Alpha(_colors.Accent, chA)))
                                g.FillEllipse(dotB, stickyRect.Right - 6f, stickyRect.Top + 1f, 6f, 6f);
                        }
                        _buttons.Add(new HitBtn
                        {
                            Id = "sticky",
                            Rect = stickyRect,
                            Tip = _cfg.StickyEnabled
                                ? (_matchedNote != null ? "Sticky notes on — click to toggle \"" + _matchedNote.Title + "\"" : "Sticky notes active — click to turn off")
                                : "Activate context sticky notes"
                        });
                    }

                    // ---- Main timepiece digits
                    float curY = barY + barH + barGap;
                    float tx = cardRect.X + (cardW - timeRowW) / 2f;

                    if (showPulse)
                    {
                        float dSz = 7f * sc;
                        using (SolidBrush pb = new SolidBrush(_colors.Accent))
                            g.FillEllipse(pb, tx, curY + (timeRowH - dSz) / 2f, dSz, dSz);
                        tx += leadDotW;
                    }
                    else if (showIdleDot)
                    {
                        float dSz = 7.5f * sc;
                        RectangleF dotR = new RectangleF(tx, curY + (timeRowH - dSz) / 2f, dSz, dSz);
                        using (SolidBrush db = new SolidBrush(_colors.Accent))
                            g.FillEllipse(db, dotR);
                        _buttons.Add(new HitBtn { Id = "idle-dot", Rect = new RectangleF(dotR.X - 4, dotR.Y - 4, dotR.Width + 8, dotR.Height + 8), Tip = _matchedNote != null ? "Note ready: " + _matchedNote.Title : "Show sticky note" });
                        tx += leadDotW;
                    }

                    // Subtle text shadow in floating mode so digits stay readable on any wallpaper
                    if (isFloating)
                    {
                        Color tSh = _colors.IsLight ? Color.FromArgb(140, 255, 255, 255) : Color.FromArgb(165, 0, 0, 0);
                        using (SolidBrush shb = new SolidBrush(tSh))
                        {
                            g.DrawString(mainText, mainFont, shb, tx + 1f, curY + 2f, sf);
                            if (secSz.Width > 0) g.DrawString(secText, secFont, shb, tx + mainSz.Width + 3f, curY + mainSz.Height - secSz.Height - 2f, sf);
                        }
                    }

                    using (SolidBrush tb = new SolidBrush(_colors.Text))
                        g.DrawString(mainText, mainFont, tb, tx, curY, sf);
                    tx += mainSz.Width;

                    if (secSz.Width > 0)
                    {
                        using (SolidBrush sb = new SolidBrush(ResolvedColors.Alpha(_colors.Text, 0.66)))
                            g.DrawString(secText, secFont, sb, tx + 2f, curY + mainSz.Height - secSz.Height - 4f * sc, sf);
                        tx += secSz.Width + 2f;
                    }

                    if (ampmSz.Width > 0)
                    {
                        using (SolidBrush ab = new SolidBrush(ResolvedColors.Alpha(_colors.Text, 0.64)))
                            g.DrawString(ampmText, ampmFont, ab, tx + 5f, curY + mainSz.Height - ampmSz.Height - 5f * sc, sf);
                    }

                    curY += timeRowH;

                    // Optional date subtitle
                    if (dateSz.Width > 0)
                    {
                        curY += 2f;
                        using (SolidBrush db = new SolidBrush(ResolvedColors.Alpha(_colors.Text, 0.64)))
                            g.DrawString(dateText, dateFont, db, cardRect.X + (cardW - dateSz.Width) / 2f, curY, sf);
                        curY += dateSz.Height + 1f;
                    }

                    // Optional live Deep Focus pill
                    if (showFocus)
                    {
                        curY += 5f;
                        string fTxt = focusTitle + "  " + focusRem;
                        SizeF fSz = g.MeasureString(fTxt, uiFont, 300, sf);
                        float fpW = Math.Min(cardW - padX * 1.6f, fSz.Width + 26f);
                        RectangleF fpRect = new RectangleF(cardRect.X + (cardW - fpW) / 2f, curY, fpW, focusH);
                        using (GraphicsPath fpPath = RoundedRect(fpRect, focusH / 2f))
                        using (SolidBrush fpBg = new SolidBrush(_colors.IsLight ? Color.FromArgb(18, 0, 0, 0) : Color.FromArgb(24, 255, 255, 255)))
                            g.FillPath(fpBg, fpPath);
                        Color dotC = !string.IsNullOrEmpty(_activeFocus.VisionColor) ? ResolvedColors.ParseHex(_activeFocus.VisionColor, _colors.Accent) : _colors.Accent;
                        using (SolidBrush fdb = new SolidBrush(dotC))
                            g.FillEllipse(fdb, fpRect.X + 8f, fpRect.Y + (focusH - 6f) / 2f, 6f, 6f);
                        SizeF ftSz = g.MeasureString(focusTitle, uiFont, 220, sf);
                        float ty = fpRect.Y + (focusH - ftSz.Height) / 2f;
                        using (SolidBrush ftb = new SolidBrush(ResolvedColors.Alpha(_colors.Text, 0.85)))
                            g.DrawString(focusTitle, uiFont, ftb, fpRect.X + 18f, ty, sf);
                        SizeF frSz = g.MeasureString(focusRem, uiBold, 100, sf);
                        using (SolidBrush frb = new SolidBrush(_colors.Accent))
                            g.DrawString(focusRem, uiBold, frb, fpRect.Right - frSz.Width - 8f, fpRect.Y + (focusH - frSz.Height) / 2f, sf);
                        curY += focusH;
                    }

                    // Stopwatch Start/Pause & Reset pills
                    if (_mode == "stopwatch" && _curChrome > 0.03)
                    {
                        curY += 7f;
                        float chA = (float)_curChrome;
                        string startLbl = _swRunning ? "Pause" : (_sw.ElapsedMilliseconds > 0 ? "Resume" : "Start");
                        float btnH = 24f;
                        float startW = 68f;
                        float resetW = 58f;
                        float totalW = startW + 6f + resetW;
                        float bx = cardRect.X + (cardW - totalW) / 2f;

                        RectangleF startR = new RectangleF(bx, curY, startW, btnH);
                        bool stHov = _hoverBtnId == "sw-start";
                        Color sBg = _swRunning
                            ? ResolvedColors.Alpha(_colors.Accent, (stHov ? 0.30 : 0.22) * chA)
                            : ResolvedColors.Alpha(_colors.Accent, (stHov ? 0.90 : 1.0) * chA);
                        Color sFg = _swRunning ? ResolvedColors.Alpha(_colors.Accent, chA) : Color.FromArgb((int)(255 * chA), 255, 255, 255);
                        DrawPillBtnCustom(g, startR, startLbl, uiBold, sBg, sFg);
                        _buttons.Add(new HitBtn { Id = "sw-start", Rect = startR, Tip = _swRunning ? "Pause stopwatch" : "Start stopwatch (Alt+Shift+S)" });

                        RectangleF resetR = new RectangleF(bx + startW + 6f, curY, resetW, btnH);
                        bool canReset = _swRunning || _sw.ElapsedMilliseconds > 0;
                        bool rHov = canReset && _hoverBtnId == "sw-reset";
                        Color chipBase = _colors.IsLight ? Color.Black : Color.White;
                        double rMul = canReset ? 1.0 : 0.35;
                        DrawPillBtnCustom(g, resetR, "Reset", uiFont,
                            ResolvedColors.Alpha(chipBase, (rHov ? 0.18 : 0.095) * chA * rMul),
                            ResolvedColors.Alpha(_colors.Text, 0.85 * chA * rMul));
                        _buttons.Add(new HitBtn { Id = "sw-reset", Rect = resetR, Tip = "Reset stopwatch", Enabled = canReset });
                    }

                    // Bottom-right hover resize grip
                    _resizeRect = new RectangleF(cardRect.Right - 14f, cardRect.Bottom - 14f, 14f, 14f);
                    if (_hovered && _curChrome > 0.1)
                    {
                        using (Pen gp = new Pen(ResolvedColors.Alpha(_colors.Text, 0.45 * _curChrome), 1.5f))
                        {
                            gp.StartCap = LineCap.Round;
                            gp.EndCap = LineCap.Round;
                            float gx = cardRect.Right - 6f;
                            float gy = cardRect.Bottom - 6f;
                            g.DrawLines(gp, new PointF[] { new PointF(gx - 5f, gy), new PointF(gx, gy), new PointF(gx, gy - 5f) });
                        }
                    }

                    PushLayeredBitmap(bmp, (byte)Math.Round(Math.Max(0.2, Math.Min(1.0, _curOpacity)) * 255.0));
                }
            }
        }

        private void DrawPillBtn(Graphics g, RectangleF r, string text, Font font, string id, Color chipBase, double baseA, double hoverA, Color fg, Color hoverFg)
        {
            bool hov = _hoverBtnId == id;
            DrawPillBtnCustom(g, r, text, font, ResolvedColors.Alpha(chipBase, hov ? hoverA : baseA), hov ? hoverFg : fg);
        }

        private static void DrawPillBtnCustom(Graphics g, RectangleF r, string text, Font font, Color bg, Color fg)
        {
            using (GraphicsPath p = RoundedRect(r, r.Height / 2f))
            using (SolidBrush b = new SolidBrush(bg))
                g.FillPath(b, p);
            StringFormat sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            using (SolidBrush fb = new SolidBrush(fg))
                g.DrawString(text, font, fb, new RectangleF(r.X, r.Y - 0.5f, r.Width, r.Height), sf);
        }

        private static GraphicsPath RoundedRect(RectangleF r, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            if (radius <= 0.5f) { path.AddRectangle(r); return path; }
            float d = Math.Min(radius * 2f, Math.Min(r.Width, r.Height));
            path.AddArc(r.X, r.Y, d, d, 180, 90);
            path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private void PushLayeredBitmap(Bitmap bmp, byte constAlpha)
        {
            IntPtr screenDc = Native.GetDC(IntPtr.Zero);
            IntPtr memDc = Native.CreateCompatibleDC(screenDc);
            IntPtr hBmp = IntPtr.Zero;
            IntPtr oldBmp = IntPtr.Zero;
            try
            {
                hBmp = bmp.GetHbitmap(Color.FromArgb(0));
                oldBmp = Native.SelectObject(memDc, hBmp);
                Native.SIZE size = new Native.SIZE { cx = bmp.Width, cy = bmp.Height };
                Native.POINT srcPt = new Native.POINT { X = 0, Y = 0 };
                Native.POINT dstPt = new Native.POINT { X = Left, Y = Top };
                Native.BLENDFUNCTION blend = new Native.BLENDFUNCTION
                {
                    BlendOp = Native.AC_SRC_OVER,
                    BlendFlags = 0,
                    SourceConstantAlpha = constAlpha,
                    AlphaFormat = Native.AC_SRC_ALPHA,
                };
                Native.UpdateLayeredWindow(Handle, screenDc, ref dstPt, ref size, memDc, ref srcPt, 0, ref blend, Native.ULW_ALPHA);
            }
            finally
            {
                if (oldBmp != IntPtr.Zero) Native.SelectObject(memDc, oldBmp);
                if (hBmp != IntPtr.Zero) Native.DeleteObject(hBmp);
                Native.DeleteDC(memDc);
                Native.ReleaseDC(IntPtr.Zero, screenDc);
            }
        }
    }

    // =========================================================================
    // Non-Focus-Stealing Lightweight Context Sticky Note Form
    // =========================================================================
    internal sealed class StickyNoteForm : Form
    {
        private readonly AppController _ctl;
        private Panel _header;
        private TextBox _titleBox;
        private Button _viewBtn, _pinBtn, _settleBtn, _minBtn;
        private FlowLayoutPanel _metaBar;
        private Button _scopeBtn, _urlBtn;
        private FlowLayoutPanel _previewPanel;
        private TextBox _editorBox;
        private Panel _footer;
        private Label _progressLbl, _saveLbl;
        private Button _addTaskBtn, _delBtn;
        private Label _settledOverlay;

        private NoteItem _note;
        private List<NoteItem> _layered = new List<NoteItem>();
        private ResolvedColors _colors;
        private bool _editMode = false;
        private bool _confirmDel = false;
        private bool _suppress = false;
        private bool _dragging = false;
        private Point _dragCursor, _dragStart;
        private readonly System.Windows.Forms.Timer _saveTimer;

        public string CurrentNoteId { get { return _note != null ? _note.Id : null; } }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST;
                return cp;
            }
        }

        public StickyNoteForm(AppController ctl, WidgetConfig cfg)
        {
            _ctl = ctl;
            Text = "Keel Sticky Note";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            Size = new Size(348, 308);
            MinimumSize = new Size(256, 196);
            Padding = new Padding(1);
            DoubleBuffered = true;

            _saveTimer = new System.Windows.Forms.Timer { Interval = 320 };
            _saveTimer.Tick += delegate { _saveTimer.Stop(); FlushSave(); };

            BuildUi();
            ApplyTheme(cfg);
        }

        private void BuildUi()
        {
            // Header
            _header = new Panel { Dock = DockStyle.Top, Height = 36, Padding = new Padding(10, 6, 6, 6), Cursor = Cursors.SizeAll };
            _header.MouseDown += delegate(object s, MouseEventArgs e)
            {
                if (e.Button != MouseButtons.Left) return;
                _dragging = true; _dragCursor = Cursor.Position; _dragStart = Location;
            };
            _header.MouseMove += delegate
            {
                if (!_dragging) return;
                Point c = Cursor.Position;
                Location = new Point(_dragStart.X + (c.X - _dragCursor.X), _dragStart.Y + (c.Y - _dragCursor.Y));
            };
            _header.MouseUp += delegate
            {
                if (!_dragging) return;
                _dragging = false;
                PersistBounds();
            };

            _minBtn = MakeFlatBtn("–", "Minimize to Clock widget", 26, delegate { MinimizeCurrent(); });
            _minBtn.Dock = DockStyle.Right;
            _settleBtn = MakeFlatBtn("✓", "Settle flow (+1 momentum)", 26, delegate { SettleCurrent(); });
            _settleBtn.Dock = DockStyle.Right;
            _pinBtn = MakeFlatBtn("Auto", "Toggle auto-pop", 44, delegate
            {
                if (_note == null) return;
                _note.AutoPop = !_note.AutoPop;
                _pinBtn.Text = _note.AutoPop ? "Auto" : "Off";
                _ctl.PatchNoteAsync(_note.Id, new Dictionary<string, object> { { "autoPop", _note.AutoPop } });
            });
            _pinBtn.Dock = DockStyle.Right;
            _viewBtn = MakeFlatBtn("Edit", "Toggle Preview / Edit", 38, delegate { SetEditMode(!_editMode); });
            _viewBtn.Dock = DockStyle.Right;

            _titleBox = new TextBox
            {
                Dock = DockStyle.Fill,
                BorderStyle = BorderStyle.None,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            };
            _titleBox.TextChanged += delegate
            {
                if (_suppress || _note == null) return;
                _note.Title = _titleBox.Text;
                QueueSave();
            };

            _header.Controls.Add(_titleBox);
            _header.Controls.Add(_viewBtn);
            _header.Controls.Add(_pinBtn);
            _header.Controls.Add(_settleBtn);
            _header.Controls.Add(_minBtn);

            // Scope + Layer bar
            _metaBar = new FlowLayoutPanel
            {
                Dock = DockStyle.Top,
                AutoSize = true,
                WrapContents = true,
                Padding = new Padding(8, 4, 8, 4),
            };
            _scopeBtn = MakeFlatBtn("Exact", "Click to change match scope (doc/thread · site · app)", 0, delegate { CycleScope(); });
            _scopeBtn.AutoSize = true;
            _urlBtn = MakeFlatBtn("↗", "Open linked URL", 24, delegate
            {
                if (_note != null && !string.IsNullOrEmpty(_note.Url)) { try { Process.Start(_note.Url); } catch { } }
            });
            _urlBtn.Visible = false;
            _metaBar.Controls.Add(_scopeBtn);
            _metaBar.Controls.Add(_urlBtn);

            // Footer
            _footer = new Panel { Dock = DockStyle.Bottom, Height = 30, Padding = new Padding(6, 3, 6, 3) };
            _addTaskBtn = MakeFlatBtn("+ Task", "Add checklist item", 54, delegate { AddTaskLine(); });
            _addTaskBtn.Dock = DockStyle.Left;
            _progressLbl = new Label { AutoSize = true, Dock = DockStyle.Left, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(6, 4, 0, 0), Font = new Font("Segoe UI", 8f) };
            _delBtn = MakeFlatBtn("Del", "Delete note", 46, delegate { DeleteCurrent(); });
            _delBtn.Dock = DockStyle.Right;
            _saveLbl = new Label { AutoSize = true, Dock = DockStyle.Right, TextAlign = ContentAlignment.MiddleRight, Padding = new Padding(0, 4, 6, 0), Font = new Font("Segoe UI", 8f), Text = "Saved" };
            _footer.Controls.Add(_progressLbl);
            _footer.Controls.Add(_addTaskBtn);
            _footer.Controls.Add(_saveLbl);
            _footer.Controls.Add(_delBtn);

            // Body
            Panel bodyHost = new Panel { Dock = DockStyle.Fill, Padding = new Padding(10, 8, 10, 8) };
            _previewPanel = new FlowLayoutPanel
            {
                Dock = DockStyle.Fill,
                FlowDirection = FlowDirection.TopDown,
                WrapContents = false,
                AutoScroll = true,
            };
            _editorBox = new TextBox
            {
                Dock = DockStyle.Fill,
                Multiline = true,
                BorderStyle = BorderStyle.None,
                ScrollBars = ScrollBars.Vertical,
                Font = new Font("Segoe UI", 9.5f),
                Visible = false,
            };
            _editorBox.TextChanged += delegate
            {
                if (_suppress || _note == null) return;
                _note.Content = _editorBox.Text;
                UpdateProgress();
                QueueSave();
            };
            _editorBox.KeyDown += OnEditorKeyDown;

            bodyHost.Controls.Add(_previewPanel);
            bodyHost.Controls.Add(_editorBox);

            _settledOverlay = new Label
            {
                Dock = DockStyle.Fill,
                Text = "Flow settled · +1 momentum",
                TextAlign = ContentAlignment.MiddleCenter,
                Font = new Font("Segoe UI", 10.5f, FontStyle.Bold),
                Visible = false,
            };

            Controls.Add(_settledOverlay);
            Controls.Add(bodyHost);
            Controls.Add(_metaBar);
            Controls.Add(_header);
            Controls.Add(_footer);
        }

        private static Button MakeFlatBtn(string text, string tip, int width, Action onClick)
        {
            Button b = new Button
            {
                Text = text,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 8.2f),
                Height = 22,
                Cursor = Cursors.Hand,
                Margin = new Padding(0, 0, 4, 0),
                Padding = new Padding(4, 0, 4, 0),
            };
            if (width > 0) b.Width = width;
            b.FlatAppearance.BorderSize = 0;
            b.Click += delegate { onClick(); };
            ToolTip tt = new ToolTip();
            tt.SetToolTip(b, tip);
            return b;
        }

        public void ApplyTheme(WidgetConfig cfg)
        {
            _colors = ResolvedColors.Resolve(cfg);
            BackColor = _colors.Line;
            _header.BackColor = _colors.Sidebar;
            _footer.BackColor = _colors.Sidebar;
            _metaBar.BackColor = _colors.Surface;
            _previewPanel.Parent.BackColor = _colors.Surface;
            _previewPanel.BackColor = _colors.Surface;
            _editorBox.BackColor = _colors.Surface;
            _editorBox.ForeColor = _colors.Text;
            _titleBox.BackColor = _colors.Sidebar;
            _titleBox.ForeColor = _colors.Text;
            _progressLbl.ForeColor = ResolvedColors.Alpha(_colors.Text, 0.6);
            _saveLbl.ForeColor = ResolvedColors.Alpha(_colors.Text, 0.55);
            _settledOverlay.BackColor = _colors.Surface;
            _settledOverlay.ForeColor = Color.FromArgb(108, 192, 143);

            Color btnHover = _colors.IsLight ? Color.FromArgb(230, 232, 236) : Color.FromArgb(48, 48, 56);
            foreach (Button b in new Button[] { _viewBtn, _pinBtn, _settleBtn, _minBtn, _addTaskBtn, _delBtn, _urlBtn })
            {
                b.BackColor = b.Parent.BackColor;
                b.ForeColor = ResolvedColors.Alpha(_colors.Text, 0.78);
                b.FlatAppearance.MouseOverBackColor = btnHover;
            }
            _scopeBtn.BackColor = btnHover;
            _scopeBtn.ForeColor = _colors.Text;
            _scopeBtn.FlatAppearance.MouseOverBackColor = _colors.Accent;
            if (_note != null) RenderPreview();
        }

        public void ShowNote(NoteItem note, List<NoteItem> matches, bool focus, ClockLayeredForm anchor)
        {
            if (note == null) return;
            _note = note;
            _layered = matches != null && matches.Count > 0 ? matches : new List<NoteItem> { note };
            _confirmDel = false;
            _delBtn.Text = "Del";
            _settledOverlay.Visible = false;

            _suppress = true;
            _titleBox.Text = note.Title ?? "";
            _editorBox.Text = (note.Content ?? "").Replace("\r\n", "\n").Replace("\n", "\r\n");
            _suppress = false;

            _pinBtn.Text = note.AutoPop ? "Auto" : "Off";
            _scopeBtn.Text = note.ScopeDisplayLabel();
            _urlBtn.Visible = !string.IsNullOrEmpty(note.Url);
            RebuildLayerChips();
            UpdateProgress();
            _saveLbl.Text = "Saved";

            SetEditMode(string.IsNullOrWhiteSpace(note.Content));

            if (note.HasPos)
            {
                Size = new Size(note.PosW, note.PosH);
                Location = new Point(note.PosX, note.PosY);
            }
            else if (anchor != null && anchor.Visible)
            {
                Rectangle wa = Screen.FromControl(anchor).WorkingArea;
                int belowY = anchor.Bottom + 4;
                int x = Math.Max(wa.Left + 8, Math.Min(anchor.Left, wa.Right - Width - 12));
                int y = (belowY + Height <= wa.Bottom - 8) ? belowY : Math.Max(wa.Top + 12, anchor.Top - Height - 6);
                Location = new Point(x, y);
            }

            if (focus)
            {
                Show();
                Activate();
                if (_editMode) { _editorBox.Focus(); _editorBox.SelectionStart = _editorBox.Text.Length; }
            }
            else
            {
                if (!Visible) Native.ShowWindow(Handle, Native.SW_SHOWNOACTIVATE);
                Native.SetWindowPos(Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
            }
        }

        public void HideQuietly()
        {
            _saveTimer.Stop();
            if (Visible) Hide();
        }

        private void RebuildLayerChips()
        {
            for (int i = _metaBar.Controls.Count - 1; i >= 2; i--) _metaBar.Controls.RemoveAt(i);
            if (_layered.Count <= 1) return;
            foreach (NoteItem item in _layered)
            {
                NoteItem cap = item;
                bool on = _note != null && item.Id == _note.Id;
                Button b = MakeFlatBtn((item.Scope == "app" ? "App: " : item.Scope == "site" ? "Site: " : "Exact: ") + item.Title, "Switch note", 0, delegate
                {
                    ShowNote(cap, _layered, ContainsFocus, null);
                });
                b.AutoSize = true;
                b.BackColor = on ? _colors.Accent : _colors.Sidebar;
                b.ForeColor = on ? Color.White : _colors.Text;
                _metaBar.Controls.Add(b);
            }
        }

        private void SetEditMode(bool edit)
        {
            _editMode = edit;
            _viewBtn.Text = edit ? "View" : "Edit";
            _editorBox.Visible = edit;
            _previewPanel.Visible = !edit;
            if (!edit) RenderPreview();
            else if (ContainsFocus) { _editorBox.Focus(); _editorBox.SelectionStart = _editorBox.Text.Length; }
        }

        private void RenderPreview()
        {
            _previewPanel.SuspendLayout();
            _previewPanel.Controls.Clear();
            int maxW = Math.Max(180, _previewPanel.ClientSize.Width - 22);

            if (_note == null || string.IsNullOrWhiteSpace(_note.Content))
            {
                Label empty = new Label
                {
                    Text = "Click to jot a note or checklist…\nTip: type - [ ] for clickable checkboxes",
                    AutoSize = true,
                    MaximumSize = new Size(maxW, 0),
                    ForeColor = ResolvedColors.Alpha(_colors.Text, 0.5),
                    Font = new Font("Segoe UI", 9f),
                    Cursor = Cursors.IBeam,
                };
                empty.Click += delegate { SetEditMode(true); _editorBox.Focus(); };
                _previewPanel.Controls.Add(empty);
                _previewPanel.ResumeLayout();
                return;
            }

            string[] lines = (_note.Content ?? "").Replace("\r\n", "\n").Split('\n');
            for (int i = 0; i < lines.Length; i++)
            {
                int idx = i;
                string line = lines[i];
                Match todo = Regex.Match(line, @"^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$");
                if (todo.Success)
                {
                    bool done = todo.Groups[2].Value.Equals("x", StringComparison.OrdinalIgnoreCase);
                    int indent = Math.Min(3, todo.Groups[1].Value.Length / 2);
                    CheckBox cb = new CheckBox
                    {
                        Checked = done,
                        Text = todo.Groups[3].Value,
                        AutoSize = true,
                        MaximumSize = new Size(maxW - indent * 14, 0),
                        Margin = new Padding(indent * 14, 2, 0, 2),
                        ForeColor = done ? ResolvedColors.Alpha(_colors.Text, 0.5) : _colors.Text,
                        Font = new Font("Segoe UI", 9.2f, done ? FontStyle.Strikeout : FontStyle.Regular),
                        Cursor = Cursors.Hand,
                    };
                    cb.CheckedChanged += delegate { ToggleCheckboxLine(idx); };
                    _previewPanel.Controls.Add(cb);
                    continue;
                }

                Match h = Regex.Match(line, @"^(#{1,3})\s+(.*)$");
                if (h.Success)
                {
                    int lvl = h.Groups[1].Value.Length;
                    Label hl = new Label
                    {
                        Text = h.Groups[2].Value,
                        AutoSize = true,
                        MaximumSize = new Size(maxW, 0),
                        Margin = new Padding(0, 4, 0, 2),
                        ForeColor = lvl == 3 ? ResolvedColors.Alpha(_colors.Text, 0.65) : _colors.Text,
                        Font = new Font("Segoe UI", lvl == 1 ? 11f : (lvl == 2 ? 9.8f : 8.8f), FontStyle.Bold),
                    };
                    hl.DoubleClick += delegate { SetEditMode(true); };
                    _previewPanel.Controls.Add(hl);
                    continue;
                }

                Match bul = Regex.Match(line, @"^(\s*)[-*+]\s+(.*)$");
                if (bul.Success)
                {
                    int indent = Math.Min(3, bul.Groups[1].Value.Length / 2);
                    Label bl = new Label
                    {
                        Text = "•  " + bul.Groups[2].Value,
                        AutoSize = true,
                        MaximumSize = new Size(maxW - indent * 12, 0),
                        Margin = new Padding(indent * 12 + 4, 1, 0, 2),
                        ForeColor = _colors.Text,
                        Font = new Font("Segoe UI", 9.2f),
                    };
                    bl.DoubleClick += delegate { SetEditMode(true); };
                    _previewPanel.Controls.Add(bl);
                    continue;
                }

                if (string.IsNullOrWhiteSpace(line))
                {
                    _previewPanel.Controls.Add(new Panel { Height = 6, Width = 10 });
                    continue;
                }

                Match urlM = Regex.Match(line, @"https?://[^\s<)]+");
                if (urlM.Success && urlM.Value.Length == line.Trim().Length)
                {
                    string url = urlM.Value;
                    LinkLabel ll = new LinkLabel
                    {
                        Text = Regex.Replace(url, @"^https?://(www\.)?", "", RegexOptions.IgnoreCase),
                        AutoSize = true,
                        MaximumSize = new Size(maxW, 0),
                        LinkColor = _colors.Accent,
                        ActiveLinkColor = _colors.Accent,
                        Font = new Font("Segoe UI", 9f),
                    };
                    ll.LinkClicked += delegate { try { Process.Start(url); } catch { } };
                    _previewPanel.Controls.Add(ll);
                }
                else
                {
                    Label pl = new Label
                    {
                        Text = line,
                        AutoSize = true,
                        MaximumSize = new Size(maxW, 0),
                        Margin = new Padding(0, 1, 0, 2),
                        ForeColor = _colors.Text,
                        Font = new Font("Segoe UI", 9.2f),
                    };
                    pl.DoubleClick += delegate { SetEditMode(true); };
                    _previewPanel.Controls.Add(pl);
                }
            }
            _previewPanel.ResumeLayout();
        }

        private void ToggleCheckboxLine(int lineIdx)
        {
            if (_note == null) return;
            string[] lines = (_note.Content ?? "").Replace("\r\n", "\n").Split('\n');
            if (lineIdx < 0 || lineIdx >= lines.Length) return;
            if (Regex.IsMatch(lines[lineIdx], @"^\s*[-*+]\s+\[\s\]"))
                lines[lineIdx] = Regex.Replace(lines[lineIdx], @"^(\s*[-*+]\s+)\[\s\]", "$1[x]");
            else if (Regex.IsMatch(lines[lineIdx], @"^\s*[-*+]\s+\[[xX]\]"))
                lines[lineIdx] = Regex.Replace(lines[lineIdx], @"^(\s*[-*+]\s+)\[[xX]\]", "$1[ ]");

            _note.Content = string.Join("\n", lines);
            _suppress = true;
            _editorBox.Text = _note.Content.Replace("\n", "\r\n");
            _suppress = false;
            UpdateProgress();
            RenderPreview();
            _saveLbl.Text = "Saving…";
            _ctl.PatchNoteAsync(_note.Id, new Dictionary<string, object> { { "content", _note.Content } }, delegate { _saveLbl.Text = "Saved"; });
        }

        private void OnEditorKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Control && e.KeyCode == Keys.Enter)
            {
                e.SuppressKeyPress = true;
                int pos = _editorBox.SelectionStart;
                string txt = _editorBox.Text.Replace("\r\n", "\n");
                int normPos = _editorBox.Text.Substring(0, pos).Replace("\r\n", "\n").Length;
                int lineIdx = txt.Substring(0, Math.Min(normPos, txt.Length)).Split('\n').Length - 1;
                string[] lines = txt.Split('\n');
                if (lineIdx >= 0 && lineIdx < lines.Length)
                {
                    if (Regex.IsMatch(lines[lineIdx], @"^\s*[-*+]\s+\[\s\]"))
                        lines[lineIdx] = Regex.Replace(lines[lineIdx], @"^(\s*[-*+]\s+)\[\s\]", "$1[x]");
                    else if (Regex.IsMatch(lines[lineIdx], @"^\s*[-*+]\s+\[[xX]\]"))
                        lines[lineIdx] = Regex.Replace(lines[lineIdx], @"^(\s*[-*+]\s+)\[[xX]\]", "$1[ ]");
                    else
                        lines[lineIdx] = "- [ ] " + Regex.Replace(lines[lineIdx], @"^\s*[-*+]\s+", "");
                    _editorBox.Text = string.Join("\r\n", lines);
                    _editorBox.SelectionStart = Math.Min(pos + 6, _editorBox.Text.Length);
                }
            }
        }

        private void AddTaskLine()
        {
            if (_note == null) return;
            string cur = (_note.Content ?? "").Replace("\r\n", "\n");
            string prefix = !string.IsNullOrEmpty(cur) && !cur.EndsWith("\n") ? "\n" : "";
            _note.Content = cur + prefix + "- [ ] ";
            _suppress = true;
            _editorBox.Text = _note.Content.Replace("\n", "\r\n");
            _suppress = false;
            SetEditMode(true);
            _editorBox.Focus();
            _editorBox.SelectionStart = _editorBox.Text.Length;
            QueueSave();
        }

        private void CycleScope()
        {
            if (_note == null) return;
            string[] scopes = !string.IsNullOrEmpty(_note.Host) ? new[] { "exact", "site", "app" } : new[] { "exact", "app" };
            int idx = Array.IndexOf(scopes, _note.Scope);
            _note.Scope = scopes[(idx + 1) % scopes.Length];
            _scopeBtn.Text = _note.ScopeDisplayLabel();
            _ctl.PatchNoteAsync(_note.Id, new Dictionary<string, object> { { "scope", _note.Scope } });
        }

        private void MinimizeCurrent() { if (_note == null) return; FlushSave(); _ctl.OnStickyMinimized(_note); }

        private void SettleCurrent()
        {
            if (_note == null) return;
            FlushSave();
            string id = _note.Id;
            _settledOverlay.Visible = true;
            _settledOverlay.BringToFront();
            _ctl.SettleNoteAsync(id);
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer { Interval = 650 };
            t.Tick += delegate { t.Stop(); t.Dispose(); _settledOverlay.Visible = false; HideQuietly(); };
            t.Start();
        }

        private void DeleteCurrent()
        {
            if (_note == null) return;
            if (!_confirmDel) { _confirmDel = true; _delBtn.Text = "Sure?"; return; }
            string id = _note.Id;
            _confirmDel = false;
            HideQuietly();
            _ctl.DeleteNoteAsync(id);
        }

        private void UpdateProgress()
        {
            if (_note == null) { _progressLbl.Text = ""; return; }
            int open = Regex.Matches(_note.Content ?? "", @"^\s*[-*+]\s+\[\s\]", RegexOptions.Multiline).Count;
            int done = Regex.Matches(_note.Content ?? "", @"^\s*[-*+]\s+\[[xX]\]", RegexOptions.Multiline).Count;
            _progressLbl.Text = (open + done) > 0 ? string.Format("{0}/{1} done", done, open + done) : "";
        }

        private void QueueSave() { _saveLbl.Text = "Saving…"; _saveTimer.Stop(); _saveTimer.Start(); }

        private void FlushSave()
        {
            if (_note == null) return;
            string clean = (_note.Content ?? "").Replace("\r\n", "\n");
            _note.Content = clean;
            Dictionary<string, object> patch = new Dictionary<string, object> { { "title", _note.Title }, { "content", clean } };
            _ctl.PatchNoteAsync(_note.Id, patch, delegate { _saveLbl.Text = "Saved"; });
        }

        private void PersistBounds()
        {
            if (_note == null) return;
            _note.HasPos = true; _note.PosX = Left; _note.PosY = Top; _note.PosW = Width; _note.PosH = Height;
            Dictionary<string, object> p = new Dictionary<string, object> { { "x", Left }, { "y", Top }, { "w", Width }, { "h", Height } };
            _ctl.PatchNoteAsync(_note.Id, new Dictionary<string, object> { { "position", p } });
        }
    }

    // =========================================================================
    // Application Controller (SSE live sync, caching, watcher, single instance)
    // =========================================================================
    internal sealed class AppController : ApplicationContext
    {
        private readonly string _rootDir, _dataDir, _cacheFile, _baseUrl;
        private readonly int _port;
        private WidgetConfig _cfg;
        private ClockLayeredForm _clockForm;
        private StickyNoteForm _stickyForm;
        private BuiltInContextWatcher _watcher;
        private readonly System.Windows.Forms.Timer _hbTimer;
        private volatile bool _stopping = false;
        private HttpWebRequest _activeSseReq;

        private FocusInfo _activeFocus;
        private string _lastProc = "", _lastTitle = "", _lastUrl = "";
        private NoteItem _matchedNote;
        private List<NoteItem> _matchedList = new List<NoteItem>();
        private Dictionary<string, object> _lastParsed;
        private readonly HashSet<string> _dismissedForVisit = new HashSet<string>();

        public AppController(string rootDir, string dataDir, int port)
        {
            _rootDir = rootDir;
            _dataDir = dataDir;
            _cacheFile = Path.Combine(dataDir, "widget-cache.json");
            _port = port;
            _baseUrl = "http://127.0.0.1:" + port;
            _cfg = LoadCache();

            _clockForm = new ClockLayeredForm(this, _cfg);
            _clockForm.Show();

            _watcher = new BuiltInContextWatcher(OnForegroundWindowChanged);
            if (_cfg.StickyEnabled)
            {
                ThreadPool.QueueUserWorkItem(delegate
                {
                    EnsureServerRunning();
                    UiInvoke(delegate { _watcher.Start(); });
                });
            }

            _hbTimer = new System.Windows.Forms.Timer { Interval = 6000 };
            _hbTimer.Tick += delegate { SendHeartbeatAsync(); };
            _hbTimer.Start();

            // Trim one-time startup/JIT working set pages once connected so idle footprint stays tiny.
            System.Windows.Forms.Timer trimTimer = new System.Windows.Forms.Timer { Interval = 2500 };
            trimTimer.Tick += delegate { trimTimer.Stop(); trimTimer.Dispose(); Native.TrimMemory(); };
            trimTimer.Start();

            StartSseLoop();
            SendHeartbeatAsync();
        }

        private void UiInvoke(Action action)
        {
            if (_stopping || _clockForm == null || _clockForm.IsDisposed || !_clockForm.IsHandleCreated) return;
            try { _clockForm.BeginInvoke(action); } catch { }
        }

        private WidgetConfig LoadCache()
        {
            try
            {
                if (File.Exists(_cacheFile))
                    return WidgetConfig.FromBundle(JsonUtil.ParseDict(File.ReadAllText(_cacheFile, JsonUtil.Utf8NoBom)));
            }
            catch { }
            return new WidgetConfig();
        }

        private void WriteCache()
        {
            try
            {
                Directory.CreateDirectory(_dataDir);
                string tmp = _cacheFile + ".tmp";
                File.WriteAllText(tmp, JsonUtil.Serialize(_cfg.ToBundleDict()), JsonUtil.Utf8NoBom);
                if (File.Exists(_cacheFile)) File.Delete(_cacheFile);
                File.Move(tmp, _cacheFile);
            }
            catch { }
        }

        public void SaveWidgetPatch(Dictionary<string, object> patch)
        {
            WriteCache();
            Dictionary<string, object> body = new Dictionary<string, object> { { "widget", patch } };
            ThreadPool.QueueUserWorkItem(delegate { HttpJson("PATCH", "/api/settings", body, 1500); });
        }

        public void NotifyModeChanged(string mode) { SendHeartbeatAsync(); }

        public void SetStickyEnabled(bool enabled)
        {
            _cfg.StickyEnabled = enabled;
            WriteCache();
            _clockForm.ApplyConfig(_cfg);
            SaveWidgetPatch(new Dictionary<string, object> { { "stickyEnabled", enabled } });

            if (enabled)
            {
                ThreadPool.QueueUserWorkItem(delegate
                {
                    EnsureServerRunning();
                    UiInvoke(delegate { _watcher.Start(); });
                });
            }
            else
            {
                _watcher.Stop();
                if (_stickyForm != null) _stickyForm.HideQuietly();
                _matchedNote = null;
                _matchedList.Clear();
                _clockForm.SetMatchedNote(null, false, "");
            }
        }

        public void OpenKeelApp(string route)
        {
            string clean = !string.IsNullOrEmpty(route) && route.StartsWith("/") ? route : "/today";
            string vbs = Path.Combine(_rootDir, "desktop", "Keel.vbs");
            if (File.Exists(vbs))
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo("wscript.exe", "\"" + vbs + "\" " + clean);
                    psi.WorkingDirectory = _rootDir;
                    psi.UseShellExecute = false;
                    Process.Start(psi);
                    return;
                }
                catch { }
            }
            ThreadPool.QueueUserWorkItem(delegate
            {
                EnsureServerRunning();
                try { Process.Start("http://localhost:" + _port + "/#" + clean); } catch { }
            });
        }

        private void OnForegroundWindowChanged(string proc, string title, string url)
        {
            _lastProc = proc ?? "";
            _lastTitle = title ?? "";
            _lastUrl = url ?? "";
            if (!_cfg.StickyEnabled) return;

            Dictionary<string, object> req = new Dictionary<string, object> { { "process", _lastProc }, { "title", _lastTitle }, { "url", _lastUrl } };
            Dictionary<string, object> res = HttpJson("POST", "/api/widget/context", req, 1500);
            if (res == null) return;

            NoteItem primary = NoteItem.FromDict(JsonUtil.Obj(res, "primary"));
            List<NoteItem> matches = new List<NoteItem>();
            object[] rawMatches = JsonUtil.Arr(res, "matches");
            if (rawMatches != null)
            {
                foreach (object o in rawMatches)
                {
                    NoteItem ni = NoteItem.FromDict(o as Dictionary<string, object>);
                    if (ni != null) matches.Add(ni);
                }
            }
            Dictionary<string, object> parsed = JsonUtil.Obj(res, "parsed");

            UiInvoke(delegate
            {
                string prevId = _matchedNote != null ? _matchedNote.Id : null;
                _lastParsed = parsed;
                _matchedNote = primary;
                _matchedList = matches;

                if (_cfg.RepopOnRevisit && prevId != null && (primary == null || primary.Id != prevId))
                    _dismissedForVisit.Remove(prevId);

                string ctxLabel = JsonUtil.Str(parsed, "suggestedTitle", JsonUtil.Str(parsed, "appLabel", ""));
                bool silenced = _activeFocus != null && _cfg.SilenceInFocus;
                bool dismissed = primary == null || !primary.AutoPop ||
                    (_cfg.RepopOnRevisit ? _dismissedForVisit.Contains(primary.Id) : primary.Minimized);

                _clockForm.SetMatchedNote(primary, primary != null && (dismissed || silenced), ctxLabel);

                if (primary == null || silenced || dismissed)
                {
                    if (_stickyForm != null) _stickyForm.HideQuietly();
                    return;
                }
                EnsureStickyForm().ShowNote(primary, matches, false, _clockForm);
            });
        }

        public void ToggleCurrentStickyNote()
        {
            if (_matchedNote == null) { AttachOrToggleStickyNote(); return; }
            if (_stickyForm != null && _stickyForm.Visible && _stickyForm.CurrentNoteId == _matchedNote.Id)
            {
                OnStickyMinimized(_matchedNote);
                return;
            }
            _dismissedForVisit.Remove(_matchedNote.Id);
            _matchedNote.Minimized = false;
            PatchNoteAsync(_matchedNote.Id, new Dictionary<string, object> { { "minimized", false } });
            EnsureStickyForm().ShowNote(_matchedNote, _matchedList, true, _clockForm);
            _clockForm.SetMatchedNote(_matchedNote, false, JsonUtil.Str(_lastParsed, "suggestedTitle", _matchedNote.Title));
        }

        public void AttachOrToggleStickyNote()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                if (!EnsureServerRunning()) return;
                UiInvoke(delegate
                {
                    if (!_cfg.StickyEnabled) SetStickyEnabled(true);
                    if (_matchedNote != null) { ToggleCurrentStickyNote(); return; }

                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        Dictionary<string, object> parsed = _lastParsed;
                        if (parsed == null && (!string.IsNullOrEmpty(_lastProc) || !string.IsNullOrEmpty(_lastTitle)))
                        {
                            Dictionary<string, object> m = HttpJson("POST", "/api/context-notes/match", new Dictionary<string, object>
                            {
                                { "process", _lastProc }, { "title", _lastTitle }, { "url", _lastUrl }
                            }, 1500);
                            if (m != null) parsed = JsonUtil.Obj(m, "parsed");
                        }

                        Dictionary<string, object> matcher = new Dictionary<string, object>
                        {
                            { "process", JsonUtil.Str(parsed, "process", "") },
                            { "appLabel", JsonUtil.Str(parsed, "appLabel", "Quick Note") },
                            { "host", JsonUtil.Str(parsed, "host", "") },
                            { "docId", JsonUtil.Str(parsed, "docId", "") },
                            { "url", JsonUtil.Str(parsed, "url", "") },
                            { "titleMatch", JsonUtil.Str(parsed, "titleMatch", JsonUtil.Str(parsed, "title", "")) },
                        };
                        Dictionary<string, object> payload = new Dictionary<string, object>
                        {
                            { "title", JsonUtil.Str(parsed, "suggestedTitle", "Quick Note") },
                            { "scope", JsonUtil.Str(parsed, "suggestedScope", "exact") },
                            { "matcher", matcher },
                            { "content", "" },
                            { "autoPop", true },
                            { "minimized", false },
                        };

                        NoteItem created = NoteItem.FromDict(HttpJson("POST", "/api/context-notes", payload, 2000));
                        if (created == null) return;

                        UiInvoke(delegate
                        {
                            _lastParsed = parsed;
                            _matchedNote = created;
                            _matchedList = new List<NoteItem> { created };
                            EnsureStickyForm().ShowNote(created, _matchedList, true, _clockForm);
                            _clockForm.SetMatchedNote(created, false, created.Title);
                        });
                    });
                });
            });
        }

        public void OnStickyMinimized(NoteItem note)
        {
            if (note == null) return;
            _dismissedForVisit.Add(note.Id);
            if (!_cfg.RepopOnRevisit)
            {
                note.Minimized = true;
                PatchNoteAsync(note.Id, new Dictionary<string, object> { { "minimized", true } });
            }
            if (_stickyForm != null) _stickyForm.HideQuietly();
            _clockForm.SetMatchedNote(_matchedNote, true, JsonUtil.Str(_lastParsed, "suggestedTitle", note.Title));
        }

        public void PatchNoteAsync(string id, Dictionary<string, object> patch, Action onDone = null)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                HttpJson("PATCH", "/api/context-notes/" + id, patch, 1500);
                if (onDone != null) UiInvoke(onDone);
            });
        }

        public void SettleNoteAsync(string id)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                HttpJson("POST", "/api/context-notes/" + id + "/settle", new Dictionary<string, object>(), 1500);
                UiInvoke(delegate
                {
                    if (_matchedNote != null && _matchedNote.Id == id) _matchedNote = null;
                    _matchedList.RemoveAll(delegate(NoteItem n) { return n.Id == id; });
                    _clockForm.SetMatchedNote(_matchedList.Count > 0 ? _matchedList[0] : null, false, JsonUtil.Str(_lastParsed, "suggestedTitle", ""));
                });
            });
        }

        public void DeleteNoteAsync(string id)
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                HttpJson("DELETE", "/api/context-notes/" + id, null, 1500);
                UiInvoke(delegate
                {
                    if (_matchedNote != null && _matchedNote.Id == id) _matchedNote = null;
                    _matchedList.RemoveAll(delegate(NoteItem n) { return n.Id == id; });
                    _clockForm.SetMatchedNote(_matchedList.Count > 0 ? _matchedList[0] : null, false, JsonUtil.Str(_lastParsed, "suggestedTitle", ""));
                });
            });
        }

        private StickyNoteForm EnsureStickyForm()
        {
            if (_stickyForm == null || _stickyForm.IsDisposed) _stickyForm = new StickyNoteForm(this, _cfg);
            return _stickyForm;
        }

        // ------------------------------------------------------------------ SSE & Server Sync
        private void StartSseLoop()
        {
            Thread t = new Thread(SseWorker) { IsBackground = true };
            t.Start();
        }

        private void SseWorker()
        {
            while (!_stopping)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_baseUrl + "/api/events");
                    req.Accept = "text/event-stream";
                    req.Headers.Add("X-Keel-Client", "widget");
                    req.Timeout = 5000;
                    req.ReadWriteTimeout = 65000;
                    _activeSseReq = req;

                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (Stream stream = resp.GetResponseStream())
                    using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                    {
                        SyncFromServer();
                        SendHeartbeatAsync();

                        string curEvent = "message";
                        StringBuilder dataBuf = new StringBuilder();
                        string line;
                        while (!_stopping && (line = reader.ReadLine()) != null)
                        {
                            if (line.Length == 0)
                            {
                                if (dataBuf.Length > 0)
                                {
                                    HandleSseMessage(curEvent, dataBuf.ToString());
                                    dataBuf.Length = 0;
                                }
                                curEvent = "message";
                            }
                            else if (line.StartsWith("event:")) curEvent = line.Substring(6).Trim();
                            else if (line.StartsWith("data:")) dataBuf.Append(line.Substring(5).Trim());
                        }
                    }
                }
                catch { }
                if (!_stopping) Thread.Sleep(4000);
            }
        }

        private void HandleSseMessage(string evtName, string dataJson)
        {
            Dictionary<string, object> d = JsonUtil.ParseDict(dataJson);
            if (d == null) return;
            if (evtName == "change")
            {
                string type = JsonUtil.Str(d, "type", "");
                if (type == "settings.updated" || type == "data.imported") SyncFromServer();
                else if (type.StartsWith("contextNote.") && _cfg.StickyEnabled && !string.IsNullOrEmpty(_lastProc))
                    OnForegroundWindowChanged(_lastProc, _lastTitle, _lastUrl);
            }
            else if (evtName == "widget")
            {
                string kind = JsonUtil.Str(d, "kind", "");
                if (kind == "focus")
                {
                    FocusInfo fi = FocusInfo.FromDict(JsonUtil.Obj(d, "activeFocus"));
                    UiInvoke(delegate
                    {
                        _activeFocus = fi;
                        _clockForm.SetFocusInfo(fi);
                        if (fi != null && _cfg.SilenceInFocus && _stickyForm != null) _stickyForm.HideQuietly();
                    });
                }
                else if (kind == "command")
                {
                    string action = JsonUtil.Str(d, "action", "");
                    UiInvoke(delegate
                    {
                        if (action == "close") RequestShutdown();
                        else if (action == "focus") _clockForm.BringToFrontSmooth();
                        else if (action == "reset-position") _clockForm.ResetPosition();
                    });
                }
            }
        }

        private void SyncFromServer()
        {
            Dictionary<string, object> st = HttpJson("GET", "/api/state", null, 1800);
            if (st == null) return;
            Dictionary<string, object> settings = JsonUtil.Obj(st, "settings");
            if (settings == null) return;
            WidgetConfig next = WidgetConfig.FromBundle(settings);
            Dictionary<string, object> wStatus = JsonUtil.Obj(st, "widget");
            FocusInfo fi = wStatus != null ? FocusInfo.FromDict(JsonUtil.Obj(wStatus, "activeFocus")) : null;

            UiInvoke(delegate
            {
                bool prevSticky = _cfg.StickyEnabled;
                _cfg = next;
                WriteCache();
                _clockForm.ApplyConfig(_cfg);
                if (_stickyForm != null && !_stickyForm.IsDisposed) _stickyForm.ApplyTheme(_cfg);

                _activeFocus = fi;
                _clockForm.SetFocusInfo(fi);
                if (fi != null && _cfg.SilenceInFocus && _stickyForm != null) _stickyForm.HideQuietly();

                if (_cfg.StickyEnabled && !prevSticky) _watcher.Start();
                else if (!_cfg.StickyEnabled && prevSticky)
                {
                    _watcher.Stop();
                    if (_stickyForm != null) _stickyForm.HideQuietly();
                    _clockForm.SetMatchedNote(null, false, "");
                }
            });
        }

        private void SendHeartbeatAsync()
        {
            if (_stopping) return;
            string mode = _clockForm != null ? _clockForm.CurrentMode : "clock";
            bool sticky = _cfg.StickyEnabled;
            int pid = Process.GetCurrentProcess().Id;
            ThreadPool.QueueUserWorkItem(delegate
            {
                Dictionary<string, object> body = new Dictionary<string, object> { { "pid", pid }, { "mode", mode }, { "stickyEnabled", sticky } };
                HttpJson("POST", "/api/widget/heartbeat", body, 800);
            });
        }

        private bool IsServerAlive()
        {
            Dictionary<string, object> h = HttpJson("GET", "/api/health", null, 500);
            return h != null && JsonUtil.Bool(h, "ok", false);
        }

        private bool EnsureServerRunning()
        {
            if (IsServerAlive()) return true;
            try
            {
                Directory.CreateDirectory(_dataDir);
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c node server\\index.js >> \"data\\server.log\" 2>&1");
                psi.WorkingDirectory = _rootDir;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                Process.Start(psi);
            }
            catch { return false; }

            for (int i = 0; i < 32; i++) { Thread.Sleep(250); if (IsServerAlive()) return true; }
            return false;
        }

        private Dictionary<string, object> HttpJson(string method, string path, object body, int timeoutMs)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(_baseUrl + path);
                req.Method = method;
                req.Timeout = timeoutMs;
                req.ReadWriteTimeout = timeoutMs;
                req.Headers.Add("X-Keel-Client", "widget");
                if (body != null)
                {
                    byte[] bytes = JsonUtil.Utf8NoBom.GetBytes(JsonUtil.Serialize(body));
                    req.ContentType = "application/json";
                    req.ContentLength = bytes.Length;
                    using (Stream s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                }
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    return JsonUtil.ParseDict(sr.ReadToEnd());
            }
            catch { return null; }
        }

        public void RequestShutdown()
        {
            if (_stopping) return;
            _stopping = true;
            try { _hbTimer.Stop(); } catch { }
            try { _watcher.Stop(); } catch { }
            try { if (_activeSseReq != null) _activeSseReq.Abort(); } catch { }
            try { if (_stickyForm != null && !_stickyForm.IsDisposed) _stickyForm.Close(); } catch { }
            HttpJson("POST", "/api/widget/closed", new Dictionary<string, object>(), 350);
            try { if (_clockForm != null && !_clockForm.IsDisposed) _clockForm.Close(); } catch { }
            ExitThread();
        }
    }

    // =========================================================================
    // Entry Point
    // =========================================================================
    public static class Program
    {
        [STAThread]
        public static void Main(string[] args)
        {
            Native.SetProcessDPIAware();
            ServicePointManager.DefaultConnectionLimit = 16;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            string rootDir = Path.GetFullPath(Path.Combine(exeDir, ".."));
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--root" && i + 1 < args.Length) rootDir = Path.GetFullPath(args[i + 1]);
            }
            if (!File.Exists(Path.Combine(rootDir, "package.json")))
                rootDir = Directory.GetCurrentDirectory();

            string envData = Environment.GetEnvironmentVariable("KEEL_DATA_DIR");
            string dataDir = !string.IsNullOrEmpty(envData) ? Path.GetFullPath(envData) : Path.Combine(rootDir, "data");

            int port = 5335;
            string envPort = Environment.GetEnvironmentVariable("KEEL_PORT");
            int parsedPort;
            if (!string.IsNullOrEmpty(envPort) && int.TryParse(envPort, out parsedPort) && parsedPort > 0) port = parsedPort;

            bool createdNew;
            using (Mutex singleInstance = new Mutex(true, "Local\\KeelDesktopWidget_" + port, out createdNew))
            {
                if (!createdNew)
                {
                    try
                    {
                        HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/widget/command");
                        req.Method = "POST";
                        req.Timeout = 500;
                        byte[] bytes = JsonUtil.Utf8NoBom.GetBytes("{\"action\":\"focus\"}");
                        req.ContentType = "application/json";
                        req.ContentLength = bytes.Length;
                        using (Stream s = req.GetRequestStream()) s.Write(bytes, 0, bytes.Length);
                        using (req.GetResponse()) { }
                    }
                    catch { }
                    return;
                }

                Application.Run(new AppController(rootDir, dataDir, port));
            }
        }
    }
}
