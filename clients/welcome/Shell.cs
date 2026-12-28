using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using DrawingRect = System.Windows.Shapes.Rectangle;

[assembly: AssemblyProduct("古建修缮局")]
[assembly: AssemblyCompany("古建修缮局项目")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: AssemblyInformationalVersion("V1.0")]
#if SETUP
[assembly: AssemblyTitle("古建修缮局 V1.0 安装向导")]
#else
[assembly: AssemblyTitle("古建修缮局 V1.0 工作台")]
#endif

namespace Gujian {
  internal sealed partial class Welcome : Window {
    const string Product = "古建修缮局";
    readonly Grid view;
    readonly DispatcherTimer timer = new DispatcherTimer(DispatcherPriority.Render);
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly BitmapSource[] poses = new BitmapSource[48];
    readonly bool motion = SystemParameters.ClientAreaAnimation;
    readonly bool center;
    double target, shown, tickAt, completeAt = -1;
    int pose = -1;
    bool busy, finished, failure;
    readonly Button next, cancel, dismiss;
    readonly TextBlock detail, footer;
    readonly Canvas traveler;
    readonly DrawingRect track;
    readonly Image runner;
    readonly TextBlock percent;

    [STAThread]
    public static int Main(string[] args) {
      try {
        var app = new Application();
        var dialog = new Welcome(Array.IndexOf(args, "--agent") >= 0);
#if PREVIEW
        dialog.Preview(args);
        return 0;
#else
        return app.Run(dialog);
#endif
      } catch (Exception ex) {
#if PREVIEW
        Console.Error.WriteLine(ex.ToString());
#else
        MessageBox.Show("暂时无法打开工作台窗口。\n" + ex.GetBaseException().Message, Product, MessageBoxButton.OK, MessageBoxImage.Error);
#endif
        return 1;
      }
    }

    static Stream Resource(string key) {
      var data = Assembly.GetExecutingAssembly().GetManifestResourceStream(key);
      if (data == null) throw new InvalidDataException("缺少界面资源 " + key);
      return data;
    }
    static BitmapSource Bitmap(string key) {
      using (var source = Resource(key)) {
        var frame = BitmapFrame.Create(source, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
        frame.Freeze();
        return frame;
      }
    }
    T Get<T>(string name) where T : FrameworkElement { return (T)view.FindName(name); }
    void Text(string name, string value) { Get<TextBlock>(name).Text = value; }
    void OnUi(Action action) { Dispatcher.BeginInvoke(action, DispatcherPriority.Normal); }

    Welcome(bool agent) {
      center = agent;
      Title = "古建修缮局 · V1.0";
      WindowStyle = WindowStyle.None;
      ResizeMode = ResizeMode.NoResize;
      SizeToContent = SizeToContent.WidthAndHeight;
      WindowStartupLocation = WindowStartupLocation.CenterScreen;
      Background = Brushes.White;
      FontSize = 14;
      FontFamily = new FontFamily("Microsoft YaHei UI");
      UseLayoutRounding = true;
      using (Stream xml = Resource("layout")) view = (Grid)XamlReader.Load(xml);
      double fit = Math.Min(1, Math.Min((SystemParameters.WorkArea.Height-24)/512.0, (SystemParameters.WorkArea.Width-16)/728.0));
      Content = new Viewbox { Child = view, Width = 728 * fit, Height = 512 * fit };
      Icon = Get<Image>("Badge").Source = Bitmap("badge");
      Get<Image>("Landscape").Source = Bitmap("garden");
      runner = Get<Image>("Runner");
      traveler = Get<Canvas>("Traveler");
      track = Get<DrawingRect>("Track");
      detail = Get<TextBlock>("Detail");
      footer = Get<TextBlock>("Footer");
      percent = Get<TextBlock>("Percent");
      next = Get<Button>("Next");
      cancel = Get<Button>("Cancel");
      dismiss = Get<Button>("Dismiss");
      Get<Grid>("Hero").MouseLeftButtonDown += (s,e) => { if(e.LeftButton == MouseButtonState.Pressed) DragMove(); };
      Get<Button>("Minimize").Click += (s,e) => WindowState = WindowState.Minimized;
      dismiss.Click += (s,e) => Close();
      cancel.Click += (s,e) => Close();
      Closing += (s,e) => { if(busy) e.Cancel = true; };
      Closed += (s,e) => timer.Stop();
      PreviewKeyDown += (s,e) => { if (e.Key == Key.Escape && !busy) Close(); };
      timer.Interval = TimeSpan.FromMilliseconds(16);
      timer.Tick += Animate;
      var atlas = Bitmap("linlin");
      for(int i=0; i < poses.Length; ++i) {
        var frame = new CroppedBitmap(atlas, new Int32Rect((i%8)*176, (i/8)*336, 176, 336));
        frame.Freeze(); poses[i] = frame;
      }
      Position(0,0);
      Configure();
    }

    void Position(double amount, int cell) {
      Canvas.SetLeft(traveler, amount*5.73);
      track.Width = Math.Max(1,amount*5.73);
      percent.Text = Math.Floor(amount).ToString(CultureInfo.InvariantCulture) + "%";
      if (pose!=cell) { pose = cell; runner.Source = poses[pose]; }
    }
    void Animate(object sender, EventArgs args) {
      double now = clock.Elapsed.TotalSeconds, dt = Math.Min(.1, now-tickAt);
      tickAt = now;
      double before = shown;
      // Follow only milestones actually reported by the service or install worker.
      shown = motion ? Math.Min(target, shown + dt * 65) : target;
      if (before!=shown || target==100)
        Position(shown, (motion && shown<100 && shown>before) ? (int)(now*60)%48 : 0);
      if (!finished || shown<100) return;
      if (completeAt < 0) completeAt = now;
      if (now-completeAt > .42) { timer.Stop(); Success(); }
    }
    void Begin(string title, string status, string note) {
      busy = true; finished = failure = false;
      target = shown = 0; completeAt = -1;
      Get<Grid>("Choice").Visibility = Visibility.Collapsed;
      Get<Grid>("Running").Visibility = Visibility.Visible;
      Text("ActionTitle",title);detail.Text = status; footer.Text = note;
      next.Visibility = cancel.Visibility = Visibility.Collapsed;
      dismiss.IsEnabled = false;percent.Visibility = Visibility.Visible;
      Position(0,0);
      tickAt = clock.Elapsed.TotalSeconds;
      timer.Start();
    }
    void Report(double value, string note) {
      OnUi(delegate {
        if (!busy || failure || finished) return;
        target = Math.Max(target, Math.Min(99,value));detail.Text = note;
      });
    }
    void Verified(string note) {
      finished = true;
      target = 100;
      detail.Text = note;
      busy = false; dismiss.IsEnabled = true;
    }
    void Problem(string message) {
      timer.Stop();
      busy = false;failure = true;finished = false;
      dismiss.IsEnabled = true;
      Text("ActionTitle","还差一步");
      detail.Text = message;
      footer.Text = "可在解决问题后重新尝试。";
      next.Content = "重试";next.Visibility = Visibility.Visible;
      cancel.Content = "关闭";cancel.Visibility = Visibility.Visible;
      percent.Visibility = Visibility.Collapsed;
      Position(shown,0);
    }

#if PREVIEW
    void Capture(string folder,string name) {
      view.Measure(new Size(728,512));view.Arrange(new Rect(0,0,728,512));view.UpdateLayout();
      var bitmap = new RenderTargetBitmap(1456,1024,192,192,PixelFormats.Pbgra32);
      bitmap.Render(view);
      var encoder = new PngBitmapEncoder();
      encoder.Frames.Add(BitmapFrame.Create(bitmap));
      using (var f=File.Create(Path.Combine(folder,name+".png"))) encoder.Save(f);
    }
    void Preview(string[] args) {
      var dir=args[0];Directory.CreateDirectory(dir);
#if SETUP
      Get<TextBox>("Folder").Text=@"D:\Apps\gujian-collab";
      Capture(dir,"setup");
      Get<RadioButton>("Shared").IsChecked=true;Capture(dir,"allusers");
      Begin("正在安装工作台","正在展开应用文件","安装完成前请保持窗口开启。");
#else
      Begin("正在启动工作台","正在检查本机服务","照片和档案保存在本机。");
#endif
      timer.Stop();
      Position(46,4);Capture(dir,"progress");
      Position(82,15);Capture(dir,"near");
      Problem("本机服务尚未就绪。请检查工作台目录后重试。");Capture(dir,"failure");
#if SETUP
      Begin("正在安装工作台","正在校验文件","");timer.Stop();Position(100,0);Verified("已核对安装文件");Success();Capture(dir,"done");
#endif
    }
#endif
  }
}
