// Gezgin'de ve masaüstünde Boşluk tuşunu yakalar, seçili dosyanın yolunu stdout'a yazar.
// Windows PowerShell 5.1 içindeki C# 5 derleyicisiyle derlenir: yeni sözdizimi kullanmayın.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public static class EasyViewingHelper
{
    delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    struct KBDLLHOOKSTRUCT { public uint vkCode; public uint scanCode; public uint flags; public uint time; public IntPtr extra; }

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int left, top, right, bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct GUITHREADINFO
    {
        public int cbSize; public int flags;
        public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret;
        public RECT rcCaret;
    }

    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr hMod, uint threadId);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint threadId, ref GUITHREADINFO info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr SetFocus(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);

    delegate bool EnumProc(IntPtr hwnd, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr param);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT value, int size);

    [ComImport, Guid("6d5140c1-7436-11ce-8034-00aa006009fa"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IServiceProvider
    {
        [PreserveSig] int QueryService(ref Guid service, ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object obj);
    }

    [ComImport, Guid("000214E2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellBrowser
    {
        [PreserveSig] int GetWindow(out IntPtr hwnd);
    }

    const int WH_KEYBOARD_LL = 13, WM_KEYDOWN = 0x100, WM_KEYUP = 0x101;
    const uint VK_SPACE = 0x20, VK_ESCAPE = 0x1B, VK_O = 0x4F;

    static IntPtr hook;
    static HookProc proc;
    static Control ui;
    static uint swallowed; // yutulan ve henüz bırakılmamış tuş
    static IntPtr previewWindow; // önizleme açıkken onun penceresi
    static bool held; // Boşluk tuşu basılı: tekrarlar yeni basış sayılmaz
    static IntPtr sourceWindow, sourceFocus; // önizlemenin açıldığı pencere ve dosya listesi
    static uint lastTyped;

    public static void Run()
    {
        // Pencere konumları gerçek piksellerle okunup yazılabilsin.
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); }
        catch (EntryPointNotFoundException) { SetProcessDPIAware(); }

        ui = new Control();
        ui.CreateControl();
        IntPtr unused = ui.Handle;
        proc = OnKey;
        hook = SetWindowsHookEx(WH_KEYBOARD_LL, proc, GetModuleHandle(null), 0);
        if (hook == IntPtr.Zero) { Send("ERROR hook"); return; }

        Thread reader = new Thread(ReadCommands);
        reader.IsBackground = true;
        reader.Start();

        // COM'un ilk çağrısı yavaştır; ilk Boşluk beklemesin.
        try { Get(Shell(), "Windows"); }
        catch (Exception e) { Console.Error.WriteLine(e.Message); }

        System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        timer.Interval = 60;
        timer.Tick += delegate
        {
            try { Follow(); }
            catch (Exception e) { Console.Error.WriteLine(e.Message); }
        };
        timer.Start();

        Send("READY");
        Application.Run();
        UnhookWindowsHookEx(hook);
    }

    // Ana süreç kapanınca stdin kapanır ve yardımcı da çıkar.
    static void ReadCommands()
    {
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            long handle;
            if (line.StartsWith("WEB ") || line.StartsWith("PIN ") || line.StartsWith("UNWEB "))
            {
                string command = line;
                ui.BeginInvoke((MethodInvoker)delegate
                {
                    try { WebCommand(command.Split(' ')); }
                    catch (Exception e) { Console.Error.WriteLine(e.Message); }
                });
                continue;
            }
            if (line.StartsWith("OPEN ") && long.TryParse(line.Substring(5), out handle))
            {
                IntPtr target = new IntPtr(handle);
                ui.BeginInvoke((MethodInvoker)delegate { previewWindow = target; Focus(target, IntPtr.Zero); });
            }
            else if (line == "CLOSED")
            {
                ui.BeginInvoke((MethodInvoker)delegate { previewWindow = IntPtr.Zero; });
            }
            else if (line == "RESTORE")
            {
                // Kapatınca odak dosya listesine döner; yeniden tıklamak gerekmez.
                ui.BeginInvoke((MethodInvoker)delegate { Focus(sourceWindow, sourceFocus); });
            }
        }
        ui.Invoke((MethodInvoker)delegate { foreach (Web web in webs) Close(web.browser); });
        Environment.Exit(0);
    }

    /* ---------- web kısayolları: varsayılan tarayıcının penceresi ---------- */

    class Web
    {
        public IntPtr bar, browser;       // başlık çubuğumuz ve tarayıcı penceresi
        public RECT target, barSeen, pageSeen;
        public bool pinned, focused;
        public int age, away;
        public string process;
        public List<IntPtr> before;       // tarayıcı açılmadan önceki pencereler
    }

    static readonly List<Web> webs = new List<Web>();
    const int SETTLE = 20, TIMEOUT = 200; // 60 ms'lik adımlar

    static void WebCommand(string[] parts)
    {
        IntPtr bar = new IntPtr(long.Parse(parts[1]));
        Web web = webs.Find(delegate(Web w) { return w.bar == bar; });
        if (parts[0] == "PIN")
        {
            if (web != null) web.pinned = true;
            return;
        }
        if (web != null) { Close(web.browser); webs.Remove(web); }
        if (parts[0] == "UNWEB") return;

        // WEB <çubuk> <program> <argümanlar> <x> <y> <genişlik> <yükseklik>
        string exe = Encoding.UTF8.GetString(Convert.FromBase64String(parts[2]));
        web = new Web();
        web.bar = bar;
        web.target.left = int.Parse(parts[4]);
        web.target.top = int.Parse(parts[5]);
        web.target.right = web.target.left + int.Parse(parts[6]);
        web.target.bottom = web.target.top + int.Parse(parts[7]);
        web.process = Path.GetFileNameWithoutExtension(exe).ToLowerInvariant();
        if (web.process == "launcher") web.process = "opera";
        web.before = BrowserWindows(web.process);
        previewWindow = bar;
        try
        {
            Process.Start(exe, Encoding.UTF8.GetString(Convert.FromBase64String(parts[3])));
        }
        catch (Exception e)
        {
            Console.Error.WriteLine(e.Message);
            Send("WEBFAIL " + bar.ToInt64());
            return;
        }
        webs.Add(web);
    }

    static List<IntPtr> BrowserWindows(string process)
    {
        List<IntPtr> found = new List<IntPtr>();
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused)
        {
            if (!IsWindowVisible(hwnd) || ClassOf(hwnd) != "Chrome_WidgetWin_1") return true;
            RECT r = Visible(hwnd);
            if (r.right - r.left < 200 || r.bottom - r.top < 150) return true;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            try { if (Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant() == process) found.Add(hwnd); }
            catch (ArgumentException) { }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // Pencerenin görünen sınırları (görünmez boyutlandırma kenarları hariç).
    static RECT Visible(IntPtr hwnd)
    {
        RECT r;
        if (DwmGetWindowAttribute(hwnd, 9 /* EXTENDED_FRAME_BOUNDS */, out r, Marshal.SizeOf(typeof(RECT))) != 0) GetWindowRect(hwnd, out r);
        return r;
    }

    static void Move(IntPtr hwnd, int left, int top, int width, int height)
    {
        RECT full, seen = Visible(hwnd);
        GetWindowRect(hwnd, out full);
        int l = seen.left - full.left, t = seen.top - full.top;
        SetWindowPos(hwnd, IntPtr.Zero, left - l, top - t, width + l + (full.right - seen.right), height + t + (full.bottom - seen.bottom),
            0x4 | 0x10 /* NOZORDER | NOACTIVATE */);
    }

    static void OnTop(IntPtr hwnd)
    {
        SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10 /* NOSIZE | NOMOVE | NOACTIVATE */);
    }

    static void Close(IntPtr hwnd)
    {
        if (hwnd != IntPtr.Zero) PostMessage(hwnd, 0x10 /* WM_CLOSE */, IntPtr.Zero, IntPtr.Zero);
    }

    static bool Same(RECT a, RECT b)
    {
        return a.left == b.left && a.top == b.top && a.right == b.right && a.bottom == b.bottom;
    }

    // Çubuk ile tarayıcı penceresi tek pencere gibi birlikte durur.
    static void Follow()
    {
        foreach (Web web in webs.ToArray())
        {
            long id = web.bar.ToInt64();
            web.age++;
            if (!IsWindow(web.bar)) { Close(web.browser); webs.Remove(web); continue; }

            if (web.browser == IntPtr.Zero)
            {
                IntPtr found = BrowserWindows(web.process).Find(delegate(IntPtr h) { return !web.before.Contains(h); });
                if (found != IntPtr.Zero)
                {
                    web.browser = found;
                    web.age = 0;
                    OnTop(found);
                    OnTop(web.bar);
                    Focus(found, IntPtr.Zero);
                    Send("WEBOK " + id);
                }
                else if (web.age > TIMEOUT) { webs.Remove(web); Send("WEBFAIL " + id); }
                continue;
            }
            if (!IsWindow(web.browser)) { webs.Remove(web); Send("GONE " + id); continue; }
            if (IsIconic(web.browser) || IsZoomed(web.browser)) continue;

            RECT bar = Visible(web.bar), page = Visible(web.browser);
            int height = bar.bottom - bar.top;
            if (web.age <= SETTLE)
            {
                // Tarayıcı açılırken kendi eski konumuna dönebilir; istenen yere yerleştirilir.
                RECT t = web.target;
                Move(web.bar, t.left, t.top, t.right - t.left, height);
                Move(web.browser, t.left, t.top + height, t.right - t.left, t.bottom - t.top - height);
            }
            else if (!Same(bar, web.barSeen))
            {
                Move(web.browser, bar.left, bar.bottom, bar.right - bar.left, page.bottom - page.top);
            }
            else if (!Same(page, web.pageSeen))
            {
                Move(web.bar, page.left, page.top - height, page.right - page.left, height);
                Send("SIZE " + id + " " + (page.right - page.left) + " " + (page.bottom - page.top + height));
            }
            web.barSeen = Visible(web.bar);
            web.pageSeen = Visible(web.browser);

            if (web.pinned) continue;
            IntPtr fore = GetForegroundWindow();
            if (fore == web.bar || fore == web.browser || GetAncestor(fore, 3 /* ROOTOWNER */) == web.browser)
            {
                web.focused = true;
                web.away = 0;
            }
            else if (web.focused && ++web.away == 4) Send("LOST " + id);
        }
    }

    static void Focus(IntPtr hwnd, IntPtr control)
    {
        // Zaten öndeyse dokunma: yeniden öne getirmek odağı bir an kaybettiriyor.
        if (hwnd == IntPtr.Zero || (control == IntPtr.Zero && GetForegroundWindow() == hwnd)) return;
        uint pid;
        uint fore = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        uint target = GetWindowThreadProcessId(hwnd, out pid);
        uint mine = GetCurrentThreadId();
        AttachThreadInput(mine, fore, true);
        AttachThreadInput(mine, target, true);
        BringWindowToTop(hwnd);
        SetForegroundWindow(hwnd);
        if (control != IntPtr.Zero) SetFocus(control);
        AttachThreadInput(mine, target, false);
        AttachThreadInput(mine, fore, false);
    }

    static void Send(string line)
    {
        Console.Out.WriteLine(line);
        Console.Out.Flush();
    }

    static string ClassOf(IntPtr hwnd)
    {
        StringBuilder name = new StringBuilder(256);
        GetClassName(hwnd, name, name.Capacity);
        return name.ToString();
    }

    static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }

    // Yalnızca dosya listesi odaktayken: yeniden adlandırma, adres çubuğu ve arama kutusu hariç.
    static bool InFileList(out IntPtr window, out IntPtr control)
    {
        control = IntPtr.Zero;
        window = GetForegroundWindow();
        string top = ClassOf(window);
        if (top != "CabinetWClass" && top != "Progman" && top != "WorkerW") return false;

        uint pid;
        GUITHREADINFO info = new GUITHREADINFO();
        info.cbSize = Marshal.SizeOf(typeof(GUITHREADINFO));
        if (!GetGUIThreadInfo(GetWindowThreadProcessId(window, out pid), ref info)) return false;
        control = info.hwndFocus;
        string focus = ClassOf(control);
        return focus == "DirectUIHWND" || focus == "SysListView32";
    }

    static bool Modified() { return Down(0x10) || Down(0x11) || Down(0x12) || Down(0x5B) || Down(0x5C); }

    // Önizleme açıkken tuşlar, odak önizlemede de açıldığı dosya listesinde kalmış da olsa işlenir.
    static bool ForPreview()
    {
        if (previewWindow == IntPtr.Zero) return false;
        IntPtr fore = GetForegroundWindow();
        if (fore == previewWindow) return true;
        if (webs.Exists(delegate(Web w) { return !w.pinned && w.browser == fore; })) return true;
        IntPtr window, control;
        return InFileList(out window, out control) && window == sourceWindow;
    }

    static IntPtr OnKey(int code, IntPtr wParam, IntPtr lParam)
    {
        if (code >= 0)
        {
            KBDLLHOOKSTRUCT key = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            int message = wParam.ToInt32();
            if (message == WM_KEYUP)
            {
                if (key.vkCode == VK_SPACE) held = false;
                if (key.vkCode == swallowed) { swallowed = 0; return new IntPtr(1); }
            }
            else if (message == WM_KEYDOWN)
            {
                if (key.vkCode == swallowed) return new IntPtr(1); // tuş tekrarı
                bool repeat = false;
                if (key.vkCode == VK_SPACE) { repeat = held; held = true; }

                if ((key.vkCode == VK_SPACE || key.vkCode == VK_ESCAPE || key.vkCode == VK_O) && !Modified() && ForPreview())
                {
                    if (!repeat)
                    {
                        swallowed = key.vkCode;
                        string command = key.vkCode == VK_O ? "KEY open" : "KEY close";
                        ui.BeginInvoke((MethodInvoker)delegate { Send(command); });
                    }
                    return new IntPtr(1);
                }

                if (key.vkCode == VK_SPACE)
                {
                    bool typing = key.time - lastTyped < 1000; // Gezgin'de yazarak arama
                    IntPtr window, control;
                    if (!Modified() && !typing && InFileList(out window, out control))
                    {
                        // Önizleme Boşluk basılıyken kapandıysa tekrarlar onu yeniden açmasın.
                        if (repeat) return new IntPtr(1);
                        swallowed = VK_SPACE;
                        sourceWindow = window;
                        sourceFocus = control;
                        // Kanca hızlı dönmeli; COM sorgusu sonra yapılır.
                        ui.BeginInvoke((MethodInvoker)delegate { Report(window); });
                        return new IntPtr(1);
                    }
                }
                else if (key.vkCode >= 0x30 && key.vkCode <= 0x5A)
                {
                    lastTyped = key.time;
                }
            }
        }
        return CallNextHookEx(hook, code, wParam, lParam);
    }

    static void Report(IntPtr window)
    {
        try
        {
            string path = SelectedPath(window);
            if (path != null) Send("PREVIEW " + Convert.ToBase64String(Encoding.UTF8.GetBytes(path)));
        }
        catch (Exception e) { Console.Error.WriteLine(e.Message); }
    }

    static object shellApplication;

    static object Shell()
    {
        if (shellApplication == null) shellApplication = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        return shellApplication;
    }

    static object Get(object target, string name, params object[] args)
    {
        return target.GetType().InvokeMember(name, BindingFlags.GetProperty | BindingFlags.InvokeMethod, null, target, args);
    }

    static string SelectedPath(IntPtr window)
    {
        object windows;
        try { windows = Get(Shell(), "Windows"); }
        catch (TargetInvocationException)
        {
            shellApplication = null; // Gezgin yeniden başlamış olabilir
            windows = Get(Shell(), "Windows");
        }
        object view = null;

        if (ClassOf(window) == "CabinetWClass")
        {
            // Windows 11 sekmeleri aynı HWND'yi paylaşır; etkin sekme ilk ShellTabWindowClass'tır.
            IntPtr tab = FindWindowEx(window, IntPtr.Zero, "ShellTabWindowClass", null);
            int count = (int)Get(windows, "Count");
            for (int i = 0; i < count && view == null; i++)
            {
                object item = Get(windows, "Item", i);
                if (item == null || Convert.ToInt64(Get(item, "HWND")) != window.ToInt64()) continue;
                if (tab != IntPtr.Zero && TabOf(item) != tab) continue;
                view = item;
            }
        }
        else
        {
            object[] args = new object[] { 0, null, 8 /* SWC_DESKTOP */, 0, 1 /* SWFO_NEEDDISPATCH */ };
            ParameterModifier byRef = new ParameterModifier(5);
            byRef[3] = true;
            view = windows.GetType().InvokeMember("FindWindowSW", BindingFlags.InvokeMethod, null, windows, args,
                new ParameterModifier[] { byRef }, null, null);
        }
        if (view == null) return null;

        object selected = Get(Get(view, "Document"), "SelectedItems");
        if ((int)Get(selected, "Count") == 0) return null;
        string path = (string)Get(Get(selected, "Item", 0), "Path");
        return File.Exists(path) || Directory.Exists(path) ? path : null;
    }

    static IntPtr TabOf(object browserWindow)
    {
        IServiceProvider provider = browserWindow as IServiceProvider;
        if (provider == null) return IntPtr.Zero;
        Guid service = new Guid("4C96BE40-915C-11CF-99D3-00AA004AE837"); // SID_STopLevelBrowser
        Guid iid = typeof(IShellBrowser).GUID;
        object browser;
        if (provider.QueryService(ref service, ref iid, out browser) != 0) return IntPtr.Zero;
        IntPtr hwnd;
        ((IShellBrowser)browser).GetWindow(out hwnd);
        return hwnd;
    }
}
