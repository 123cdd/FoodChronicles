// 食纪 · Windows 图形启动器（便携版入口）
// 编译：csc /target:winexe /codepage:65001 /r:System.Windows.Forms.dll launcher.cs
// 行为：定位同目录下的 node.exe 与 launcher.mjs，静默启动；退出码透传。
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class ShiJiLauncher
{
    [STAThread]
    private static int Main(string[] args)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(baseDir, "launcher.mjs");
        string node = Path.Combine(baseDir, "node.exe");

        if (!File.Exists(script))
        {
            MessageBox.Show("找不到 launcher.mjs，请确认程序文件完整。", "食纪", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        if (!File.Exists(node))
        {
            MessageBox.Show("找不到内置的 node.exe，请重新解压完整的便携包。", "食纪", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        string arguments = "\"" + script + "\"";
        if (args != null && args.Length > 0)
        {
            arguments += " " + string.Join(" ", args);
        }

        var psi = new ProcessStartInfo
        {
            FileName = node,
            Arguments = arguments,
            WorkingDirectory = baseDir,
            UseShellExecute = false,
            CreateNoWindow = true,
        };

        try
        {
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show("启动失败：" + ex.Message, "食纪", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
