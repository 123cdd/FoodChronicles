// 食纪 · Windows 图形启动器（便携版入口）
// 编译：csc /target:winexe /codepage:65001 /r:System.Windows.Forms.dll launcher.cs
// 行为：定位同目录下的 node.exe 与 launcher.mjs，静默启动；退出码透传。
// 失败时不再静默：把子进程输出写进同目录的「启动日志.txt」并弹窗说明，
// 避免用户双击后只看到「没反应」。
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class ShiJiLauncher
{
    private const string LogName = "启动日志.txt";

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
            RedirectStandardError = true,
            RedirectStandardOutput = true,
            StandardErrorEncoding = Encoding.UTF8,
            StandardOutputEncoding = Encoding.UTF8,
        };

        var stderr = new StringBuilder();
        var stdout = new StringBuilder();

        try
        {
            using (Process p = new Process())
            {
                p.StartInfo = psi;
                p.ErrorDataReceived += (sender, e) =>
                {
                    if (e.Data != null) lock (stderr) stderr.AppendLine(e.Data);
                };
                p.OutputDataReceived += (sender, e) =>
                {
                    if (e.Data != null) lock (stdout) stdout.AppendLine(e.Data);
                };

                p.Start();
                p.BeginErrorReadLine();
                p.BeginOutputReadLine();
                p.WaitForExit();
                // 等异步读取把最后几行收完再判断，避免日志被截断。
                Thread.Sleep(80);
                int code = p.ExitCode;

                if (code != 0)
                {
                    string detail;
                    lock (stderr) lock (stdout)
                        detail = (stderr.ToString().Trim().Length > 0 ? stderr.ToString() : stdout.ToString()).Trim();
                    if (detail.Length == 0) detail = "没有捕获到子进程输出。";
                    string logPath = AppendLog(baseDir, code, detail, arguments);
                    if (Environment.GetEnvironmentVariable("SHIJI_QUIET") != "1")
                    {
                        string shown = detail.Length > 1200 ? detail.Substring(detail.Length - 1200) : detail;
                        MessageBox.Show(
                            "食纪启动失败（退出码 " + code + "）。\r\n\r\n" + shown + "\r\n\r\n详细日志：" + logPath,
                            "食纪", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    }
                }

                return code;
            }
        }
        catch (Exception ex)
        {
            string logPath = AppendLog(baseDir, -1, ex.ToString(), arguments);
            if (Environment.GetEnvironmentVariable("SHIJI_QUIET") != "1")
            {
                MessageBox.Show("启动失败：" + ex.Message + "\r\n\r\n详细日志：" + logPath,
                    "食纪", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            return 1;
        }
    }

    private static string AppendLog(string baseDir, int code, string detail, string arguments)
    {
        string logPath = Path.Combine(baseDir, LogName);
        try
        {
            var sb = new StringBuilder();
            sb.AppendLine("[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] 退出码 " + code);
            sb.AppendLine("参数：" + arguments);
            sb.AppendLine(detail);
            sb.AppendLine(new string('-', 60));
            File.AppendAllText(logPath, sb.ToString(), new UTF8Encoding(false));
        }
        catch
        {
            // 连日志都写不了（例如目录只读）时只保留弹窗，不让写日志本身再抛错。
        }
        return logPath;
    }
}
