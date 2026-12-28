#if SETUP
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using Forms = System.Windows.Forms;

namespace Gujian {
  internal sealed partial class Welcome {
    const string ExeName = "古建修缮局（协作版）.exe";
    const string InstallKey = @"Software\11a927c2-6da3-5b78-96a4-97ebe3a1f20a";
    TextBox folder;
    RadioButton shared;
    string location, existing;
    string Fingerprint(byte[] hash) { return BitConverter.ToString(hash).Replace("-","").ToLowerInvariant(); }

    void Configure() {
      Title="古建修缮局 · V1.0 安装";
      folder=Get<TextBox>("Folder");
      shared=Get<RadioButton>("Shared");
      Get<RadioButton>("Mine").Checked += (s,e) => ChooseRoot();
      shared.Checked += (s,e) => ChooseRoot();
      Get<Button>("Browse").Click += (s,e) => {
        using (var dialog = new Forms.FolderBrowserDialog()) {
          dialog.Description = "选择安装目录。选择上级文件夹时会自动添加 gujian-collab。";
          dialog.SelectedPath = folder.Text;
          if (dialog.ShowDialog() != Forms.DialogResult.OK) return;
          string path = dialog.SelectedPath;
          folder.Text = String.Equals(path,existing,StringComparison.OrdinalIgnoreCase) ||
            String.Equals(Path.GetFileName(path),"gujian-collab",StringComparison.OrdinalIgnoreCase)
            ? path : Path.Combine(path,"gujian-collab");
        }
      };
      next.Click += (s,e) => {
        if (finished) {
          try {
            Process.Start(new ProcessStartInfo(Path.Combine(location,ExeName)) { WorkingDirectory=location, UseShellExecute=false });
            Close();
          } catch { footer.Text="请从开始菜单打开已安装的协作版。"; }
        } else if (failure) {
          failure=false; ChooseRoot();
        } else Install();
      };
      ChooseRoot();
    }
    void ChooseRoot() {
      bool all = shared.IsChecked==true;
      Get<Grid>("Running").Visibility=Visibility.Collapsed;
      Get<Grid>("Choice").Visibility=Visibility.Visible;
      existing=null;
#if !PREVIEW && !TEST_PACKAGE
      foreach (RegistryView scope in new[]{RegistryView.Registry64,RegistryView.Registry32}) {
        using(var hive=RegistryKey.OpenBaseKey(all ? RegistryHive.LocalMachine : RegistryHive.CurrentUser,scope))
        using(var key=hive.OpenSubKey(InstallKey)) {
          if(key == null)continue;
          var dir = key.GetValue("InstallLocation") as string;
          if (!String.IsNullOrWhiteSpace(dir) && File.Exists(Path.Combine(dir,ExeName))) {
            existing=Path.GetFullPath(dir).TrimEnd('\\'); break;
          }
        }
      }
#endif
      string home = all ? Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) :
         Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs");
      folder.Text=existing ?? Path.Combine(home,"gujian-collab");
      Text("ScopeInfo", all ? "这台电脑上的每位用户都能打开，需要管理员确认。" : "当前 Windows 账户可用，通常无需管理员权限。");
      Text("Hint",existing == null ? "请选择专用文件夹。安装程序会创建桌面快捷方式。" :
        "已检测到协作版。确认后将更新程序，请先关闭旧版并保留档案备份。");
      next.Content=existing==null?"开始安装":"确认更新";
      cancel.Content="取消";
      footer.Text="Windows 64 位   ·   内置本机服务";
    }
    static string ValidatePath(string value, string current) {
      string raw=value.Trim().TrimEnd('\\');
      if (raw.Length < 4 || raw.Length > 166 || !Char.IsLetter(raw[0]) || raw[1]!=':' || raw[2]!='\\' ||
        raw.IndexOfAny(Path.GetInvalidPathChars())!=-1 || raw.Substring(2).IndexOfAny(new[]{':','/','?','*','"'})!=-1)
        throw new InvalidOperationException("请选择本地磁盘中的独立文件夹，路径不超过 166 个字符。");
      foreach(var part in raw.Substring(3).Split('\\')) {
        if (String.IsNullOrWhiteSpace(part) || part.EndsWith(".") || part.EndsWith(" "))
          throw new InvalidOperationException("安装目录中不能含有空目录名、尾随空格或点。");
      }
      var full = Path.GetFullPath(raw);
      for (DirectoryInfo dir=new DirectoryInfo(full);dir!=null;dir=dir.Parent)
        if (dir.Exists && (dir.Attributes & FileAttributes.ReparsePoint)!=0)
          throw new InvalidOperationException("请选择普通文件夹，不要使用链接目录。");
      if (File.Exists(full) || (Directory.Exists(full) && Directory.EnumerateFileSystemEntries(full).Any()
        && !(String.Equals(current,full,StringComparison.OrdinalIgnoreCase) && File.Exists(Path.Combine(full,ExeName)))))
        throw new InvalidOperationException("目录已有其他文件，请选一个空文件夹，或使用原协作版的安装目录。");
      return full;
    }

    async void Install() {
      if (busy) return;
      bool all = shared.IsChecked==true;
      try {
        location=ValidatePath(folder.Text,existing);
      } catch(Exception ex) { Text("Hint",ex.Message);folder.Focus();return; }
      Begin("正在准备安装","正在核对安装包", all ? "请留意 Windows 的管理员确认窗口。" : "完成前请保持窗口开启。");
      try {
        await Task.Run(()=>InstallCore(location,all));
        Text("ActionTitle","工作台已安装");
        Verified("已核对本机服务、界面文件和应用版本。");
      } catch(Exception ex) {
        var err=ex.GetBaseException();
        var win=err as Win32Exception;
        if (win!=null && win.NativeErrorCode==1223) Problem("已取消管理员确认。可以改为仅为自己安装。");
        else if (err is UnauthorizedAccessException) Problem("目前不能写入该位置。请更换安装目录或检查权限。");
        else Problem(err.Message.Length>118?"安装未完成，请检查磁盘空间、目录权限和原客户端状态。":err.Message);
      }
    }
    sealed class Item {
      internal long Size;
      internal string Path,Hash;
      internal DateTime Original;
      internal long Current() {
        try {
          var info=new FileInfo(Path);
          return info.Exists && info.LastWriteTimeUtc!=Original ? Math.Min(Size,info.Length):0;
        } catch(IOException) { return 0; } catch(UnauthorizedAccessException) { return 0; }
      }
    }
    void InstallCore(string dest,bool all) {
      string fingerprint;
      var files = new List<Item>();
      using (var manifest = new StreamReader(Resource("manifest"),Encoding.UTF8)) {
        fingerprint=manifest.ReadLine();
        string line;
        while((line=manifest.ReadLine())!=null) {
          string[] row=line.Split('|');
          string name=Path.Combine(dest,row[2]);
          files.Add(new Item { Size=long.Parse(row[0]),Hash=row[1],Path=name,Original=File.GetLastWriteTimeUtc(name) });
        }
      }
      long total = files.Sum(i=>i.Size);
      if (total<1 || !files.Any(i=>i.Hash!="-")) throw new InvalidDataException("无法核实文件清单，请重新下载安装包。");
      string staging=Path.Combine(Path.GetTempPath(),"Gujian-"+Guid.NewGuid().ToString("N"));
      string file=Path.Combine(staging,"GujianInstall.exe");
      Directory.CreateDirectory(staging);
      try {
        using (var src=Resource("package"))
        using (var sha=SHA256.Create()) {
          var drive=new DriveInfo(Path.GetPathRoot(dest));
          long scratch=String.Equals(Path.GetPathRoot(staging),drive.Name,StringComparison.OrdinalIgnoreCase)?src.Length:0;
          if (drive.AvailableFreeSpace<total+scratch+33554432)
            throw new IOException("可用空间不足，请选择其他磁盘。");
          byte[] buffer=new byte[1048576];
          using (var output=new FileStream(file,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
            int count;
            while((count=src.Read(buffer,0,buffer.Length))>0) {
              output.Write(buffer,0,count);
              Report(20.0*output.Position/src.Length,"正在读取安装文件");
            }
          }
          using(var check=File.OpenRead(file)) {
            Report(21,"正在验证安装包完整性");
            if(!String.Equals(Fingerprint(sha.ComputeHash(check)),fingerprint,StringComparison.OrdinalIgnoreCase))
              throw new InvalidDataException("安装文件校验未通过，请重新下载。");
          }
        }
        OnUi(()=>Text("ActionTitle","正在安装工作台"));
        Report(26,all ? "等待 Windows 确认安装权限" : "正在展开工作台和内置服务");
        var start=new ProcessStartInfo(file, "/S "+(all?"/allusers":"/currentuser")+" /D="+dest) {
          UseShellExecute=all,WorkingDirectory=staging,CreateNoWindow=true
        };
        if(all)start.Verb="runas";
        using (var process=Process.Start(start)) {
          while(!process.WaitForExit(160)) {
            long done=files.Sum(i=>i.Current());
            if(done>0) Report(26+64.0*done/total,"正在写入应用文件和内置服务");
          }
          if(process.ExitCode!=0)throw new InvalidOperationException("安装未完成。请关闭正在运行的协作版，检查位置后重试。");
        }
        var verified=files.Where(o=>o.Hash!="-").ToArray();
        for (int k=0;k<verified.Length;k++) {
          var item=verified[k];
          Report(91+8.0*k/verified.Length,"正在核对已安装文件");
          if(!File.Exists(item.Path))throw new InvalidDataException("未找到完整的应用文件，请确认安装位置后重试。");
          using (var sha=SHA256.Create())
          using (var f=File.OpenRead(item.Path))
            if (f.Length!=item.Size || !String.Equals(Fingerprint(sha.ComputeHash(f)),item.Hash,StringComparison.OrdinalIgnoreCase))
              throw new InvalidDataException("已安装文件校验未通过，请重新下载后安装。");
        }
        var version=FileVersionInfo.GetVersionInfo(Path.Combine(dest,ExeName));
        if (version.FileMajorPart!=1||version.FileMinorPart!=0||version.FileBuildPart!=0)
          throw new InvalidDataException("检测到不同版本，请关闭旧客户端后重试。");
      } finally {
        try { File.Delete(file);Directory.Delete(staging,false); }
        catch (IOException) {} catch(UnauthorizedAccessException) {}
      }
    }
    void Success() {
      next.Content="打开工作台"; cancel.Content="完成";
      next.Visibility=cancel.Visibility=Visibility.Visible;
      footer.Text="古建修缮局 V1.0   ·   安装完成";
    }
  }
}
#endif
