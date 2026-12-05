// Keel Windows Context Watcher — event-driven (~0% CPU) foreground window, tab title, and browser URL detector.
// Loaded in-memory by context-watcher.ps1 via .NET Add-Type (no unsigned .exe written to disk).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;
using System.Windows.Forms;

namespace KeelWatcher
{
    public static class Runner
    {
        private const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        private const uint EVENT_OBJECT_NAMECHANGE = 0x800C;
        private const uint WINEVENT_OUTOFCONTEXT = 0x0000;
        private const uint WINEVENT_SKIPOWNPROCESS = 0x0002;
        private const int OBJID_WINDOW = 0;

        private delegate void WinEventDelegate(
            IntPtr hWinEventHook,
            uint eventType,
            IntPtr hwnd,
            int idObject,
            int idChild,
            uint dwEventThread,
            uint dwmsEventTime);

        [DllImport("user32.dll")]
        private static extern IntPtr SetWinEventHook(
            uint eventMin,
            uint eventMax,
            IntPtr hmodWinEventProc,
            WinEventDelegate lpfnWinEventProc,
            uint idProcess,
            uint idThread,
            uint dwFlags);

        [DllImport("user32.dll")]
        private static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        private static readonly HashSet<string> BrowserProcs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "brave", "chrome", "msedge", "firefox", "vivaldi", "opera", "arc", "zen"
        };

        private static readonly HashSet<int> IgnorePids = new HashSet<int>();
        private static WinEventDelegate _hookDelegate;
        private static IntPtr _hookFg = IntPtr.Zero;
        private static IntPtr _hookName = IntPtr.Zero;
        private static System.Windows.Forms.Timer _debounce;
        private static string _lastSignature = "";
        private static int _version = 0;

        public static void Run(int parentPid)
        {
            try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            if (parentPid > 0) IgnorePids.Add(parentPid);
            IgnorePids.Add(Process.GetCurrentProcess().Id);

            // Exit automatically if the parent Electron widget process exits or crashes.
            if (parentPid > 0)
            {
                Task.Run(() =>
                {
                    try
                    {
                        using (Process parent = Process.GetProcessById(parentPid))
                        {
                            parent.WaitForExit();
                        }
                    }
                    catch { }
                    Application.Exit();
                });
            }

            _debounce = new System.Windows.Forms.Timer();
            _debounce.Interval = 140;
            _debounce.Tick += (s, e) =>
            {
                _debounce.Stop();
                InspectForeground();
            };

            _hookDelegate = new WinEventDelegate(OnWinEvent);
            _hookFg = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                IntPtr.Zero,
                _hookDelegate,
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
            _hookName = SetWinEventHook(
                EVENT_OBJECT_NAMECHANGE,
                EVENT_OBJECT_NAMECHANGE,
                IntPtr.Zero,
                _hookDelegate,
                0,
                0,
                WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);

            Console.WriteLine("{\"ready\":true}");
            Console.Out.Flush();
            InspectForeground();
            Application.Run();

            if (_hookFg != IntPtr.Zero) UnhookWinEvent(_hookFg);
            if (_hookName != IntPtr.Zero) UnhookWinEvent(_hookName);
        }

        private static void OnWinEvent(
            IntPtr hWinEventHook,
            uint eventType,
            IntPtr hwnd,
            int idObject,
            int idChild,
            uint dwEventThread,
            uint dwmsEventTime)
        {
            if (eventType == EVENT_OBJECT_NAMECHANGE)
            {
                if (idObject != OBJID_WINDOW || hwnd != GetForegroundWindow()) return;
            }
            _debounce.Stop();
            _debounce.Start();
        }

        private static void InspectForeground()
        {
            IntPtr hwnd = GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return;

            uint pidRaw;
            GetWindowThreadProcessId(hwnd, out pidRaw);
            int pid = (int)pidRaw;
            if (pid <= 0 || IgnorePids.Contains(pid)) return;

            string title = ReadWindowTitle(hwnd);
            if (title.StartsWith("Keel Clock Widget", StringComparison.OrdinalIgnoreCase) ||
                title.StartsWith("Keel Sticky Note", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            string procName = "";
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    procName = p.ProcessName ?? "";
                }
            }
            catch { }

            if (string.IsNullOrEmpty(procName) && string.IsNullOrEmpty(title)) return;
            if (procName.Equals("ShellExperienceHost", StringComparison.OrdinalIgnoreCase) ||
                procName.Equals("SearchHost", StringComparison.OrdinalIgnoreCase) ||
                procName.Equals("Taskmgr", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }

            int reqVersion = Interlocked.Increment(ref _version);
            bool isBrowser = BrowserProcs.Contains(procName);

            Task.Run(() =>
            {
                string url = "";
                if (isBrowser)
                {
                    try { url = ReadBrowserUrl(hwnd); } catch { url = ""; }
                }
                if (reqVersion != Volatile.Read(ref _version)) return;

                string sig = procName.ToLowerInvariant() + "|" + title + "|" + url;
                if (sig == _lastSignature) return;
                _lastSignature = sig;

                string json = string.Format(
                    "{{\"process\":{0},\"title\":{1},\"url\":{2},\"pid\":{3},\"hwnd\":{4}}}",
                    JsonStr(procName),
                    JsonStr(title),
                    JsonStr(url),
                    pid,
                    hwnd.ToInt64());
                Console.WriteLine(json);
                Console.Out.Flush();
            });
        }

        private static string ReadWindowTitle(IntPtr hwnd)
        {
            var sb = new StringBuilder(512);
            int len = GetWindowText(hwnd, sb, sb.Capacity);
            return len > 0 ? sb.ToString() : "";
        }

        private static string ReadBrowserUrl(IntPtr hwnd)
        {
            AutomationElement root = AutomationElement.FromHandle(hwnd);
            if (root == null) return "";
            string fallback = "";
            string found = FindOmniboxUrl(root, 0, ref fallback);
            return !string.IsNullOrEmpty(found) ? found : fallback;
        }

        // Walks only browser UI chrome (max depth 10) and skips ControlType.Document so we never traverse web DOMs (<5ms).
        private static string FindOmniboxUrl(AutomationElement el, int depth, ref string fallback)
        {
            if (el == null || depth > 10) return "";
            ControlType ct;
            try { ct = el.Current.ControlType; } catch { return ""; }
            if (ct == ControlType.Document) return "";

            if (ct == ControlType.Edit)
            {
                string name = "";
                try { name = el.Current.Name ?? ""; } catch { }
                bool looksLikeAddressBar =
                    name.IndexOf("address", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf("url", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf("location", StringComparison.OrdinalIgnoreCase) >= 0;

                object patternObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patternObj))
                {
                    string val = "";
                    try { val = ((ValuePattern)patternObj).Current.Value ?? ""; } catch { }
                    val = val.Trim();
                    if (!string.IsNullOrEmpty(val))
                    {
                        if (looksLikeAddressBar) return val;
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
                string hit = FindOmniboxUrl(child, depth + 1, ref fallback);
                if (!string.IsNullOrEmpty(hit)) return hit;
                try { child = walker.GetNextSibling(child); } catch { break; }
            }
            return "";
        }

        private static bool LooksLikeUrl(string val)
        {
            if (val.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                val.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            return val.Contains(".") && !val.Contains(" ") && val.Length < 400;
        }

        private static string JsonStr(string s)
        {
            if (s == null) return "\"\"";
            var sb = new StringBuilder(s.Length + 8);
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.AppendFormat("\\u{0:x4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }
    }
}
