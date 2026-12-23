// Gezgin'de ve masaüstünde Boşluk tuşunu yakalar, seçili dosyanın yolunu stdout'a yazar.
// Windows PowerShell 5.1 içindeki C# 5 derleyicisiyle derlenir: yeni sözdizimi kullanmayın.
using System;
using System.Collections;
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
        Environment.Exit(0);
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
        if (GetForegroundWindow() == previewWindow) return true;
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
