#if !SETUP
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows;

namespace Gujian {
  internal sealed partial class Welcome {
    void Configure() {
      Text("Eyebrow", "本机工作台");
      next.Click += (s,e) => StartService();
      ContentRendered += (s,e) => StartService();
    }
    async void StartService() {
      if (busy || finished) return;
      Begin(center ? "正在连接协作中心" : "正在启动工作台", "正在核对运行环境", "就绪后自动打开浏览器。");
      try {
        await Task.Run((Action)StartPython);
        Verified("本机服务已就绪，浏览器已接收打开请求。");
        Text("ActionTitle", "工作台已就绪");
      } catch (Exception ex) {
        Problem(ex.GetBaseException().Message);
      }
    }

    void StartPython() {
      string root = Directory.GetCurrentDirectory();
      string interpreter = Path.Combine(root, @".venv\Scripts\python.exe");
      if (!File.Exists(interpreter) || !File.Exists(Path.Combine(root, "frontend/dist/index.html")))
        throw new InvalidOperationException("尚未准备好运行环境。请在项目根目录按 README 的首次启动步骤运行 scripts\\setup.ps1。");
      if (!File.Exists(Path.Combine(root, "scripts/open_agent_center.py")))
        throw new InvalidOperationException("没有找到工作台启动文件，请确认已完整解压。");
      Report(15, "正在核对工作台文件");
      string error = null;
      using (var proc = new Process()) {
        proc.StartInfo = new ProcessStartInfo(interpreter, "-B -X utf8 scripts/open_agent_center.py --progress" + (center ? "" : " --home")) {
          WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
          StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
          RedirectStandardOutput = true, RedirectStandardError = true
        };
        proc.OutputDataReceived += (s, line) => {
          switch (line.Data) {
            case "check": Report(31,"正在检查本机服务"); break;
            case "start": Report(48,"正在加载照片会勘和协作服务"); break;
            case "ready": Report(78,"正在准备工作台连接"); break;
            case "open": Report(94,"正在打开默认浏览器"); break;
          }
        };
        proc.ErrorDataReceived += (s, line) => {
          if (String.IsNullOrWhiteSpace(line.Data)) return;
          if (line.Data.StartsWith("浏览器未打开")) error = "请检查默认浏览器，然后重试。";
          else if (line.Data.StartsWith("缺少新版前端")) error = "缺少界面文件，请在 frontend 目录运行 npm run build。";
          else if (line.Data.Contains("端口")) error = "端口由其他服务占用。请检查本机配置后重试。";
        };
        proc.Start(); proc.BeginOutputReadLine(); proc.BeginErrorReadLine(); proc.WaitForExit();
        if (proc.ExitCode != 0)
          throw new InvalidOperationException(error ?? "本机服务未就绪。请检查 work\\agent-center\\server.log 后重试。");
      }
    }
    void Success() { Close(); }
  }
}
#endif
