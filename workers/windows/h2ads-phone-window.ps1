param(
  [Parameter(Mandatory=$true)][int]$BrowserPid,
  [int]$InstanceId = 0,
  [string]$InstanceName = "H2ADS",
  [string]$RefreshPolicyPath = "",
  [switch]$VisualSelfTest,
  [switch]$LinksSidebar,
  [switch]$LinksSidebarSelfTest,
  [long]$LinksFrameHandle = 0,
  [int]$LinksFramePid = 0,
  [int]$LinksContentTop = 144
)
# Independent, optional Windows companion. No work in the phone UI thread.
if ($LinksSidebar -or $LinksSidebarSelfTest) {
  $ErrorActionPreference = "Stop"
  Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Net.Http,System.Web.Extensions,WindowsBase,PresentationCore,PresentationFramework,System.Xaml
  # Resolve the loaded WPF assemblies by full path (Windows PowerShell 5.1 CodeDom).
  $visualRefs=@("System.dll","System.Core.dll","System.Windows.Forms.dll","System.Drawing.dll","System.Net.Http.dll","System.Web.Extensions.dll",
    [System.Windows.Threading.Dispatcher].Assembly.Location,[System.Windows.Media.Imaging.BitmapSource].Assembly.Location,
    [System.Windows.Window].Assembly.Location,[System.Xaml.XamlReader].Assembly.Location)
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.IO;
using Wpf = System.Windows;
using WpfMedia = System.Windows.Media;
using WpfImages = System.Windows.Media.Imaging;

public sealed class H2LinksSidebar : Form {
  [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr h,out Rect r);
  [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  [StructLayout(LayoutKind.Sequential)] private struct Rect {public int L,T,R,B;}
  private sealed class FrameOwner : IWin32Window {
    private readonly IntPtr h; public FrameOwner(IntPtr handle){h=handle;}
    public IntPtr Handle {get{return h;}}
  }
  public sealed class Entry {
    public string id {get;set;} public string name {get;set;}
    public string group {get;set;} public string url {get;set;} public bool enabled {get;set;}
  }
  private static readonly Color Gold=Color.FromArgb(245,184,0), Dark=Color.FromArgb(13,16,22),
    Card=Color.FromArgb(30,43,60), TextColor=Color.FromArgb(239,244,250);
  private readonly IntPtr owner;
  private readonly uint ownerPid;
  private readonly FrameOwner ownerWindow;
  private readonly HttpClient http;
  private readonly JavaScriptSerializer json=new JavaScriptSerializer{MaxJsonLength=100000};
  private readonly Timer timer=new Timer{Interval=250};
  private readonly Button tab,fold,add,watermarkButton;
  private readonly TableLayoutPanel tabs;
  private H2Watermark watermark;
  private readonly Panel panel;
  private readonly Label status;
  private readonly FlowLayoutPanel list;
  private readonly ToolTip tips=new ToolTip();
  private readonly HashSet<string> collapsed=new HashSet<string>();
  private Entry[] entries=new Entry[0];
  private string lastPayload="",grant="";
  private bool expanded,editing,fetching,saving,stopped;
  private DateTime nextPoll=DateTime.MinValue;
  private TextBox nameField,urlField,grantField;
  private ComboBox groupField;
  private Button saveButton;
  protected override bool ShowWithoutActivation {get{return true;}}
  private H2LinksSidebar(IntPtr h,uint pid,Uri endpoint,string key,string token,HttpMessageHandler testTransport=null) {
    owner=h;ownerPid=pid;ownerWindow=new FrameOwner(h);
    http=new HttpClient(testTransport??new HttpClientHandler{AllowAutoRedirect=false}){BaseAddress=endpoint,Timeout=TimeSpan.FromSeconds(8)};
    http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",token);
    http.DefaultRequestHeaders.Add("X-H2ADS-Worker-Key",key);
    FormBorderStyle=FormBorderStyle.None;ShowInTaskbar=false;TopMost=false;
    ControlBox=false;ShowIcon=false;AutoSize=false;
    // Explicit minimum tracking size for the narrow collapsed tab.
    MinimumSize=new Size(34,80);
    StartPosition=FormStartPosition.Manual;AutoScaleMode=AutoScaleMode.None;
    BackColor=Dark;ForeColor=TextColor;Font=new Font("Segoe UI",9);
    Text="H2ADS - Links globais";
    tab=ButtonFor("<\nL\nI\nN\nK\nS",Gold,Color.Black);
    tab.Dock=DockStyle.Fill;tab.Click+=delegate{SetExpanded(true);};
    tips.SetToolTip(tab,"Links globais - expandir");
    watermarkButton=ButtonFor("M\nA\nR\nC\nA",Card,Gold);
    watermarkButton.Dock=DockStyle.Fill;watermarkButton.Margin=Padding.Empty;watermarkButton.Enabled=false;
    tips.SetToolTip(watermarkButton,"Marca d'\u00e1gua - logo, opacidade e posi\u00e7\u00e3o");
    watermarkButton.Click+=delegate{if(watermark!=null)try{watermark.Edit(this);}catch{MessageBox.Show(this,"Marca d'agua indisponivel.");}};
    tab.Margin=Padding.Empty;
    tabs=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=2,Margin=Padding.Empty,Padding=Padding.Empty};
    tabs.RowStyles.Add(new RowStyle(SizeType.Percent,60));tabs.RowStyles.Add(new RowStyle(SizeType.Percent,40));
    tabs.Controls.Add(tab,0,0);tabs.Controls.Add(watermarkButton,0,1);
    panel=new Panel{Dock=DockStyle.Fill,BackColor=Dark,Visible=false};
    fold=ButtonFor("LINKS GLOBAIS   >>",Dark,Gold);
    fold.Dock=DockStyle.Top;fold.Height=36;fold.Click+=delegate{SetExpanded(false);};
    add=ButtonFor("+ ADICIONAR LINK",Gold,Color.Black);
    add.Dock=DockStyle.Top;add.Height=36;add.Click+=delegate{if(!saving&&!editing)ShowEditor();};
    status=new Label{Dock=DockStyle.Top,Height=40,ForeColor=Color.LightGreen,BackColor=Dark,TextAlign=ContentAlignment.MiddleCenter,Text="Global - ADM"};
    list=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(7),BackColor=Dark};
    panel.Controls.Add(list);panel.Controls.Add(status);panel.Controls.Add(add);panel.Controls.Add(fold);
    Controls.Add(panel);Controls.Add(tabs);
    timer.Tick+=delegate{try{Follow();if(expanded&&Visible&&!editing&&!saving&&!fetching&&DateTime.UtcNow>=nextPoll)RefreshCatalog();}catch{}};
    SizeChanged+=delegate{if(expanded&&!editing)RenderLinks();};
    FormClosed+=delegate{StopCompanion();};
    timer.Start();
  }
  private static Button ButtonFor(string text,Color back,Color fore) {
    var b=new Button{Text=text,BackColor=back,ForeColor=fore,FlatStyle=FlatStyle.Flat,Cursor=Cursors.Hand,UseVisualStyleBackColor=false,Font=new Font("Segoe UI",8,FontStyle.Bold)};
    b.FlatAppearance.BorderSize=0;return b;
  }
  // Geometry applies only to the separate sidebar, never to the phone or Chrome.
  public static Rectangle SidebarBounds(Rectangle frame,Rectangle area,bool open) {
    int right=Math.Max(0,area.Right-frame.Right-2),left=Math.Max(0,frame.Left-area.Left-2);
    int wanted=open?300:34,min=open?220:34;
    bool useRight=right>=wanted||(left<wanted&&right>=left);
    int available=useRight?right:left;
    if(available<min)return Rectangle.Empty;
    int w=Math.Min(wanted,available),h=Math.Min(open?frame.Height:260,area.Height);
    if(h<80)return Rectangle.Empty;
    int y=Math.Max(area.Top,Math.Min(frame.Top+12,area.Bottom-h));
    return new Rectangle(useRight?frame.Right+2:frame.Left-w-2,y,w,h);
  }
  private void Follow() {
    if(stopped)return;
    uint pid;
    if(!IsWindow(owner)||GetWindowThreadProcessId(owner,out pid)==0||pid!=ownerPid){StopCompanion();return;}
    if(!IsWindowVisible(owner)||IsIconic(owner)){if(watermark!=null)watermark.Suspend();if(Visible)Hide();return;}
    Rect r;if(!GetWindowRect(owner,out r)){if(watermark!=null)watermark.Suspend();return;}
    var frame=Rectangle.FromLTRB(r.L,r.T,r.R,r.B);
    var area=Screen.FromHandle(owner).WorkingArea;
    if(watermark!=null)try{watermark.Follow(frame,area);}catch{watermark.Suspend();}
    var desired=SidebarBounds(frame,area,expanded);
    if(desired.IsEmpty&&expanded&&!saving&&!editing){
      expanded=false;panel.Visible=false;tabs.Visible=true;
      tips.SetToolTip(tab,"Mova a instancia para liberar espaco lateral.");
      desired=SidebarBounds(frame,area,false);
    }
    if(desired.IsEmpty){if(Visible)Hide();return;}
    // Create the handle before assigning bounds and reapply after first Show.
    // Windows may adjust a new top-level window during its initial creation.
    if(!IsHandleCreated){var sidebarHandle=Handle;}
    if(Bounds!=desired)Bounds=desired;
    if(!Visible){Show(ownerWindow);if(Bounds!=desired)Bounds=desired;}
    // Never leave a mis-sized sidebar covering the phone while retrying.
    if(Bounds.IntersectsWith(frame)||!area.Contains(Bounds))Hide();
  }
  private void SetExpanded(bool open) {
    if(saving||stopped)return;
    expanded=open;editing=false;tabs.Visible=!open;panel.Visible=open;
    if(open){nextPoll=DateTime.MinValue;status.Text="Sincronizando...";RenderLinks();}
    else{ClearList();tips.SetToolTip(tab,"Links globais - expandir");}
    Follow();if(expanded&&Visible)RefreshCatalog();
  }
  private void ClearList(){
    while(list.Controls.Count>0){var c=list.Controls[0];list.Controls.Remove(c);c.Dispose();}
  }
  private int RowWidth{get{return Math.Max(156,list.ClientSize.Width-25);}}
  private void RenderLinks(){
    if(!expanded||editing||stopped)return;
    list.SuspendLayout();
    try{
      ClearList();
      var groups=new SortedDictionary<string,List<Entry>>(StringComparer.CurrentCultureIgnoreCase);
      foreach(var e in entries){
        if(e==null||!e.enabled||String.IsNullOrEmpty(e.group)||String.IsNullOrEmpty(e.name)||!SafeLink(e.url))continue;
        if(!groups.ContainsKey(e.group))groups.Add(e.group,new List<Entry>());
        groups[e.group].Add(e);
      }
      foreach(var pair in groups){
        string group=pair.Key;bool closed=collapsed.Contains(group);
        var header=ButtonFor((closed?"> ":"v ")+group,Card,Gold);
        header.Width=RowWidth;header.Height=32;header.TextAlign=ContentAlignment.MiddleLeft;
        header.Click+=delegate{if(!collapsed.Add(group))collapsed.Remove(group);RenderLinks();};
        list.Controls.Add(header);
        if(closed)continue;
        foreach(var entry in pair.Value){
          Entry link=entry;
          var row=new Panel{Width=RowWidth,Height=50,BackColor=Card,Margin=new Padding(0,0,0,5)};
          var copy=ButtonFor("COPIAR",Gold,Color.Black);copy.Dock=DockStyle.Right;copy.Width=73;
          var title=new Label{Dock=DockStyle.Fill,Text=link.name,ForeColor=TextColor,TextAlign=ContentAlignment.MiddleLeft,AutoEllipsis=true,Padding=new Padding(5)};
          tips.SetToolTip(title,link.url);tips.SetToolTip(copy,"Copiar endereco completo");
          copy.Click+=delegate{
            try{Clipboard.SetText(link.url);SetExpanded(false);tips.SetToolTip(tab,"Link copiado");}
            catch{status.Text="Area de transferencia ocupada. Tente novamente.";}
          };
          row.Controls.Add(title);row.Controls.Add(copy);list.Controls.Add(row);
        }
      }
      if(groups.Count==0)list.Controls.Add(new Label{Width=RowWidth,Height=44,Text="Nenhum link disponivel.",ForeColor=TextColor});
    }finally{list.ResumeLayout();}
  }
  private static bool SafeLink(string value){
    Uri u;return !String.IsNullOrEmpty(value)&&value.Length<=500&&Uri.TryCreate(value,UriKind.Absolute,out u)&&u.Scheme=="https"&&String.IsNullOrEmpty(u.UserInfo);
  }
  private async void RefreshCatalog(){
    if(fetching||saving||editing||!expanded||stopped)return;
    fetching=true;nextPoll=DateTime.UtcNow.AddSeconds(15);
    try{
      using(var response=await http.GetAsync("api/h2ads/worker/saved-links")){
        response.EnsureSuccessStatusCode();
        string payload=await response.Content.ReadAsStringAsync();
        if(stopped)return;
        if(payload.Length>100000)throw new InvalidOperationException();
        if(payload!=lastPayload){entries=json.Deserialize<Entry[]>(payload)??new Entry[0];lastPayload=payload;RenderLinks();}
        if(!editing)status.Text="Global - sincronizado";
      }
    }catch{
      if(!stopped){entries=new Entry[0];lastPayload="";if(!editing){status.Text="Catalogo indisponivel";RenderLinks();}}
    }finally{fetching=false;}
  }
  private void FieldLabel(string text){list.Controls.Add(new Label{Width=RowWidth,Height=20,ForeColor=TextColor,Text=text});}
  private TextBox Field(int max,string initial,bool password){
    var f=new TextBox{Width=RowWidth,MaxLength=max,Text=initial,UseSystemPasswordChar=password,BackColor=Card,ForeColor=TextColor,BorderStyle=BorderStyle.FixedSingle};
    list.Controls.Add(f);return f;
  }
  private void ShowEditor(){
    if(fetching)return;
    editing=true;ClearList();status.Text="Novo link global";
    FieldLabel("Nome");nameField=Field(90,"",false);
    FieldLabel("Endereco HTTPS");urlField=Field(500,"",false);
    FieldLabel("Grupo (digite para criar)");
    groupField=new ComboBox{Width=RowWidth,MaxLength=60,DropDownStyle=ComboBoxStyle.DropDown,BackColor=Card,ForeColor=TextColor};
    var groups=new HashSet<string>(StringComparer.CurrentCultureIgnoreCase);groups.Add("GERAL");
    foreach(var e in entries)if(e!=null&&!String.IsNullOrEmpty(e.group))groups.Add(e.group);
    foreach(var g in groups)groupField.Items.Add(g);
    groupField.Text="GERAL";list.Controls.Add(groupField);
    FieldLabel("Codigo ADM (15 min)");grantField=Field(48,grant,true);
    list.Controls.Add(new Label{Width=RowWidth,Height=56,ForeColor=TextColor,Text="Gere o codigo em Links Globais no painel H2ADS. Nao salve senhas ou tokens nos links."});
    saveButton=ButtonFor("SALVAR GLOBAL",Gold,Color.Black);saveButton.Width=RowWidth;saveButton.Height=34;
    saveButton.Click+=delegate{SaveLink();};list.Controls.Add(saveButton);
    var cancel=ButtonFor("Cancelar",Card,TextColor);cancel.Width=RowWidth;cancel.Height=28;
    cancel.Click+=delegate{if(!saving){editing=false;RenderLinks();RefreshCatalog();}};list.Controls.Add(cancel);
    nameField.Focus();
  }
  private async void SaveLink(){
    if(saving||stopped||!editing)return;
    string name=nameField.Text.Trim(),url=urlField.Text.Trim(),group=groupField.Text.Trim(),code=grantField.Text.Trim();
    if(name.Length==0||group.Length==0||!SafeLink(url)||code.Length!=48){status.Text="Confira nome, grupo, URL e codigo ADM.";return;}
    saving=true;saveButton.Enabled=false;status.Text="Salvando...";
    try{
      string payload=json.Serialize(new{name=name,url=url,group=group});
      using(var request=new HttpRequestMessage(HttpMethod.Post,"api/h2ads/worker/saved-links")){
        request.Headers.Add("X-H2ADS-Links-Grant",code);
        request.Content=new StringContent(payload,Encoding.UTF8,"application/json");
        using(var response=await http.SendAsync(request)){
          if(stopped)return;
          if(response.StatusCode==HttpStatusCode.Forbidden){grant="";grantField.Clear();status.Text="Codigo expirado ou Worker nao autorizado.";return;}
          if(response.StatusCode==HttpStatusCode.Conflict){status.Text="Link duplicado, limite ou sistema bloqueado.";return;}
          if(response.StatusCode==HttpStatusCode.BadRequest){status.Text="Nome, grupo ou URL invalido.";return;}
          response.EnsureSuccessStatusCode();
          string data=await response.Content.ReadAsStringAsync();
          if(stopped)return;
          if(data.Length>100000)throw new InvalidOperationException();
          grant=code;entries=json.Deserialize<Entry[]>(data)??new Entry[0];lastPayload=data;
          editing=false;collapsed.Remove(group.ToUpperInvariant());RenderLinks();
          status.Text="Salvo para todas as instancias";nextPoll=DateTime.UtcNow.AddSeconds(15);
        }
      }
    }catch{if(!stopped)status.Text="Nao foi possivel confirmar. Confira antes de repetir.";}
    finally{saving=false;if(!stopped&&saveButton!=null&&!saveButton.IsDisposed)saveButton.Enabled=true;}
  }
  private void StopCompanion(){
    if(stopped)return;stopped=true;grant="";timer.Stop();timer.Dispose();http.Dispose();tips.Dispose();
    if(watermark!=null)try{watermark.Dispose();}catch{}
    if(!IsDisposed)Hide();Application.ExitThread();
  }
  public static void Run(long handle,int pid,int instance,int contentTop){
    if(handle==0||pid<1)return;
    string baseUrl=Environment.GetEnvironmentVariable("H2ADS_PANEL_URL");
    string key=Environment.GetEnvironmentVariable("H2ADS_WORKER_KEY"),token=Environment.GetEnvironmentVariable("H2ADS_WORKER_TOKEN");
    Uri endpoint;
    if(String.IsNullOrWhiteSpace(baseUrl)||String.IsNullOrEmpty(key)||String.IsNullOrEmpty(token)||
      !Uri.TryCreate(baseUrl.TrimEnd('/')+"/",UriKind.Absolute,out endpoint)||endpoint.Scheme!="https"||
      !String.IsNullOrEmpty(endpoint.UserInfo)||!String.IsNullOrEmpty(endpoint.Query)||!String.IsNullOrEmpty(endpoint.Fragment))return;
    try{SetThreadDpiAwarenessContext(new IntPtr(-4));}catch{}
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
    using(var sidebar=new H2LinksSidebar(new IntPtr(handle),(uint)pid,endpoint,key,token)){
      try{sidebar.watermark=new H2Watermark(new IntPtr(handle),instance,contentTop);sidebar.watermarkButton.Enabled=true;}catch{}
      Application.Run();
    }
  }
  public static void SelfTest(){
    var area=new Rectangle(0,0,1200,900);var phone=new Rectangle(100,40,430,800);
    var closed=SidebarBounds(phone,area,false);var open=SidebarBounds(phone,area,true);
    if(closed.Width!=34||open.Width!=300||open.IntersectsWith(phone)||closed.IntersectsWith(phone))throw new Exception("sidebar_overlap");
    var edge=new Rectangle(760,40,430,800);var left=SidebarBounds(edge,area,true);
    if(left.Width!=300||left.Right>=edge.Left||left.IntersectsWith(edge))throw new Exception("sidebar_left_fallback");
    if(!SidebarBounds(new Rectangle(0,0,1200,900),area,true).IsEmpty)throw new Exception("sidebar_no_space");
  }
}

// Decorative local-only overlay; no browser, profile, network or engine calls.
public sealed class H2Watermark : IDisposable {
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] private static extern int GetStyle(IntPtr h,int index);
  [DllImport("user32.dll",EntryPoint="SetWindowLongW")] private static extern int SetStyle(IntPtr h,int index,int style);
  [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int ht,uint flags);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr h,out Rect r);
  [StructLayout(LayoutKind.Sequential)] private struct Rect {public int L,T,R,B;}
  private const int ClickThrough=0x20, NoActivate=0x08000000, ToolWindow=0x80, Layered=0x80000;
  // Bound local file size and decoded pixel memory; preserve original bytes.
  private const int MaxImage=12*1024*1024, MaxState=17*1024*1024, MaxEdge=8192, MaxPixels=16*1024*1024;
  private const int MinScale=10, MaxScale=100;
  public static bool AllowedDimensions(int w,int h){return w>0&&h>0&&w<=MaxEdge&&h<=MaxEdge&&(long)w*h<=MaxPixels;}
  public sealed class Settings {
    public bool enabled{get;set;}
    public int opacity{get;set;}
    public int scale{get;set;}
    public int position{get;set;}
    public bool trimTransparent{get;set;}
    public string image{get;set;}
    public Settings(){opacity=30;scale=30;position=8;image="";}
  }
  private readonly IntPtr owner;
  private readonly int contentTop;
  private readonly string file;
  private readonly JavaScriptSerializer serializer=new JavaScriptSerializer{MaxJsonLength=MaxState};
  private Settings settings=new Settings{trimTransparent=true};
  private WpfImages.BitmapSource bitmap,trimmedFrom,trimmed;
  private Wpf.Window overlay;
  private Wpf.Controls.Image picture;
  private IntPtr overlayHandle;
  private Rectangle frame,area;
  private bool ownerVisible,disposed,failed,editing;
  public H2Watermark(IntPtr owner,int instance,int contentTop,string testDirectory=null) {
    if(instance<1||contentTop<100||contentTop>400)throw new ArgumentOutOfRangeException();
    this.owner=owner;this.contentTop=contentTop;
    string root=testDirectory??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"H2AdsWorker","watermarks");
    file=Path.Combine(root,"instance-"+instance+".json");
    try {
      if(!File.Exists(file)||new FileInfo(file).Length>MaxState)return;
      var loaded=serializer.Deserialize<Settings>(File.ReadAllText(file));
      if(loaded==null||loaded.opacity<0||loaded.opacity>100||loaded.scale<MinScale||loaded.scale>MaxScale||loaded.position<0||loaded.position>8)return;
      if(!String.IsNullOrEmpty(loaded.image))bitmap=Decode(Convert.FromBase64String(loaded.image));
      else loaded.enabled=false;
      settings=loaded;
    }catch{bitmap=null;settings=new Settings{trimTransparent=true};}
  }
  private static WpfImages.BitmapSource Decode(byte[] bytes) {
    if(bytes==null||bytes.Length<8||bytes.Length>MaxImage)throw new InvalidDataException("Imagem de at\u00e9 12 MB.");
    using(var stream=new MemoryStream(bytes,false)){
      var d=WpfImages.BitmapDecoder.Create(stream,WpfImages.BitmapCreateOptions.DelayCreation,WpfImages.BitmapCacheOption.None);
      if(!(d is WpfImages.PngBitmapDecoder)&&!(d is WpfImages.JpegBitmapDecoder))throw new InvalidDataException("Use PNG ou JPEG.");
      if(d.Frames.Count!=1||!AllowedDimensions(d.Frames[0].PixelWidth,d.Frames[0].PixelHeight))
        throw new InvalidDataException("Limite de 8192 px por lado e 16 Mi pixels.");
    }
    using(var stream=new MemoryStream(bytes,false)){
      var result=new WpfImages.BitmapImage();
      result.BeginInit();result.CacheOption=WpfImages.BitmapCacheOption.OnLoad;result.StreamSource=stream;
      result.EndInit();result.Freeze();return result;
    }
  }
  // Remove only fully transparent outer rows/columns, never opaque logo pixels.
  // Scan in small strips rather than allocating a second full-size pixel array.
  public static WpfImages.BitmapSource TrimTransparent(WpfImages.BitmapSource source){
    if(source==null)return null;
    var scan=source.Format==WpfMedia.PixelFormats.Bgra32?source:
      new WpfImages.FormatConvertedBitmap(source,WpfMedia.PixelFormats.Bgra32,null,0);
    int w=scan.PixelWidth,h=scan.PixelHeight,stride=w*4;
    int left=w,right=-1,top=h,bottom=-1;
    byte[] strip=new byte[stride*Math.Min(h,32)];
    for(int y=0;y<h;y+=32){
      int rows=Math.Min(32,h-y);
      scan.CopyPixels(new Wpf.Int32Rect(0,y,w,rows),strip,stride,0);
      for(int j=0;j<rows;j++){
        int start=j*stride+3;
        for(int x=0;x<w;x++){
          if(strip[start+x*4]==0)continue;
          left=Math.Min(left,x);right=Math.Max(right,x);
          top=Math.Min(top,y+j);bottom=Math.Max(bottom,y+j);
        }
      }
    }
    if(right<left||(left==0&&top==0&&right==w-1&&bottom==h-1))return source;
    var cropped=new WpfImages.CroppedBitmap(source,new Wpf.Int32Rect(left,top,right-left+1,bottom-top+1));
    cropped.Freeze();return cropped;
  }
  private WpfImages.BitmapSource DisplayImage(){
    if(bitmap==null||!settings.trimTransparent)return bitmap;
    if(trimmedFrom!=bitmap){trimmed=TrimTransparent(bitmap);trimmedFrom=bitmap;}
    return trimmed;
  }
  private void SetBitmap(WpfImages.BitmapSource value){bitmap=value;trimmedFrom=null;trimmed=null;}
  private string ImageInfo(){
    return bitmap==null?"Nenhum logo escolhido":"Logo "+bitmap.PixelWidth+" x "+bitmap.PixelHeight+" px";
  }
  public static Rectangle Placement(Rectangle frame,int top,int position,int scale,int pixelsW,int pixelsH){
    // Screen opening: 20px side bezel and 62px footer, plus an 8px safe inset.
    int w=frame.Width-56,h=frame.Height-top-78;
    if(w<30||h<30||position<0||position>8||scale<MinScale||scale>MaxScale||pixelsW<1||pixelsH<1)return Rectangle.Empty;
    double ratio=Math.Min(w*scale/100.0/pixelsW,h*scale/100.0/pixelsH);
    int iw=Math.Max(1,(int)(pixelsW*ratio)),ih=Math.Max(1,(int)(pixelsH*ratio));
    int x=frame.Left+28+(w-iw)*(position%3)/2,y=frame.Top+top+8+(h-ih)*(position/3)/2;
    return new Rectangle(x,y,iw,ih);
  }
  private void ApplyClickThrough(){
    int mask=ClickThrough|NoActivate|ToolWindow;
    SetStyle(overlayHandle,-20,GetStyle(overlayHandle,-20)|mask);
    if((GetStyle(overlayHandle,-20)&(mask|Layered))!=(mask|Layered))throw new InvalidOperationException("Overlay sem transparencia segura.");
  }
  private void EnsureOverlay(){
    if(overlay!=null)return;
    picture=new Wpf.Controls.Image{Stretch=WpfMedia.Stretch.Uniform,IsHitTestVisible=false,Focusable=false,
      SnapsToDevicePixels=true,UseLayoutRounding=true};
    WpfMedia.RenderOptions.SetBitmapScalingMode(picture,WpfMedia.BitmapScalingMode.HighQuality);
    overlay=new Wpf.Window{
      WindowStyle=Wpf.WindowStyle.None,AllowsTransparency=true,Background=WpfMedia.Brushes.Transparent,
      ResizeMode=Wpf.ResizeMode.NoResize,ShowInTaskbar=false,ShowActivated=false,Topmost=false,
      IsHitTestVisible=false,Focusable=false,WindowStartupLocation=Wpf.WindowStartupLocation.Manual,
      Left=-32000,Top=-32000,Width=1,Height=1,Content=picture
    };
    var helper=new System.Windows.Interop.WindowInteropHelper(overlay);
    helper.Owner=owner;overlayHandle=helper.EnsureHandle();ApplyClickThrough();
  }
  private void HideOverlay(){if(overlay!=null&&overlay.IsVisible)overlay.Hide();}
  private void CloseOverlay(){
    if(overlay!=null){try{overlay.Close();}catch{}}
    overlay=null;picture=null;overlayHandle=IntPtr.Zero;
  }
  private void Place(Rectangle target){
    const uint keepFocus=0x0010|0x0004|0x0200;
    if(!SetWindowPos(overlayHandle,IntPtr.Zero,target.X,target.Y,target.Width,target.Height,keepFocus))throw new InvalidOperationException();
  }
  private void Render(){
    if(disposed||failed||!ownerVisible||!settings.enabled||settings.opacity==0||bitmap==null){HideOverlay();return;}
    try {
      var display=DisplayImage();
      Rectangle target=Placement(frame,contentTop,settings.position,settings.scale,display.PixelWidth,display.PixelHeight);
      if(target.IsEmpty||!area.Contains(target)){HideOverlay();return;}
      EnsureOverlay();
      if(picture.Source!=display)picture.Source=display;
      double alpha=settings.opacity/100.0;
      if(picture.Opacity!=alpha)picture.Opacity=alpha;
      if(!overlay.IsVisible){
        Place(target);overlay.Show();ApplyClickThrough();Place(target);
      }else{
        Rect current;
        if(!GetWindowRect(overlayHandle,out current)||Rectangle.FromLTRB(current.L,current.T,current.R,current.B)!=target)Place(target);
      }
    }catch{failed=true;CloseOverlay();}
  }
  public void Follow(Rectangle ownerBounds,Rectangle workArea){frame=ownerBounds;area=workArea;ownerVisible=true;Render();}
  public void Suspend(){ownerVisible=false;HideOverlay();}
  private void Save(){
    Directory.CreateDirectory(Path.GetDirectoryName(file));
    string tmp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
    try{
      File.WriteAllText(tmp,serializer.Serialize(settings),Encoding.UTF8);
      if(File.Exists(file))File.Replace(tmp,file,null);else File.Move(tmp,file);
    }finally{if(File.Exists(tmp))File.Delete(tmp);}
  }
  private static Label Caption(string text){return new Label{Text=text,AutoSize=false,Width=260,Height=22};}
  public void Edit(IWin32Window parent){
    if(disposed||editing)return;
    editing=true;failed=false;
    var old=settings;var oldBitmap=bitmap;
    settings=new Settings{enabled=old.enabled,opacity=old.opacity,scale=old.scale,position=old.position,trimTransparent=old.trimTransparent,image=old.image};
    bool saved=false;
    try{
      using(var dialog=new Form{Text="Marca d'\u00e1gua da inst\u00e2ncia",StartPosition=FormStartPosition.CenterScreen,
        FormBorderStyle=FormBorderStyle.FixedDialog,MinimizeBox=false,MaximizeBox=false,ShowInTaskbar=false,ClientSize=new Size(308,460)}){
        var content=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,
          AutoScroll=true,Padding=new Padding(10)};
        var choose=new Button{Text="Escolher logo (PNG / JPG)",Width=260,Height=32};
        var remove=new Button{Text="Remover logo",Width=260,Height=30};
        var active=new CheckBox{Text="Exibir marca d'\u00e1gua",AutoSize=true,Checked=settings.enabled};
        var opacityLabel=Caption("Opacidade: "+settings.opacity+"%");
        var opacity=new TrackBar{Minimum=0,Maximum=100,Value=settings.opacity,TickFrequency=10,Width=260,Height=40};
        var sizeLabel=Caption("Tamanho: "+settings.scale+"%");
        var size=new TrackBar{Minimum=MinScale,Maximum=MaxScale,Value=settings.scale,TickFrequency=10,Width=260,Height=40};
        var trim=new CheckBox{Text="Ignorar margens transparentes",AutoSize=true,Checked=settings.trimTransparent};
        var position=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Width=260};
        position.Items.AddRange(new object[]{"Superior esquerdo","Superior centro","Superior direito",
          "Meio esquerdo","Centro","Meio direito","Inferior esquerdo","Inferior centro","Inferior direito"});
        position.SelectedIndex=settings.position;
        var state=Caption(ImageInfo());
        var save=new Button{Text="Salvar",DialogResult=DialogResult.OK,Width=120,Height=32};
        var cancel=new Button{Text="Cancelar",DialogResult=DialogResult.Cancel,Width=120,Height=32};
        var actions=new FlowLayoutPanel{Width=266,Height=42,WrapContents=false};
        actions.Controls.Add(save);actions.Controls.Add(cancel);
        foreach(Control c in new Control[]{choose,remove,state,active,opacityLabel,opacity,sizeLabel,size,trim,Caption("Posi\u00e7\u00e3o"),position,actions})content.Controls.Add(c);
        dialog.Controls.Add(content);dialog.AcceptButton=save;dialog.CancelButton=cancel;
        choose.Click+=delegate{
          using(var picker=new OpenFileDialog{Filter="Imagens PNG/JPEG|*.png;*.jpg;*.jpeg",CheckFileExists=true,Multiselect=false}){
            if(picker.ShowDialog(dialog)!=DialogResult.OK)return;
            try{
              if(new FileInfo(picker.FileName).Length>MaxImage)throw new InvalidDataException("Imagem de at\u00e9 12 MB.");
              var bytes=File.ReadAllBytes(picker.FileName);var image=Decode(bytes);
              SetBitmap(image);settings.image=Convert.ToBase64String(bytes);state.Text=ImageInfo();failed=false;Render();
            }catch{MessageBox.Show(dialog,"Imagem inv\u00e1lida. Use PNG/JPEG, at\u00e9 12 MB, 8192 px por lado e 16 Mi pixels.","Marca d'\u00e1gua");}
          }
        };
        remove.Click+=delegate{SetBitmap(null);settings.image="";active.Checked=false;settings.enabled=false;state.Text=ImageInfo();Render();};
        active.CheckedChanged+=delegate{settings.enabled=active.Checked;failed=false;Render();};
        opacity.ValueChanged+=delegate{settings.opacity=opacity.Value;opacityLabel.Text="Opacidade: "+opacity.Value+"%";Render();};
        size.ValueChanged+=delegate{settings.scale=size.Value;sizeLabel.Text="Tamanho: "+size.Value+"%";Render();};
        trim.CheckedChanged+=delegate{settings.trimTransparent=trim.Checked;failed=false;Render();};
        position.SelectedIndexChanged+=delegate{settings.position=position.SelectedIndex;Render();};
        if(dialog.ShowDialog(parent)==DialogResult.OK&&!disposed){
          if(bitmap==null)settings.enabled=false;
          try{Save();saved=true;}catch{MessageBox.Show("N\u00e3o foi poss\u00edvel salvar. Configura\u00e7\u00e3o anterior preservada.","Marca d'\u00e1gua");}
        }
      }
    }finally{
      if(!saved){settings=old;SetBitmap(oldBitmap);}
      editing=false;Render();
    }
  }
  public void Dispose(){disposed=true;ownerVisible=false;CloseOverlay();SetBitmap(null);}
  // Synthetic desktop only: verify an actual transparent native window, not just
  // a string or placement calculation. No production profile or network.
  public static void VisualFixture(Form host){
    string root=Path.Combine(Path.GetTempPath(),"h2-watermark-ui-"+Guid.NewGuid().ToString("N"));
    Rectangle original=host.Bounds;
    try{
      using(var mark=new H2Watermark(host.Handle,1,144,root)){
        byte[] bytes;
        using(var image=new Bitmap(64,32))using(var graphics=Graphics.FromImage(image))using(var stream=new MemoryStream()){
          graphics.Clear(Color.Transparent);graphics.FillRectangle(Brushes.Gold,8,8,48,16);
          image.Save(stream,System.Drawing.Imaging.ImageFormat.Png);bytes=stream.ToArray();
        }
        mark.bitmap=Decode(bytes);mark.settings.enabled=true;mark.settings.opacity=42;mark.settings.scale=30;
        Rect h;
        if(!GetWindowRect(host.Handle,out h))throw new Exception("watermark_fixture_owner");
        Rectangle frame=Rectangle.FromLTRB(h.L,h.T,h.R,h.B);
        Rectangle area=Screen.FromHandle(host.Handle).WorkingArea;
        mark.Follow(frame,area);Application.DoEvents();
        if(mark.failed||mark.overlay==null||!mark.overlay.IsVisible||mark.picture.Opacity!=0.42)
          throw new Exception("watermark_overlay_visible");
        int mask=ClickThrough|NoActivate|ToolWindow|Layered;
        if((GetStyle(mark.overlayHandle,-20)&mask)!=mask||mark.overlay.Topmost)
          throw new Exception("watermark_overlay_styles");
        mark.settings.trimTransparent=false;mark.settings.position=0;mark.settings.opacity=76;mark.Follow(frame,area);Application.DoEvents();
        Rect actual;
        if(!GetWindowRect(mark.overlayHandle,out actual)||
          Rectangle.FromLTRB(actual.L,actual.T,actual.R,actual.B)!=Placement(frame,144,0,30,64,32)||
          mark.picture.Opacity!=0.76)throw new Exception("watermark_overlay_position_opacity");
        mark.settings.scale=100;mark.settings.trimTransparent=true;mark.Follow(frame,area);Application.DoEvents();
        var shown=mark.picture.Source as WpfImages.BitmapSource;
        if(shown==null||shown.PixelWidth!=48||shown.PixelHeight!=16||
           WpfMedia.RenderOptions.GetBitmapScalingMode(mark.picture)!=WpfMedia.BitmapScalingMode.HighQuality||
           !GetWindowRect(mark.overlayHandle,out actual)||
           Rectangle.FromLTRB(actual.L,actual.T,actual.R,actual.B)!=Placement(frame,144,0,100,48,16))
          throw new Exception("watermark_overlay_large_crisp");
        mark.Suspend();Application.DoEvents();
        if(mark.overlay.IsVisible)throw new Exception("watermark_suspend");
        mark.Follow(frame,area);Application.DoEvents();
        if(!mark.overlay.IsVisible)throw new Exception("watermark_restore");
        mark.settings.opacity=0;mark.Follow(frame,area);Application.DoEvents();
        if(mark.overlay.IsVisible)throw new Exception("watermark_zero_opacity");
        mark.settings.opacity=42;mark.Follow(frame,area);Application.DoEvents();
        mark.settings.enabled=false;mark.Follow(frame,area);Application.DoEvents();
        if(mark.overlay.IsVisible||host.Bounds!=original)throw new Exception("watermark_disable_preserves_owner");
      }
      Console.WriteLine("H2ADS: native watermark window, transparency flags, opacity, position, hide/restore and owner geometry passed");
    }finally{if(Directory.Exists(root))Directory.Delete(root,true);}
  }
  public static void SelfTest(){
    var frame=new Rectangle(100,50,440,900);
    var a=Placement(frame,256,0,30,200,100);var b=Placement(frame,256,8,30,200,100);
    if(a.IsEmpty||b.IsEmpty||a.Left!=128||a.Top!=314||b.Right!=512||b.Bottom!=880||a.Size!=b.Size)
      throw new Exception("watermark_geometry");
    if(!Placement(frame,256,9,30,200,100).IsEmpty||!Placement(frame,256,0,101,200,100).IsEmpty)
      throw new Exception("watermark_bounds");
    var full=Placement(frame,256,4,100,200,100);
    if(full.Width!=frame.Width-56||full.Height!=full.Width/2||full.Width<=a.Width)
      throw new Exception("watermark_full_size");
    if(!AllowedDimensions(8192,2048)||!AllowedDimensions(4096,4096)||AllowedDimensions(8193,100)||AllowedDimensions(8192,8192))
      throw new Exception("watermark_image_limits");
    using(var large=new Bitmap(4096,1024))using(var g=Graphics.FromImage(large))using(var ms=new MemoryStream()){
      g.Clear(Color.Transparent);g.FillRectangle(Brushes.Gold,512,256,3072,512);
      large.Save(ms,System.Drawing.Imaging.ImageFormat.Png);
      var source=Decode(ms.ToArray());var crop=TrimTransparent(source);
      if(source.PixelWidth!=4096||source.PixelHeight!=1024||crop.PixelWidth!=3072||crop.PixelHeight!=512)
        throw new Exception("watermark_high_resolution_crop");
      var box=Placement(frame,256,4,100,crop.PixelWidth,crop.PixelHeight);
      if(box.Width!=frame.Width-56||box.Height!=(int)(box.Width/6.0))
        throw new Exception("watermark_preserve_proportion");
    }
    Console.WriteLine("H2ADS: large PNG, transparent margin trim, full-size and original proportions passed");
    byte[] bytes;
    using(var image=new Bitmap(16,8))using(var stream=new MemoryStream()){
      image.Save(stream,System.Drawing.Imaging.ImageFormat.Png);bytes=stream.ToArray();
      if(Decode(bytes).PixelWidth!=16)throw new Exception("watermark_png");
    }
    bool rejected=false;try{Decode(new byte[8]);}catch{rejected=true;}
    if(!rejected)throw new Exception("watermark_invalid_image");
    string root=Path.Combine(Path.GetTempPath(),"h2-watermark-test-"+Guid.NewGuid().ToString("N"));
    try{
      using(var one=new H2Watermark(IntPtr.Zero,1,256,root)){
        if(one.settings.enabled||one.bitmap!=null)throw new Exception("watermark_default_disabled");
        one.settings.image=Convert.ToBase64String(bytes);one.settings.enabled=true;one.settings.opacity=17;one.settings.scale=100;one.settings.trimTransparent=true;one.settings.position=8;one.Save();
      }
      using(var one=new H2Watermark(IntPtr.Zero,1,256,root))
      using(var two=new H2Watermark(IntPtr.Zero,2,256,root)){
        if(!one.settings.enabled||one.settings.opacity!=17||one.settings.scale!=100||!one.settings.trimTransparent||one.bitmap==null||
           one.settings.position!=8||two.settings.enabled||two.bitmap!=null)throw new Exception("watermark_persistence_isolation");
        one.settings.enabled=false;one.Save();
      }
      using(var one=new H2Watermark(IntPtr.Zero,1,256,root)){
        if(one.settings.enabled||one.bitmap==null)throw new Exception("watermark_disable_keeps_logo");
      }
    }finally{if(Directory.Exists(root))Directory.Delete(root,true);}
    Console.WriteLine("H2ADS: watermark geometry, invalid image rejection, local persistence and isolation passed");
  }
}
'@ -ReferencedAssemblies $visualRefs
  if ($LinksSidebarSelfTest) { [H2LinksSidebar]::SelfTest(); [H2Watermark]::SelfTest(); Write-Output "H2ADS: sidebar and watermark geometry validated"; exit 0 }
  [H2LinksSidebar]::Run($LinksFrameHandle,$LinksFramePid,$InstanceId,$LinksContentTop)
  exit 0
}

# Native WinForms smartphone appearance around the REAL Chrome window.

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Automation;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Web.Script.Serialization;
public static class H2PhoneWindowNative {
  public delegate bool EnumWindowsDelegate(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsDelegate callback, IntPtr param);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hwnd, StringBuilder text, int capacity);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rectangle rect);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out Rectangle rect);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hwnd,int x,int y,int w,int h,bool repaint);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr GetParent(IntPtr child);
  [DllImport("user32.dll", EntryPoint="GetWindowLongPtrW", SetLastError=true)] public static extern IntPtr GetWindowLongPtr(IntPtr hwnd,int index);
  [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW", SetLastError=true)] public static extern IntPtr SetWindowLongPtr(IntPtr hwnd,int index,IntPtr value);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd,int command);
  [DllImport("user32.dll", SetLastError=true)] public static extern IntPtr SendMessageTimeout(
    IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam, uint flags, uint timeoutMs, out IntPtr result);
  // Winuser.h: APPCOMMAND_BROWSER_REFRESH = 3; 15 is LAUNCH_MAIL and
  // incorrectly opens Outlook. Keep the symbolic name to prevent regression.
  private const int APPCOMMAND_BROWSER_REFRESH = 3;
  // Capture the selected tab's UIA RuntimeId, not its URL or page title.
  // This distinguishes two open tabs showing the same website.
  public static string SelectedChromeTabIdentity(IntPtr chrome) {
    if(chrome==IntPtr.Zero || !IsWindowVisible(chrome) || IsIconic(chrome))return null;
    try {
      var root=AutomationElement.FromHandle(chrome);
      if(root==null)return null;
      var condition=new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.TabItem);
      var tabs=root.FindAll(TreeScope.Descendants,condition);
      string selected=null;
      for(int i=0;i<tabs.Count;i++) {
        object pattern;
        if(!tabs[i].TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern))continue;
        if(!((SelectionItemPattern)pattern).Current.IsSelected)continue;
        int[] id=tabs[i].GetRuntimeId();
        if(id==null || id.Length==0 || selected!=null)return null;
        selected=string.Join(".",id);
      }
      return selected;
    } catch { return null; }
  }
  public static bool RefreshBrowserPage(IntPtr chrome) {
    if (chrome==IntPtr.Zero || !IsWindowVisible(chrome) || IsIconic(chrome)) return false;
    // WM_APPCOMMAND browser refresh. Never activate another app, synthesize
    // keyboard keys, modify browser settings, or steal Chrome input focus.
    IntPtr result;
    return SendMessageTimeout(chrome, 0x0319, chrome, new IntPtr(APPCOMMAND_BROWSER_REFRESH << 16),
      0x0002, 1000, out result) != IntPtr.Zero;
  }
  [DllImport("user32.dll")] public static extern bool ReleaseCapture();
  [DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr SendMessage(IntPtr hwnd,int message,IntPtr wParam,IntPtr lParam);
  public const int WM_NCLBUTTONDOWN=0x00A1;
  public const int HTCAPTION=2;
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern int SetWindowRgn(IntPtr hwnd,IntPtr region,bool redraw);
  [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);
  // Keep Chrome as the REAL top-level HWND so Chromium receives WM_ACTIVATE
  // and routes keyboard input to its omnibox and editable webpage controls.
  // The phone is an OWNED overlay (above Chrome), with a transparent screen hole.
  // No SetParent, thread input injection, browser engine or profile changes.
  private static readonly Dictionary<IntPtr,long> ChromeOriginalStyles = new Dictionary<IntPtr,long>();
  public static bool HostChrome(IntPtr chrome,IntPtr frame) {
    if(chrome==IntPtr.Zero || frame==IntPtr.Zero || GetParent(chrome)==frame)return false;
    long style=GetWindowLongPtr(chrome,GWL_STYLE).ToInt64();
    if((style & WS_CHILD)!=0)return false;
    long borderless=(style & ~(WS_CHILD|WS_CAPTION|WS_THICKFRAME|WS_SYSMENU|WS_MINIMIZEBOX|WS_MAXIMIZEBOX)) | WS_POPUP;
    SetWindowLongPtr(chrome,GWL_STYLE,new IntPtr(borderless));
    // GWLP_HWNDPARENT on a top-level popup sets its OWNER, not its parent.
    // The PHONE is owned by Chrome: if the optional phone exits, Chrome
    // survives. An owned phone stays above Chrome without taking its focus.
    SetWindowLongPtr(frame,GWLP_HWNDPARENT,chrome);
    if(GetWindowLongPtr(frame,GWLP_HWNDPARENT)!=chrome) {
      SetWindowLongPtr(chrome,GWL_STYLE,new IntPtr(style));
      return false;
    }
    ChromeOriginalStyles[chrome]=style;
    return true;
  }
  public static bool FitHostedChrome(IntPtr chrome,IntPtr frame,int insetX,int insetTop,int insetBottom) {
    if(chrome==IntPtr.Zero || frame==IntPtr.Zero || GetWindowLongPtr(frame,GWLP_HWNDPARENT)!=chrome)return false;
    // Both windows stay in the same physical desktop coordinates. Do not
    // reparent cross-process Chromium or mutate its internal keyboard focus.
    Rectangle frameRect,chromeRect;
    if(!GetWindowRect(frame,out frameRect) || !GetWindowRect(chrome,out chromeRect))return false;
    int screenX=frameRect.Left+insetX,screenY=frameRect.Top+insetTop;
    int screenW=frameRect.Right-frameRect.Left-2*insetX;
    int screenH=frameRect.Bottom-frameRect.Top-insetTop-insetBottom;
    if(screenW<120 || screenH<160)return false;
    // The timer must NEVER send a Win32 frame reset while the user types.
    if(chromeRect.Left==screenX && chromeRect.Top==screenY &&
       chromeRect.Right-chromeRect.Left==screenW &&
       chromeRect.Bottom-chromeRect.Top==screenH)return true;
    return SetWindowPos(chrome,IntPtr.Zero,screenX,screenY,screenW,screenH,
      SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOOWNERZORDER|SWP_NOSENDCHANGING);
  }
  public static void SetPhoneGroup(IntPtr chrome,IntPtr frame,int chromeX,int chromeY,int chromeW,int chromeH,int frameX,int frameY,int frameW,int frameH) {
    if(chrome==IntPtr.Zero || frame==IntPtr.Zero)return;
    MoveWindow(frame,frameX,frameY,frameW,frameH,true);
    FitHostedChrome(chrome,frame,chromeX,chromeY,Math.Max(0,frameH-chromeY-chromeH));
  }
  public static void DetachChromeVisual(IntPtr chrome,IntPtr frame) {
    if(chrome==IntPtr.Zero)return;
    if(frame!=IntPtr.Zero && GetWindowLongPtr(frame,GWLP_HWNDPARENT)==chrome)
      SetWindowLongPtr(frame,GWLP_HWNDPARENT,IntPtr.Zero);
    long original;
    if(ChromeOriginalStyles.TryGetValue(chrome,out original)) {
      SetWindowLongPtr(chrome,GWL_STYLE,new IntPtr(original));
      SetWindowPos(chrome,IntPtr.Zero,0,0,0,0,
        SWP_NOACTIVATE|SWP_NOZORDER|SWP_NOMOVE|SWP_NOSIZE|SWP_FRAMECHANGED);
      ChromeOriginalStyles.Remove(chrome);
    }
  }
  public static bool RoundChromeWindow(IntPtr hwnd,int w,int h) {
    if(hwnd==IntPtr.Zero || w<120 || h<160 || IsZoomed(hwnd)) return false;
    // IMPORTANT: The Chrome process and PowerShell can use DIFFERENT DPI units.
    // A Win32 region sized from this companion truncated Chrome at 175% scaling.
    // Remove any old hard clip; DWM draws corners without hiding browser pixels.
    SetWindowRgn(hwnd,IntPtr.Zero,true);
    try {
      int preference=2; // DWMWCP_ROUND: ask Windows 11 for native corners.
      return DwmSetWindowAttribute(hwnd,33,ref preference,4)==0;
    } catch {
      // Older Windows: keep Chrome rectangular and FULLY visible.
      return false;
    }
  }
  public static void RestoreChromeWindow(IntPtr hwnd) {
    if(hwnd==IntPtr.Zero)return;
    SetWindowRgn(hwnd,IntPtr.Zero,true);
    try {int preference=0;DwmSetWindowAttribute(hwnd,33,ref preference,4);}catch{}
  }
  [StructLayout(LayoutKind.Sequential)] public struct Rectangle {
    public int Left, Top, Right, Bottom;
  }
  public static IntPtr FindChromeWindow(int browserPid) {
    IntPtr found=IntPtr.Zero;
    EnumWindows((hwnd,param) => {
      if(!IsWindowVisible(hwnd))return true;
      uint pid;
      GetWindowThreadProcessId(hwnd,out pid);
      if(pid!=(uint)browserPid)return true;
      var name=new StringBuilder(128);
      GetClassName(hwnd,name,name.Capacity);
      if(!name.ToString().StartsWith("Chrome_WidgetWin_"))return true;
      found=hwnd; return false;
    },IntPtr.Zero);
    return found;
  }
  public const uint SWP_NOACTIVATE=0x0010;
  public const uint SWP_NOZORDER=0x0004;
  public const uint SWP_NOMOVE=0x0002;
  public const uint SWP_NOSIZE=0x0001;
  public const uint SWP_NOOWNERZORDER=0x0200;
  public const uint SWP_NOSENDCHANGING=0x0400;
  public const uint SWP_FRAMECHANGED=0x0020;
  public const int GWL_STYLE=-16;
  public const int GWLP_HWNDPARENT=-8;
  public const long WS_CHILD=0x40000000L;
  public const long WS_POPUP=0x80000000L;
  public const long WS_CAPTION=0x00C00000L;
  public const long WS_THICKFRAME=0x00040000L;
  public const long WS_SYSMENU=0x00080000L;
  public const long WS_MINIMIZEBOX=0x00020000L;
  public const long WS_MAXIMIZEBOX=0x00010000L;
}
// The native status is animated only when its visible values change.
// Default WinForms Panel paints directly to screen and visibly flickers when
// the PowerShell timer invalidates it repeatedly. Draw into a back buffer.
public sealed class H2PhoneStatusPanel : System.Windows.Forms.Panel {
  public H2PhoneStatusPanel() {
    SetStyle(System.Windows.Forms.ControlStyles.AllPaintingInWmPaint |
      System.Windows.Forms.ControlStyles.UserPaint |
      System.Windows.Forms.ControlStyles.OptimizedDoubleBuffer |
      System.Windows.Forms.ControlStyles.ResizeRedraw, true);
    DoubleBuffered=true;
  }
}
// WinForms native phone chassis. Its screen cutout exposes the real Chrome window.
public sealed class H2PhoneDisplayForm : System.Windows.Forms.Form {
public int CustomerBand{get;set;}
public static int CardSpace(int free){return free<40?0:Math.Min(112,free);}
public H2PhoneDisplayForm() {
DoubleBuffered=true;
SetStyle(System.Windows.Forms.ControlStyles.UserPaint |
System.Windows.Forms.ControlStyles.AllPaintingInWmPaint |
System.Windows.Forms.ControlStyles.OptimizedDoubleBuffer |
System.Windows.Forms.ControlStyles.ResizeRedraw,true);
}
// from the real top-level Chrome browser.
protected override bool ShowWithoutActivation { get { return true; } }
protected override System.Windows.Forms.CreateParams CreateParams {
get {
var props=base.CreateParams;
props.ExStyle |= 0x00000080; // TOOLWINDOW only; never WS_EX_NOACTIVATE
return props;
}
}
private static System.Drawing.Drawing2D.GraphicsPath Rounded(float x,float y,float w,float h,float radius) {
float d=radius*2f;
var p=new System.Drawing.Drawing2D.GraphicsPath();
p.AddArc(x,y,d,d,180f,90f);
p.AddArc(x+w-d,y,d,d,270f,90f);
p.AddArc(x+w-d,y+h-d,d,d,0f,90f);
p.AddArc(x,y+h-d,d,d,90f,90f);
p.CloseFigure();
return p;
}
protected override void OnResize(System.EventArgs e) {
base.OnResize(e);
if(Width<120 || Height<200)return;
using(var outline=Rounded(0,0,Width-1,Height-1,46f)) {
// A real Win32 hole, not an invisible control over Chrome. Clicks and
// typing in the screen go directly to the top-level Chrome window.
outline.FillMode=System.Drawing.Drawing2D.FillMode.Alternate;
outline.AddRectangle(new System.Drawing.RectangleF(20f,144f+CustomerBand,Width-40f,Height-206f-CustomerBand));
var old=Region;
Region=new System.Drawing.Region(outline);
if(old!=null)old.Dispose();
}
Invalidate();
}
protected override void OnPaint(System.Windows.Forms.PaintEventArgs e) {
base.OnPaint(e);
if(Width<120 || Height<200)return;
var g=e.Graphics;
g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
float w=ClientSize.Width,h=ClientSize.Height;
// The browser's pixels are never painted over or masked by this form.
using(var body=Rounded(0.7f,0.7f,w-1.4f,h-1.4f,45f))
using(var metal=new System.Drawing.Drawing2D.LinearGradientBrush(
new System.Drawing.RectangleF(0,0,w,h),
System.Drawing.Color.FromArgb(28,32,39),
System.Drawing.Color.FromArgb(3,4,7),0f)) {
g.FillPath(metal,body);
}
using(var rim=Rounded(2f,2f,w-4f,h-4f,43f))
using(var edge=new System.Drawing.Pen(System.Drawing.Color.FromArgb(112,119,132),2.8f)) {
g.DrawPath(edge,rim);
}
using(var lip=Rounded(6f,6f,w-12f,h-12f,40f))
using(var lipInk=new System.Drawing.Pen(System.Drawing.Color.FromArgb(17,20,25),3.4f)) {
g.DrawPath(lipInk,lip);
}
using(var glass=Rounded(5f,5f,w-10f,h-10f,41f))
using(var dark=new System.Drawing.Drawing2D.LinearGradientBrush(
new System.Drawing.RectangleF(5,5,w-10,h-10),
System.Drawing.Color.FromArgb(5,6,9),
System.Drawing.Color.FromArgb(1,2,4),90f)) {
g.FillPath(dark,glass);
}
using(var inside=Rounded(8f,8f,w-16f,h-16f,38f))
using(var shine=new System.Drawing.Pen(System.Drawing.Color.FromArgb(78,82,92),1f)) {
g.DrawPath(shine,inside);
}
// Internal screen recess exactly aligned with the real Chrome HWND.
// The status bar and Chrome remain inside this phone-safe rounded area.
using(var screen=Rounded(20f,144f+CustomerBand,w-40f,h-206f-CustomerBand,28f))
using(var back=new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(1,5,12)))
using(var outline=new System.Drawing.Pen(System.Drawing.Color.FromArgb(91,97,109),1.8f)) {
g.FillPath(back,screen);
g.DrawPath(outline,screen);
}
using(var side=new System.Drawing.Pen(System.Drawing.Color.FromArgb(31,34,40),1f)) {
g.DrawLine(side,9f,135f,9f,h-141f);
g.DrawLine(side,w-9f,141f,w-9f,h-151f);
}
using(var shadow=new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(28,37,58)))
using(var hardware=new System.Drawing.SolidBrush(System.Drawing.Color.FromArgb(70,74,84))) {
g.FillRectangle(shadow,w-9f,173f,5f,82f);
g.FillRectangle(hardware,w-7f,178f,2.5f,72f);
g.FillRectangle(shadow,w-9f,289f,5f,61f);
g.FillRectangle(hardware,w-7f,294f,2.5f,51f);
}
}
}
public sealed class H2CustomerCard:Panel{
public sealed class Data{public bool unchanged{get;set;}public string revision{get;set;}public string name{get;set;}public int? code{get;set;}public bool? hasRegisteredCpf{get;set;}public string photoBase64{get;set;}}
readonly HttpClient http;
readonly int instance;
readonly Timer pulse=new Timer{Interval=1000};
readonly Button cpfButton=new Button();
readonly Font cpfFont=new Font("Segoe UI",11,FontStyle.Bold);
readonly Font cpfCompactFont=new Font("Segoe UI",9,FontStyle.Bold);
readonly ToolTip cpfHelp=new ToolTip();
bool? hasRegisteredCpf;
bool cpfStatusHidden;
string client="",revision="";
int? code;
Bitmap photo;
bool busy;
int epoch;
DateTime next=DateTime.MinValue;
public H2CustomerCard(HttpClient h,int id){
http=h;instance=id;BackColor=Color.FromArgb(0,0,2);DoubleBuffered=true;TabStop=false;
SetStyle(ControlStyles.Selectable,false);
cpfButton.FlatStyle=FlatStyle.Flat;cpfButton.FlatAppearance.BorderColor=Color.FromArgb(173,23,23);cpfButton.FlatAppearance.BorderSize=1;
cpfButton.FlatAppearance.MouseOverBackColor=Color.FromArgb(130,8,8);cpfButton.FlatAppearance.MouseDownBackColor=Color.FromArgb(82,0,0);
cpfButton.UseVisualStyleBackColor=false;cpfButton.BackColor=Color.FromArgb(121,6,6);cpfButton.ForeColor=Color.White;cpfButton.Font=cpfFont;
cpfButton.TextAlign=ContentAlignment.MiddleCenter;cpfButton.Margin=new Padding(0);cpfButton.Padding=new Padding(0);cpfButton.Cursor=Cursors.Hand;cpfButton.Visible=false;
cpfButton.Click+=delegate{cpfStatusHidden=!cpfStatusHidden;UpdateCpfButton();Invalidate();};
cpfHelp.SetToolTip(cpfButton,"Clique para ocultar ou exibir a indicacao. Para editar ou remover o CPF oficial, use ADM > Clientes. Nenhum digito do CPF e recebido pela instancia.");
Controls.Add(cpfButton);
pulse.Tick+=delegate{if(Visible&&Parent!=null&&DateTime.UtcNow>=next)RefreshCard();};pulse.Start();
}
public static H2CustomerCard Create(int id){
string u=Environment.GetEnvironmentVariable("H2ADS_PANEL_URL"),k=Environment.GetEnvironmentVariable("H2ADS_WORKER_KEY"),t=Environment.GetEnvironmentVariable("H2ADS_WORKER_TOKEN");
Uri uri;
if(id<1||String.IsNullOrWhiteSpace(u)||String.IsNullOrEmpty(k)||String.IsNullOrEmpty(t)||!Uri.TryCreate(u.TrimEnd('/')+"/",UriKind.Absolute,out uri)||uri.Scheme!="https"||uri.UserInfo!=""||uri.Query!=""||uri.Fragment!="")return null;
var http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false}){BaseAddress=uri,Timeout=TimeSpan.FromSeconds(8)};
try{http.DefaultRequestHeaders.Authorization=new AuthenticationHeaderValue("Bearer",t);http.DefaultRequestHeaders.Add("X-H2ADS-Worker-Key",k);return new H2CustomerCard(http,id);}catch{http.Dispose();return null;}
}
void UpdateCpfButton(){
if(cpfButton==null)return;
cpfButton.Visible=hasRegisteredCpf.HasValue&&client.Length>0&&Width>=285&&Height>=96;
if(!cpfButton.Visible)return;
// Reserve the lower left of the existing customer band for the registration number.
int cardWidth=Math.Min(218,Math.Max(136,Width-174));
int cardHeight=Math.Min(44,Height-58);
cpfButton.Bounds=new Rectangle(Width-cardWidth-10,Height-cardHeight-8,cardWidth,cardHeight);
cpfButton.Font=cardWidth>=172?cpfFont:cpfCompactFont;
cpfButton.Text=cpfStatusHidden?"CPF oculto":(hasRegisteredCpf.Value?"CPF  ***.***.***-**":"CPF nao cadastrado");
cpfButton.AccessibleName=cpfStatusHidden?"Exibir status do CPF":"Ocultar status do CPF";
cpfButton.AccessibleDescription="Indicacao do cadastro oficial, sem acesso aos digitos. Edicao somente no ADM.";
}
protected override void OnSizeChanged(EventArgs e){base.OnSizeChanged(e);UpdateCpfButton();}
void Clear(){client="";code=null;revision="";hasRegisteredCpf=null;UpdateCpfButton();if(photo!=null){photo.Dispose();photo=null;}Invalidate();}
protected override void OnVisibleChanged(EventArgs e){base.OnVisibleChanged(e);if(!Visible){epoch++;Clear();next=DateTime.MinValue;}}
public async void RefreshCard(){
if(busy||IsDisposed||!Visible||Parent==null)return;
busy=true;int generation=epoch;next=DateTime.UtcNow.AddSeconds(90+instance%30);
try{
using(var res=await http.GetAsync("api/h2ads/worker/customer-card/"+instance+"?known="+Uri.EscapeDataString(revision))){
res.EnsureSuccessStatusCode();var body=await res.Content.ReadAsStringAsync();
if(IsDisposed||!Visible||generation!=epoch)return;
if(body.Length>40000)throw new InvalidOperationException();
var d=new JavaScriptSerializer{MaxJsonLength=40000}.Deserialize<Data>(body);
if(d!=null&&d.unchanged&&revision.Length==64)return;
Clear();if(d==null||String.IsNullOrWhiteSpace(d.name)||d.name.Length>128)return;
client=d.name;code=d.code;hasRegisteredCpf=d.hasRegisteredCpf;revision=d.revision??"";UpdateCpfButton();
if(!String.IsNullOrEmpty(d.photoBase64)){
using(var stream=new System.IO.MemoryStream(Convert.FromBase64String(d.photoBase64)))
using(var img=Image.FromStream(stream,true,true)){
if(img.Width!=128||img.Height!=128)throw new InvalidOperationException();
photo=new Bitmap(img);
}}
Invalidate();
}
}catch{if(!IsDisposed&&generation==epoch)Clear();}finally{busy=false;}
}
static GraphicsPath Round(Rectangle r,int d){
var p=new GraphicsPath();d=Math.Min(d,Math.Min(r.Width,r.Height));
for(int i=0;i<4;i++)p.AddArc(i==0||i==3?r.Left:r.Right-d,i<2?r.Top:r.Bottom-d,d,d,180+90*i,90);
p.CloseFigure();return p;
}
protected override void OnPaint(PaintEventArgs e){
base.OnPaint(e);var g=e.Graphics;int w=Width,h=Height;if(w<100||h<28)return;
g.SmoothingMode=SmoothingMode.AntiAlias;bool full=h>=80;
int d=Math.Min(78,h-12),x=d+24,tw=w-x-12;
var circle=new Rectangle(10,(h-d)/2,d,d);var blue=Color.FromArgb(75,216,245);
var f=TextFormatFlags.NoPadding|TextFormatFlags.NoPrefix;
using(var shape=Round(new Rectangle(1,1,w-3,h-3),22))
using(var fill=new LinearGradientBrush(ClientRectangle,Color.FromArgb(8,27,42),Color.FromArgb(4,12,23),35f))
using(var pen=new Pen(blue,1.4f))
using(var wave=new Pen(Color.FromArgb(65,8,180,230),4f))
using(var ink=new SolidBrush(Color.FromArgb(22,51,71)))
using(var tag=new Font("Segoe UI",8,FontStyle.Bold))
using(var name=new Font("Segoe UI",full?(tw>220?14:12):(h>=54?11:9),FontStyle.Bold))
using(var num=new Font("Segoe UI",full?12:9,FontStyle.Bold))
using(var clip=new GraphicsPath()){
g.FillPath(fill,shape);var old=g.Save();g.SetClip(shape);
g.DrawArc(wave,-w/4,-h*2,w*2,h*3,15,75);g.DrawArc(pen,-w/5,-h*2,w*2,h*3,18,65);g.Restore(old);g.DrawPath(pen,shape);
g.FillEllipse(ink,circle);
if(photo!=null){clip.AddEllipse(circle);old=g.Save();g.SetClip(clip);g.DrawImage(photo,circle);g.Restore(old);}
else{var a=client.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);var s=a.Length==0?"?":a[0].Substring(0,1)+(a.Length>1?a[a.Length-1].Substring(0,1):"");TextRenderer.DrawText(g,s.ToUpperInvariant(),num,circle,blue,f|TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);}
g.DrawEllipse(pen,circle);g.DrawLine(pen,x-7,8,x-7,h-8);
string title=client.Length==0?"Sem cliente vinculado":client.ToUpperInvariant(),id=code.HasValue?"#"+code.Value:"";
if(full){
using(var pill=Round(new Rectangle(x,8,78,18),10))g.FillPath(ink,pill);
TextRenderer.DrawText(g,"CLIENTE",tag,new Rectangle(x,8,78,18),blue,f|TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
if(tw>155)TextRenderer.DrawText(g,"H2ADS",tag,new Rectangle(w-65,8,53,18),blue,f|TextFormatFlags.Right);
int nameHeight=cpfButton.Visible?Math.Max(16,cpfButton.Top-32):h-51;
int idWidth=cpfButton.Visible?Math.Max(0,cpfButton.Left-x-5):tw;
TextRenderer.DrawText(g,title,name,new Rectangle(x,29,tw,nameHeight),Color.White,f|TextFormatFlags.WordBreak|TextFormatFlags.EndEllipsis);
TextRenderer.DrawText(g,id,idWidth<78?tag:num,new Rectangle(x,h-22,idWidth,20),blue,f|TextFormatFlags.SingleLine|TextFormatFlags.EndEllipsis);
}else{
TextRenderer.DrawText(g,title,name,new Rectangle(x,4,tw,h-22),Color.White,f|TextFormatFlags.EndEllipsis|TextFormatFlags.SingleLine);
TextRenderer.DrawText(g,id,tag,new Rectangle(x,h-18,tw,15),blue,f);
}
}}
protected override void Dispose(bool d){if(d&&!IsDisposed){pulse.Stop();pulse.Dispose();http.Dispose();cpfHelp.Dispose();cpfButton.Dispose();cpfFont.Dispose();cpfCompactFont.Dispose();if(photo!=null){photo.Dispose();photo=null;}}base.Dispose(d);}
}
'@ -ReferencedAssemblies "System.dll","System.Core.dll","System.Drawing","System.Windows.Forms","UIAutomationClient","UIAutomationTypes","System.Net.Http.dll","System.Web.Extensions.dll"



function RGB([int]$r,[int]$g,[int]$b) { [System.Drawing.Color]::FromArgb($r,$g,$b) }
function Set-RoundedPanelRegion($control,[int]$radius) {
 $diameter=$radius*2
 $path=New-Object System.Drawing.Drawing2D.GraphicsPath
 $path.AddArc(0,0,$diameter,$diameter,180,90)
 $path.AddArc(($control.Width-$diameter),0,$diameter,$diameter,270,90)
 $path.AddArc(($control.Width-$diameter),($control.Height-$diameter),$diameter,$diameter,0,90)
 $path.AddArc(0,($control.Height-$diameter),$diameter,$diameter,90,90)
 $path.CloseFigure()
 $old=$control.Region
 $control.Region=New-Object System.Drawing.Region($path)
 if($old -ne $null){$old.Dispose()}
 $path.Dispose()
}
try { [H2PhoneWindowNative]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null } catch {}
if($VisualSelfTest) {
 $preview=New-Object H2PhoneDisplayForm
 $bitmap=New-Object System.Drawing.Bitmap -ArgumentList 428,915
 try {
  $preview.Size=New-Object System.Drawing.Size -ArgumentList 428,915
  $preview.CreateControl()
  $preview.DrawToBitmap($bitmap,(New-Object System.Drawing.Rectangle -ArgumentList 0,0,428,915))
  if($bitmap.Width -ne 428 -or $bitmap.Height -ne 915){throw "Phone geometry invalid"}
  $preview.CustomerBand=112;$preview.Height=1027
  if(-not $preview.Region.IsVisible(60,90) -or $preview.Region.IsVisible(60,260)){throw "Customer band overlaps Chrome"}
  Write-Output "H2ADS: smartphone body painted in Windows PowerShell 5.1"
 } finally { $bitmap.Dispose();$preview.Dispose() }
 exit 0
}
$chrome=[IntPtr]::Zero
$deadline=[DateTime]::UtcNow.AddSeconds(22)
while($chrome -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline) {
 if(-not (Get-Process -Id $BrowserPid -ErrorAction SilentlyContinue)){exit 0}
 $chrome=[H2PhoneWindowNative]::FindChromeWindow($BrowserPid)
 if($chrome -eq [IntPtr]::Zero){Start-Sleep -Milliseconds 200}
}
if($chrome -eq [IntPtr]::Zero){exit 0}
$rect=New-Object H2PhoneWindowNative+Rectangle
if(-not [H2PhoneWindowNative]::GetWindowRect($chrome,[ref]$rect)){exit 0}
$desktop=[System.Windows.Forms.Screen]::FromHandle($chrome).WorkingArea
$bezel=20
$topPad=144
$bottomPad=62
$width=[Math]::Min(392,[Math]::Max(310,$desktop.Width-2*$bezel-12))
$height=[Math]::Min(780,[Math]::Max(400,$desktop.Height-$topPad-$bottomPad-12))
$CustomerBand=[H2PhoneDisplayForm]::CardSpace($desktop.Height-$height-$topPad-$bottomPad-12)
$customerCard=$null
if($CustomerBand -gt 0){try{$customerCard=[H2CustomerCard]::Create($InstanceId)}catch{}}
if($null -eq $customerCard){$CustomerBand=0}
$topPad+=$CustomerBand
$targetX=[Math]::Max($desktop.Left+$bezel+6,[Math]::Min($rect.Left,$desktop.Right-$width-$bezel-6))
$targetY=[Math]::Max($desktop.Top+$topPad+6,[Math]::Min($rect.Top,$desktop.Bottom-$height-$bottomPad-6))
[H2PhoneWindowNative]::MoveWindow($chrome,$targetX,$targetY,$width,$height,$true)|Out-Null
[H2PhoneWindowNative]::RoundChromeWindow($chrome,$width,$height)|Out-Null
$script:roundedW=$width
$script:roundedH=$height
$frame=New-Object H2PhoneDisplayForm
$frame.CustomerBand=$CustomerBand
$frame.FormBorderStyle=[System.Windows.Forms.FormBorderStyle]::None
$frame.ShowInTaskbar=$false
$frame.StartPosition=[System.Windows.Forms.FormStartPosition]::Manual
$frame.BackColor=RGB 0 0 2
$frame.ForeColor=RGB 243 248 255
$frame.TopMost=$false
$frame.AutoScaleMode=[System.Windows.Forms.AutoScaleMode]::None
$frame.Width=$width+2*$bezel
$frame.Height=$height+$topPad+$bottomPad
$frame.Text="H2ADS - Phone visual"
$frame.Location=New-Object System.Drawing.Point(($targetX-$bezel),($targetY-$topPad))
if($InstanceId -lt 1){throw "H2ADS: InstanceId ausente no cronometro."}
$script:watchFile=Join-Path (Join-Path $env:LOCALAPPDATA "H2AdsWorker\stopwatches") ("instance-{0}.json" -f $InstanceId)
$script:watchRunning=$false
$script:watchElapsedMs=[long]0
$script:watchStartedAtMs=[long]0
if(Test-Path -LiteralPath $script:watchFile) {
 try {
  $saved=Get-Content -LiteralPath $script:watchFile -Raw | ConvertFrom-Json
  $loadedElapsed=[long]$saved.elapsedMs
  $loadedStart=[long]$saved.startedAtMs
  if($loadedElapsed -lt 0 -or $loadedStart -lt 0){throw "invalid_stopwatch_state"}
  $script:watchElapsedMs=$loadedElapsed
  $script:watchStartedAtMs=$loadedStart
  $script:watchRunning=($saved.running -eq $true -and $loadedStart -gt 0)
 } catch {
  $script:watchRunning=$false
  $script:watchElapsedMs=[long]0
  $script:watchStartedAtMs=[long]0
 }
}
function Get-H2AdsWatchNowMs { return [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) }
$script:refreshEnabled=$false
$script:refreshSeconds=0
$script:refreshNextAtMs=[long]0
$script:refreshPolicyReadAtMs=[long]0
$script:refreshConfiguredLocally=$false
$script:refreshDialogOpen=$false
$script:refreshTabIdentity=$null
$script:refreshCycles=[long]0
$script:refreshToggleFile=Join-Path (Join-Path $env:LOCALAPPDATA "H2AdsWorker\stopwatches") ("instance-{0}-auto-refresh.json" -f $InstanceId)
if(Test-Path -LiteralPath $script:refreshToggleFile) {
 try {
  $saved=Get-Content -LiteralPath $script:refreshToggleFile -Raw | ConvertFrom-Json
  $script:refreshEnabled=($saved.enabled -eq $true)
  if($null -ne $saved.intervalSeconds) {
   $rawSeconds=([string]$saved.intervalSeconds).Trim()
   if($rawSeconds -notmatch '^\d+$'){throw "invalid_auto_refresh_interval"}
   $localSeconds=[int]$rawSeconds
   if($localSeconds -ne 0 -and ($localSeconds -lt 30 -or $localSeconds -gt 86400)){
    throw "invalid_auto_refresh_interval"
   }
   $script:refreshSeconds=$localSeconds
   $script:refreshConfiguredLocally=$true
   if($localSeconds -eq 0){$script:refreshEnabled=$false}
   if($null -ne $saved.cycles) {
    $loadedCycles=[long]$saved.cycles
    if($loadedCycles -lt 0){throw "invalid_auto_refresh_cycles"}
    $script:refreshCycles=$loadedCycles
   }
  }
 } catch {
  $script:refreshEnabled=$false
  $script:refreshSeconds=0
  $script:refreshConfiguredLocally=$false
  $script:refreshCycles=[long]0
 }
}
function Save-H2AdsRefreshToggle {
 $directory=[System.IO.Path]::GetDirectoryName($script:refreshToggleFile)
 if(-not (Test-Path -LiteralPath $directory)){
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
 }
 $payload=([ordered]@{
  enabled=[bool]$script:refreshEnabled
  intervalSeconds=[int]$script:refreshSeconds
  cycles=[long]$script:refreshCycles
  source="instance-window"
 } | ConvertTo-Json -Compress)
 $temporary="$($script:refreshToggleFile).$PID.tmp"
 try {
  [System.IO.File]::WriteAllText($temporary,$payload,([System.Text.UTF8Encoding]::new($false)))
  if(Test-Path -LiteralPath $script:refreshToggleFile){
   try {
    [System.IO.File]::Replace($temporary,$script:refreshToggleFile,$null)
   } catch {
    [System.IO.File]::Copy($temporary,$script:refreshToggleFile,$true)
    [System.IO.File]::Delete($temporary)
   }
  } else {
   [System.IO.File]::Move($temporary,$script:refreshToggleFile)
  }
 } finally {
  if(Test-Path -LiteralPath $temporary){
   Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue
  }
 }
}
function Read-H2AdsRefreshPolicy {
 # A time edited inside the open phone must NOT be overwritten by the
 # background worker's 10-second ADM synchronization.
 if($script:refreshConfiguredLocally){return}
 if([string]::IsNullOrWhiteSpace($RefreshPolicyPath)){return}
 try {
  if(-not (Test-Path -LiteralPath $RefreshPolicyPath)){return}
  $policy=Get-Content -LiteralPath $RefreshPolicyPath -Raw | ConvertFrom-Json
  if([int]$policy.instanceId -ne $InstanceId){return}
  $seconds=[int]$policy.intervalSeconds
  if($seconds -ne 0 -and ($seconds -lt 30 -or $seconds -gt 86400)){return}
  if($seconds -ne $script:refreshSeconds){
   $script:refreshSeconds=$seconds
   $script:refreshNextAtMs=0
  }
  if($seconds -eq 0 -and $script:refreshEnabled){
   $script:refreshEnabled=$false
  }
 } catch {
 }
}
function Set-H2AdsRefreshSettings([int]$seconds,[bool]$enabled) {
 if($seconds -ne 0 -and ($seconds -lt 30 -or $seconds -gt 86400)){return $false}
 $tabId=$null
 if($seconds -gt 0){
  $tabId=[H2PhoneWindowNative]::SelectedChromeTabIdentity($chrome)
  if([string]::IsNullOrWhiteSpace($tabId)){
   [System.Windows.Forms.MessageBox]::Show(
    "Nao foi possivel identificar a aba selecionada do Chrome. Nada sera atualizado. Selecione a aba desejada e configure novamente.",
    "H2ADS - Selecao da aba",
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Warning
   )|Out-Null
   return $false
  }
 }
 $oldSeconds=$script:refreshSeconds
 $oldEnabled=$script:refreshEnabled
 $oldLocal=$script:refreshConfiguredLocally
 $oldNext=$script:refreshNextAtMs
 $oldTab=$script:refreshTabIdentity
 $oldCycles=[long]$script:refreshCycles
 try {
  if($enabled -or $seconds -eq 0){$script:refreshCycles=[long]0}
  $script:refreshTabIdentity=$tabId
  $script:refreshSeconds=$seconds
  $script:refreshEnabled=($enabled -and $seconds -gt 0)
  $script:refreshConfiguredLocally=$true
  $script:refreshNextAtMs=0
  Save-H2AdsRefreshToggle
  return $true
 } catch {
  $message=$_.Exception.Message
  $script:refreshSeconds=$oldSeconds
  $script:refreshEnabled=$oldEnabled
  $script:refreshConfiguredLocally=$oldLocal
  $script:refreshNextAtMs=$oldNext
  $script:refreshTabIdentity=$oldTab
  $script:refreshCycles=$oldCycles
  [System.Windows.Forms.MessageBox]::Show(
   ("Nao foi possivel salvar a atualizacao automatica desta instancia." + [Environment]::NewLine + $message),
   "H2ADS - Atualizacao automatica",
   [System.Windows.Forms.MessageBoxButtons]::OK,
   [System.Windows.Forms.MessageBoxIcon]::Warning
  )|Out-Null
  return $false
 }
}
function Change-H2AdsRefresh {
 $dialog=New-Object System.Windows.Forms.Form
 $dialog.Text=("H2ADS - AUTO - " + $InstanceName)
 $dialog.FormBorderStyle=[System.Windows.Forms.FormBorderStyle]::FixedDialog
 $dialog.StartPosition=[System.Windows.Forms.FormStartPosition]::CenterParent
 $dialog.ShowInTaskbar=$false
 $dialog.MaximizeBox=$false
 $dialog.MinimizeBox=$false
 $dialog.AutoScaleMode=[System.Windows.Forms.AutoScaleMode]::None
 $dialog.ClientSize=[System.Drawing.Size]::new(410,218)
 $dialog.BackColor=RGB 13 18 28
 $dialog.ForeColor=RGB 245 248 255
 $dialog.Font=New-Object System.Drawing.Font -ArgumentList "Segoe UI",10
 $label=New-Object System.Windows.Forms.Label
 $label.Text="Atualizar esta pagina a cada (segundos)"
 $label.Location=[System.Drawing.Point]::new(15,18)
 $label.Size=[System.Drawing.Size]::new(374,27)
 $label.ForeColor=RGB 226 237 255
 $dialog.Controls.Add($label)
 $inputSeconds=New-Object System.Windows.Forms.NumericUpDown
 $inputSeconds.Minimum=[decimal]30
 $inputSeconds.Maximum=[decimal]86400
 $inputSeconds.Increment=[decimal]10
 $initialSeconds=if($script:refreshSeconds -ge 30){$script:refreshSeconds}else{60}
 $inputSeconds.Value=[decimal]$initialSeconds
 $inputSeconds.Location=[System.Drawing.Point]::new(15,49)
 $inputSeconds.Size=[System.Drawing.Size]::new(180,31)
 $inputSeconds.TextAlign=[System.Windows.Forms.HorizontalAlignment]::Center
 $dialog.Controls.Add($inputSeconds)
 $hint=New-Object System.Windows.Forms.Label
 $hint.Text="Somente a aba selecionada AGORA. Se mudar de aba, a recarga pausa."
 $hint.Location=[System.Drawing.Point]::new(15,87)
 $hint.Size=[System.Drawing.Size]::new(386,35)
 $hint.Font=New-Object System.Drawing.Font -ArgumentList "Segoe UI",8.5
 $hint.ForeColor=RGB 177 192 215
 $dialog.Controls.Add($hint)
 $current=New-Object System.Windows.Forms.Label
 $current.Text=if($script:refreshEnabled -and $script:refreshTabIdentity) {
  "Ativo: aba selecionada, a cada $($script:refreshSeconds) segundos."
 } elseif($script:refreshEnabled) {
  "Selecione novamente a aba e clique em SALVAR E INICIAR."
 } elseif($script:refreshSeconds -gt 0) {
  "Pausado: intervalo de $($script:refreshSeconds) segundos."
 } else {
  "Desativado. O navegador permanece sem recarga automatica."
 }
 $current.Location=[System.Drawing.Point]::new(15,122)
 $current.Size=[System.Drawing.Size]::new(385,25)
 $current.ForeColor=RGB 124 224 190
 $dialog.Controls.Add($current)
 $start=New-Object System.Windows.Forms.Button
 $start.Text="SALVAR E INICIAR"
 $start.Location=[System.Drawing.Point]::new(12,159)
 $start.Size=[System.Drawing.Size]::new(133,43)
 $start.BackColor=RGB 24 119 82
 $start.ForeColor=RGB 255 255 255
 $start.FlatStyle=[System.Windows.Forms.FlatStyle]::Flat
 $start.Add_Click({
  if(Set-H2AdsRefreshSettings ([int]$inputSeconds.Value) $true){
   $dialog.DialogResult=[System.Windows.Forms.DialogResult]::OK
   $dialog.Close()
  }
 }.GetNewClosure())
 $dialog.Controls.Add($start)
 $pause=New-Object System.Windows.Forms.Button
 $pause.Text="SALVAR PAUSADO"
 $pause.Location=[System.Drawing.Point]::new(151,159)
 $pause.Size=[System.Drawing.Size]::new(133,43)
 $pause.BackColor=RGB 45 76 118
 $pause.ForeColor=RGB 255 255 255
 $pause.FlatStyle=[System.Windows.Forms.FlatStyle]::Flat
 $pause.Add_Click({
  if(Set-H2AdsRefreshSettings ([int]$inputSeconds.Value) $false){
   $dialog.DialogResult=[System.Windows.Forms.DialogResult]::OK
   $dialog.Close()
  }
 }.GetNewClosure())
 $dialog.Controls.Add($pause)
 $disable=New-Object System.Windows.Forms.Button
 $disable.Text="DESATIVAR"
 $disable.Location=[System.Drawing.Point]::new(290,159)
 $disable.Size=[System.Drawing.Size]::new(108,43)
 $disable.BackColor=RGB 94 49 58
 $disable.ForeColor=RGB 255 255 255
 $disable.FlatStyle=[System.Windows.Forms.FlatStyle]::Flat
 $disable.Add_Click({
  if(Set-H2AdsRefreshSettings 0 $false){
   $dialog.DialogResult=[System.Windows.Forms.DialogResult]::OK
   $dialog.Close()
  }
 }.GetNewClosure())
 $dialog.Controls.Add($disable)
 $script:refreshDialogOpen=$true
 try {
  [void]$dialog.ShowDialog($frame)
 } finally {
  $script:refreshDialogOpen=$false
  $script:refreshNextAtMs=0
  $dialog.Dispose()
 }
}
function Tick-H2AdsRefresh([IntPtr]$chromeWindow) {
 if($script:refreshDialogOpen){$script:refreshNextAtMs=0;return}
 $now=Get-H2AdsWatchNowMs
 if(($now-$script:refreshPolicyReadAtMs) -ge 4000) {
  $script:refreshPolicyReadAtMs=$now
  Read-H2AdsRefreshPolicy
 }
 if(-not $script:refreshEnabled -or $script:refreshSeconds -eq 0) {
  $script:refreshNextAtMs=0;return
 }
 if([string]::IsNullOrWhiteSpace($script:refreshTabIdentity)){
  $script:refreshNextAtMs=0;return
 }
 if($script:refreshNextAtMs -eq 0) {
  $script:refreshNextAtMs=$now+[long]($script:refreshSeconds*1000);return
 }
 if($now -lt $script:refreshNextAtMs){return}
 $script:refreshNextAtMs=$now+[long]($script:refreshSeconds*1000)
 if([H2PhoneWindowNative]::IsWindowVisible($chromeWindow) -and
   -not [H2PhoneWindowNative]::IsIconic($chromeWindow)){
  $currentlySelected=[H2PhoneWindowNative]::SelectedChromeTabIdentity($chromeWindow)
  if(-not [string]::IsNullOrWhiteSpace($currentlySelected) -and
    $currentlySelected -ceq $script:refreshTabIdentity){
   if([H2PhoneWindowNative]::RefreshBrowserPage($chromeWindow)) {
    if($script:refreshCycles -lt [long]::MaxValue){$script:refreshCycles++}
    try { Save-H2AdsRefreshToggle } catch {
     [Console]::Error.WriteLine("H2ADS: falha ao salvar contagem AUTO da instancia $InstanceId")
    }
   }
  }
 }
}
function Format-H2AdsRefreshRemaining {
 if(-not $script:refreshEnabled -or $script:refreshSeconds -le 0) {
  if($script:refreshSeconds -gt 0){return "PAUSA"}
  return "OFF"
 }
 if($script:refreshDialogOpen){return "PAUSA"}
 if([string]::IsNullOrWhiteSpace($script:refreshTabIdentity)){return "ABA"}
 $remainingMs=[long]($script:refreshSeconds*1000)
 if($script:refreshNextAtMs -gt 0) {
  $remainingMs=[long]($script:refreshNextAtMs-(Get-H2AdsWatchNowMs))
 }
 if($remainingMs -lt 0){$remainingMs=0}
 $remainingSeconds=[long][Math]::Ceiling($remainingMs/1000.0)
 $hours=[long][Math]::Floor($remainingSeconds/3600)
 $minutes=[int][Math]::Floor(($remainingSeconds%3600)/60)
 $seconds=[int]($remainingSeconds%60)
 if($hours -gt 0){return ('{0:00}:{1:00}:{2:00}' -f $hours,$minutes,$seconds)}
 return ('{0:00}:{1:00}' -f $minutes,$seconds)
}
Read-H2AdsRefreshPolicy
function Get-H2AdsWatchElapsedMs {
 $base=[long]$script:watchElapsedMs
 if(-not $script:watchRunning){return $base}
 $delta=[long]((Get-H2AdsWatchNowMs)-$script:watchStartedAtMs)
 if($delta -lt 0){$delta=0}
 return [long]($base+$delta)
}
function Format-H2AdsWatchElapsed {
 $seconds=[long][Math]::Floor((Get-H2AdsWatchElapsedMs)/1000)
 $hours=[long][Math]::Floor($seconds/3600)
 $minutes=[int][Math]::Floor(($seconds%3600)/60)
 $remainder=[int]($seconds%60)
 return ('{0:00}:{1:00}:{2:00}' -f $hours,$minutes,$remainder)
}
function Get-H2AdsStatusSnapshot {
 $minute=[DateTime]::Now.ToString("HH:mm")
 $manualWatch=Format-H2AdsWatchElapsed
 $autoRemaining=Format-H2AdsRefreshRemaining
 return "$minute|$manualWatch|$autoRemaining|$($script:refreshCycles)|$($script:refreshEnabled)|$($script:refreshSeconds)|$($script:battery)|$($script:wifiOn)"
}
function Save-H2AdsWatchState {
 $directory=[System.IO.Path]::GetDirectoryName($script:watchFile)
 if(-not (Test-Path -LiteralPath $directory)) {
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
 }
 $payload=[ordered]@{
  running=[bool]$script:watchRunning
  elapsedMs=[long]$script:watchElapsedMs
  startedAtMs=[long]$script:watchStartedAtMs
 } | ConvertTo-Json -Compress
 $temporary="$($script:watchFile).$PID.tmp"
 try {
  [System.IO.File]::WriteAllText($temporary,$payload,([System.Text.UTF8Encoding]::new($false)))
  if(Test-Path -LiteralPath $script:watchFile) {
   try {
    [System.IO.File]::Replace($temporary,$script:watchFile,$null)
   } catch {
    [System.IO.File]::Copy($temporary,$script:watchFile,$true)
    [System.IO.File]::Delete($temporary)
   }
  } else {
   [System.IO.File]::Move($temporary,$script:watchFile)
  }
 } finally {
  if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue}
 }
}
function Change-H2AdsWatch([string]$action) {
 $wasRunning=$script:watchRunning
 $oldElapsed=$script:watchElapsedMs
 $oldStart=$script:watchStartedAtMs
 try {
  if($action -eq "reset") {
   $script:watchRunning=$false
   $script:watchElapsedMs=[long]0
   $script:watchStartedAtMs=[long]0
  } elseif($action -eq "pause") {
   if(-not $script:watchRunning){return}
   $script:watchElapsedMs=Get-H2AdsWatchElapsedMs
   $script:watchRunning=$false
   $script:watchStartedAtMs=[long]0
  } elseif($action -eq "start") {
   if($script:watchRunning){return}
   $script:watchStartedAtMs=Get-H2AdsWatchNowMs
   $script:watchRunning=$true
  } else {throw "invalid_stopwatch_action"}
  Save-H2AdsWatchState
 } catch {
  $saveFailure=$_.Exception.Message
  $script:watchRunning=$wasRunning
  $script:watchElapsedMs=$oldElapsed
  $script:watchStartedAtMs=$oldStart
  [System.Windows.Forms.MessageBox]::Show(
   ("Nao foi possivel salvar o cronometro desta instancia." + [Environment]::NewLine + $saveFailure),
   "H2ADS - Cronometro",
   [System.Windows.Forms.MessageBoxButtons]::OK,
   [System.Windows.Forms.MessageBoxIcon]::Warning
  )|Out-Null
 }
}
function Get-H2AdsWatchLayout([int]$width) {
 $gap=6
 $actionW=[Math]::Max(49,[Math]::Min(65,[Math]::Floor(($width-115-2*$gap)/3)))
 $resetW=$actionW; $pauseW=$actionW; $startW=$actionW
 $resetX=$width-12-$resetW
 $pauseX=$resetX-$gap-$pauseW
 $startX=$pauseX-$gap-$startW
 $cardGap=7
 $cardW=[Math]::Floor(($width-24-2*$cardGap)/3)
 $autoX=12
 $timeX=$autoX+$cardW+$cardGap
 $cyclesX=$timeX+$cardW+$cardGap
 return @{
  clockY=6; textX=16; textY=(46+$CustomerBand)
  autoX=$autoX; autoW=$cardW
  timeX=$timeX; timeW=$cardW
  cyclesX=$cyclesX; cyclesW=($width-12-$cyclesX)
  startX=$startX; startW=$startW
  pauseX=$pauseX; pauseW=$pauseW
  resetX=$resetX; resetW=$resetW
  buttonY=(43+$CustomerBand); buttonH=28; hitTop=(42+$CustomerBand); hitBottom=(73+$CustomerBand)
  cardY=(77+$CustomerBand); cardH=52; cardTop=(76+$CustomerBand); cardBottom=(131+$CustomerBand)
 }
}
function New-H2AdsWatchButtonPath([single]$x,[single]$y,[single]$w,[single]$h) {
 $d=[single]14
 $path=New-Object System.Drawing.Drawing2D.GraphicsPath
 $path.AddArc($x,$y,$d,$d,180,90)
 $path.AddArc(($x+$w-$d),$y,$d,$d,270,90)
 $path.AddArc(($x+$w-$d),($y+$h-$d),$d,$d,0,90)
 $path.AddArc($x,($y+$h-$d),$d,$d,90,90)
 $path.CloseFigure()
 return $path
}
$script:battery=95
$script:wifiOn=$true
$status=New-Object H2PhoneStatusPanel
$status.Height=136+$CustomerBand
$status.Width=$frame.Width-44
$status.Location=New-Object System.Drawing.Point(22,8)
$status.BackColor=RGB 0 0 2
$status.Cursor=[System.Windows.Forms.Cursors]::Hand
$script:autoHelp=New-Object System.Windows.Forms.ToolTip
$script:autoHelp.SetToolTip($status,"AUTO: configurar a aba e o intervalo. TEMPO: proxima tentativa de atualizacao. CICLOS: comandos de atualizacao confirmados na instancia.")
Set-RoundedPanelRegion $status 24
$status.add_Paint({
 param($sender,$e)
 $g=$e.Graphics
 $g.SmoothingMode=[System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
 $w=$sender.ClientSize.Width
 $fg=New-Object System.Drawing.SolidBrush -ArgumentList (RGB 242 247 255)
 $pen=New-Object System.Drawing.Pen -ArgumentList (RGB 242 247 255),2
 $font=New-Object System.Drawing.Font -ArgumentList "Segoe UI",11,([System.Drawing.FontStyle]::Bold)
 $small=New-Object System.Drawing.Font -ArgumentList "Segoe UI",9,([System.Drawing.FontStyle]::Bold)
 try {
  $watchLayout=Get-H2AdsWatchLayout ([int]$w)
  $g.DrawString([DateTime]::Now.ToString("HH:mm"),$font,$fg,20,$watchLayout.clockY)
  $statusDivider=New-Object System.Drawing.Pen -ArgumentList (RGB 62 67 77),1.2
  try { $g.DrawLine($statusDivider,16,39,($w-16),39) } finally { $statusDivider.Dispose() }
  $divider=New-Object System.Drawing.Pen -ArgumentList (RGB 26 29 35),1
  try { $g.DrawLine($divider,16,39,($w-16),39) } finally { $divider.Dispose() }
  $watchText=Format-H2AdsWatchElapsed
  $maxTextWidth=[single][Math]::Max(35,$watchLayout.startX-$watchLayout.textX-6)
  $watchFont=$font
  $measured=$g.MeasureString($watchText,$font).Width
  if($measured -gt $maxTextWidth) {
   $watchSize=[single][Math]::Max(7,11*$maxTextWidth/$measured)
   $watchFont=New-Object System.Drawing.Font -ArgumentList "Segoe UI",$watchSize,([System.Drawing.FontStyle]::Bold)
  }
  try { $g.DrawString($watchText,$watchFont,$fg,$watchLayout.textX,$watchLayout.textY) }
  finally { if($watchFont -ne $font){$watchFont.Dispose()} }
  $actionFont=New-Object System.Drawing.Font -ArgumentList "Segoe UI",8,([System.Drawing.FontStyle]::Bold)
  $align=New-Object System.Drawing.StringFormat
  $align.Alignment=[System.Drawing.StringAlignment]::Center
  $align.LineAlignment=[System.Drawing.StringAlignment]::Center
  $align.FormatFlags=[System.Drawing.StringFormatFlags]::NoWrap
  $align.Trimming=[System.Drawing.StringTrimming]::None
  $actions=@(
   @{x=$watchLayout.startX;w=$watchLayout.startW;label="INICIAR";color=(RGB 31 92 67)}
   @{x=$watchLayout.pauseX;w=$watchLayout.pauseW;label="PAUSAR";color=(RGB 45 76 118)}
   @{x=$watchLayout.resetX;w=$watchLayout.resetW;label="ZERAR";color=(RGB 46 52 65)}
  )
  try {
   foreach($item in $actions) {
    $fill=New-Object System.Drawing.SolidBrush -ArgumentList $item.color
    $path=New-H2AdsWatchButtonPath $item.x $watchLayout.buttonY $item.w $watchLayout.buttonH
    $rect=New-Object System.Drawing.RectangleF -ArgumentList $item.x,$watchLayout.buttonY,$item.w,$watchLayout.buttonH
    try {
     $g.FillPath($fill,$path)
     $measuredLabel=$g.MeasureString($item.label,$actionFont).Width
     $labelFont=$actionFont
     $usableW=[single]($item.w-8)
     if($measuredLabel -gt $usableW){
      $scaledSize=[single][Math]::Max(5.5,8*$usableW/$measuredLabel)
      $labelFont=New-Object System.Drawing.Font -ArgumentList "Segoe UI",$scaledSize,([System.Drawing.FontStyle]::Bold)
     }
     try {$g.DrawString($item.label,$labelFont,$fg,$rect,$align)}
     finally {if($labelFont -ne $actionFont){$labelFont.Dispose()}}
    } finally {$fill.Dispose();$path.Dispose()}
   }
  } finally {$actionFont.Dispose()}
  $autoColor=if($script:refreshEnabled -and $script:refreshSeconds -gt 0){RGB 28 130 84}else{RGB 55 62 75}
  $autoState=if($script:refreshEnabled){"LIGADO"}else{"OFF"}
  $cards=@(
   @{x=$watchLayout.autoX;w=$watchLayout.autoW;label="AUTO";value=$autoState;color=$autoColor}
   @{x=$watchLayout.timeX;w=$watchLayout.timeW;label="TEMPO";value=(Format-H2AdsRefreshRemaining);color=(RGB 35 61 91)}
   @{x=$watchLayout.cyclesX;w=$watchLayout.cyclesW;label="CICLOS";value=([string]$script:refreshCycles);color=(RGB 51 56 75)}
  )
  $cardLabelFont=New-Object System.Drawing.Font -ArgumentList "Segoe UI",8,([System.Drawing.FontStyle]::Bold)
  $cardValueFont=New-Object System.Drawing.Font -ArgumentList "Consolas",11,([System.Drawing.FontStyle]::Bold)
  try {
   foreach($card in $cards) {
    $fill=New-Object System.Drawing.SolidBrush -ArgumentList $card.color
    $path=New-H2AdsWatchButtonPath $card.x $watchLayout.cardY $card.w $watchLayout.cardH
    try {
     $g.FillPath($fill,$path)
     $labelRect=New-Object System.Drawing.RectangleF -ArgumentList $card.x,($watchLayout.cardY+5),$card.w,15
     $g.DrawString($card.label,$cardLabelFont,$fg,$labelRect,$align)
     $valueFont=$cardValueFont
     $maxValueW=[single]($card.w-8)
     $measuredValue=$g.MeasureString($card.value,$cardValueFont).Width
     if($measuredValue -gt $maxValueW) {
      $smallSize=[single][Math]::Max(6,11*$maxValueW/$measuredValue)
      $valueFont=New-Object System.Drawing.Font -ArgumentList "Consolas",$smallSize,([System.Drawing.FontStyle]::Bold)
     }
     $valueRect=New-Object System.Drawing.RectangleF -ArgumentList $card.x,($watchLayout.cardY+23),$card.w,21
     try {$g.DrawString($card.value,$valueFont,$fg,$valueRect,$align)}
     finally {if($valueFont -ne $cardValueFont){$valueFont.Dispose()}}
    } finally {$fill.Dispose();$path.Dispose()}
   }
  } finally {$cardLabelFont.Dispose();$cardValueFont.Dispose();$align.Dispose()}
  $ring=New-Object System.Drawing.SolidBrush -ArgumentList (RGB 39 43 52)
  $lens=New-Object System.Drawing.SolidBrush -ArgumentList (RGB 0 1 4)
  $g.FillEllipse($ring,($w/2-9),16,18,18)
  $g.FillEllipse($lens,($w/2-5),20,10,10)
  $ring.Dispose();$lens.Dispose()
  $indicatorTextY=8
  for($i=0;$i -lt 4;$i++){ $sh=4+3*$i; $g.FillRectangle($fg,($w-181+5*$i),(29-$sh),3,$sh) }
  $g.DrawString("5G",$small,$fg,($w-157),$indicatorTextY)
  if(-not $script:wifiOn){$pen.Color=RGB 101 115 140}
  $g.DrawArc($pen,($w-124),14,24,17,205,130)
  $g.DrawArc($pen,($w-119),20,14,10,205,130)
  $dot=New-Object System.Drawing.SolidBrush -ArgumentList $pen.Color
  $g.FillEllipse($dot,($w-114),29,4,4)
  $dot.Dispose()
  $pen.Color=RGB 242 247 255
  $bx=$w-84
  $g.DrawRectangle($pen,$bx,14,26,13)
  $g.FillRectangle($fg,($bx+27),18,3,5)
  $bc=if($script:battery -le 20){RGB 255 166 102}else{RGB 120 238 175}
  $fill=New-Object System.Drawing.SolidBrush -ArgumentList $bc
  $g.FillRectangle($fill,($bx+2),16,(22*$script:battery/100),9)
  $fill.Dispose()
  $g.DrawString(("$($script:battery)%"),$small,$fg,($w-49),$indicatorTextY)
 } finally { $small.Dispose();$font.Dispose();$pen.Dispose();$fg.Dispose() }
})
$status.add_MouseDown({
 param($sender,$e)
 if($e.Button -ne [System.Windows.Forms.MouseButtons]::Left){return}
 $layout=Get-H2AdsWatchLayout $status.ClientSize.Width
 if($e.Y -ge $layout.hitTop -and $e.Y -le $layout.hitBottom -and
   $e.X -ge $layout.startX -and $e.X -le ($layout.resetX+$layout.resetW)){return}
 if($e.Y -ge $layout.cardTop -and $e.Y -le $layout.cardBottom){return}
 if($e.X -ge ($status.ClientSize.Width-135)){return}
 [H2PhoneWindowNative]::ReleaseCapture()|Out-Null
 [H2PhoneWindowNative]::SendMessage($frame.Handle,
  [H2PhoneWindowNative]::WM_NCLBUTTONDOWN,
  [IntPtr]([H2PhoneWindowNative]::HTCAPTION),[IntPtr]::Zero)|Out-Null
})
$status.add_MouseClick({
 param($sender,$e)
 if($e.Button -ne [System.Windows.Forms.MouseButtons]::Left){return}
 $layout=Get-H2AdsWatchLayout $status.ClientSize.Width
 if($e.Y -ge $layout.cardTop -and $e.Y -le $layout.cardBottom) {
  if($e.X -ge $layout.autoX -and $e.X -le ($layout.autoX+$layout.autoW)) {
   Change-H2AdsRefresh;$status.Invalidate();return
  }
  # TEMPO and CICLOS are read-only cards, never browser actions.
  return
 }
 if($e.Y -ge $layout.hitTop -and $e.Y -le $layout.hitBottom) {
  if($e.X -ge $layout.resetX -and $e.X -le ($layout.resetX+$layout.resetW)){
   Change-H2AdsWatch "reset";$status.Invalidate();return
  }
  if($e.X -ge $layout.pauseX -and $e.X -le ($layout.pauseX+$layout.pauseW)){
   Change-H2AdsWatch "pause";$status.Invalidate();return
  }
  if($e.X -ge $layout.startX -and $e.X -le ($layout.startX+$layout.startW)){
   Change-H2AdsWatch "start";$status.Invalidate();return
  }
 }
 if($e.Y -lt 40 -and $e.X -ge ($status.Width-90)){ $script:battery=if($script:battery -ge 100){0}else{[Math]::Min(100,$script:battery+5)} }
 elseif($e.Y -lt 40 -and $e.X -ge ($status.Width-130)){ $script:wifiOn=-not $script:wifiOn }
 $status.Invalidate()
})
$status.add_MouseWheel({
 param($sender,$e)
 $change=if($e.Delta -gt 0){5}else{-5}
 $script:battery=[Math]::Max(0,[Math]::Min(100,$script:battery+$change))
 $status.Invalidate()
})
$frame.Controls.Add($status)
if($null -ne $customerCard){
 $customerCard.Bounds=[System.Drawing.Rectangle]::new(34,49,($frame.Width-68),($CustomerBand-4))
 $frame.Controls.Add($customerCard);$customerCard.BringToFront()
}
$footer=New-Object System.Windows.Forms.Panel
$footer.Height=52
$footer.Width=$frame.Width-44
$footer.Location=New-Object System.Drawing.Point(22,($frame.Height-60))
$footer.BackColor=RGB 0 0 2
Set-RoundedPanelRegion $footer 24
$footer.add_Paint({
 param($sender,$e)
 $g=$e.Graphics
 $g.SmoothingMode=[System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
 $w=$sender.ClientSize.Width
 $pen=New-Object System.Drawing.Pen -ArgumentList (RGB 222 235 252),2.5
 $pill=New-Object System.Drawing.SolidBrush -ArgumentList (RGB 222 235 252)
 try {
  $seam=New-Object System.Drawing.Pen -ArgumentList (RGB 40 44 52),1
  try { $g.DrawLine($seam,18,2,($w-18),2) } finally { $seam.Dispose() }
  $x=[int]($w*0.24);$y=27
  $g.DrawLine($pen,($x+6),($y-9),($x-3),$y)
  $g.DrawLine($pen,($x-3),$y,($x+6),($y+9))
  $g.FillRectangle($pill,([int]($w/2)-28),25,56,4)
  $rx=[int]($w*0.76)-9
  $g.DrawRectangle($pen,$rx,18,18,18)
 } finally {$pill.Dispose();$pen.Dispose()}
})
$frame.Controls.Add($footer)
$frame.CreateControl()
if(-not [H2PhoneWindowNative]::HostChrome($chrome,$frame.Handle)){ throw "H2ADS: failed to host Chrome HWND inside phone" }
$script:phoneChromeCoupled=$true
[H2PhoneWindowNative]::SetPhoneGroup($chrome,$frame.Handle,$bezel,$topPad,$width,$height,($targetX-$bezel),($targetY-$topPad),($width+2*$bezel),($height+$topPad+$bottomPad))
# Keep browser and chassis as ONE visible moving/resizing phone, even during
# native caption dragging; do not steal input focus from Chrome.
$frame.add_Move({
 if($script:phoneChromeCoupled){
  [H2PhoneWindowNative]::FitHostedChrome($chrome,$frame.Handle,$bezel,$topPad,$bottomPad)|Out-Null
 }
})
$frame.add_SizeChanged({
 if($script:phoneChromeCoupled){
  [H2PhoneWindowNative]::FitHostedChrome($chrome,$frame.Handle,$bezel,$topPad,$bottomPad)|Out-Null
 }
})
function Set-PhoneChromeSize([int]$requestedWidth,[int]$requestedHeight) {
 $maxWidth=[Math]::Max(310,$desktop.Width-2*$bezel-12)
 $maxHeight=[Math]::Max(400,$desktop.Height-$topPad-$bottomPad-12)
 $newWidth=[Math]::Max(310,[Math]::Min($maxWidth,$requestedWidth))
 $newHeight=[Math]::Max(400,[Math]::Min($maxHeight,$requestedHeight))
 $newFrameX=$frame.Left
 $newFrameY=$frame.Top
 $newFrameW=$newWidth+(2*$bezel)
 $newFrameH=$newHeight+$topPad+$bottomPad
 [H2PhoneWindowNative]::SetPhoneGroup($chrome,$frame.Handle,$bezel,$topPad,$newWidth,$newHeight,$newFrameX,$newFrameY,$newFrameW,$newFrameH)
 [H2PhoneWindowNative]::RoundChromeWindow($chrome,$newWidth,$newHeight)|Out-Null
 $script:roundedW=$newWidth
 $script:roundedH=$newHeight
 $frame.Location=New-Object System.Drawing.Point($newFrameX,$newFrameY)
 $frame.Size=New-Object System.Drawing.Size(($newWidth+2*$bezel),($newHeight+$topPad+$bottomPad))
 $status.Width=$frame.Width-44
 if($null -ne $customerCard){$customerCard.Width=$frame.Width-68}
 $status.Location=New-Object System.Drawing.Point(22,8)
 Set-RoundedPanelRegion $status 24
 $footer.Width=$frame.Width-44
 $footer.Left=22
 $footer.Top=$frame.Height-60
 Set-RoundedPanelRegion $footer 24
 $status.Invalidate();$footer.Invalidate();$frame.Invalidate()
 [H2PhoneWindowNative]::SetWindowPos($frame.Handle,$chrome,$newFrameX,$newFrameY,$newFrameW,$newFrameH,
  [H2PhoneWindowNative]::SWP_NOACTIVATE -bor [H2PhoneWindowNative]::SWP_NOOWNERZORDER -bor [H2PhoneWindowNative]::SWP_NOSENDCHANGING)|Out-Null
}
$script:resizeMode=$null
$script:resizeStartX=0
$script:resizeStartY=0
$script:resizeStartW=0
$script:resizeStartH=0
$frame.add_MouseDown({
 param($sender,$e)
 if($e.Button -ne [System.Windows.Forms.MouseButtons]::Left){return}
 if($e.Y -lt $topPad -and $e.X -ge 10 -and $e.X -lt ($frame.ClientSize.Width-28)){
  [H2PhoneWindowNative]::ReleaseCapture()|Out-Null
  [H2PhoneWindowNative]::SendMessage($frame.Handle,
   [H2PhoneWindowNative]::WM_NCLBUTTONDOWN,
   [IntPtr]([H2PhoneWindowNative]::HTCAPTION),[IntPtr]::Zero)|Out-Null
  return
 }
 $right=$e.X -ge ($frame.ClientSize.Width-28)
 $bottom=$e.Y -ge ($frame.ClientSize.Height-28)
 if(-not $right -and -not $bottom){return}
 $script:resizeMode=if($right -and $bottom){"both"}elseif($right){"horizontal"}else{"vertical"}
 $script:resizeStartX=$e.X
 $script:resizeStartY=$e.Y
 $script:resizeStartW=$frame.Width
 $script:resizeStartH=$frame.Height
 $frame.Capture=$true
})
$frame.add_MouseMove({
 param($sender,$e)
 if($script:resizeMode -eq $null){
  $right=$e.X -ge ($frame.ClientSize.Width-28)
  $bottom=$e.Y -ge ($frame.ClientSize.Height-28)
  $frame.Cursor=if($right -and $bottom){[System.Windows.Forms.Cursors]::SizeNWSE}elseif($right){[System.Windows.Forms.Cursors]::SizeWE}elseif($bottom){[System.Windows.Forms.Cursors]::SizeNS}else{[System.Windows.Forms.Cursors]::Default}
  return
 }
 $frame.Cursor=if($script:resizeMode -eq "both"){[System.Windows.Forms.Cursors]::SizeNWSE}elseif($script:resizeMode -eq "horizontal"){[System.Windows.Forms.Cursors]::SizeWE}else{[System.Windows.Forms.Cursors]::SizeNS}
 $newW=$script:resizeStartW
 $newH=$script:resizeStartH
 if($script:resizeMode -eq "horizontal" -or $script:resizeMode -eq "both"){$newW=$script:resizeStartW+($e.X-$script:resizeStartX)}
 if($script:resizeMode -eq "vertical" -or $script:resizeMode -eq "both"){$newH=$script:resizeStartH+($e.Y-$script:resizeStartY)}
 Set-PhoneChromeSize ($newW-(2*$bezel)) ($newH-$topPad-$bottomPad)
})
$frame.add_MouseUp({
 param($sender,$e)
 $script:resizeMode=$null
 $frame.Capture=$false
})
$script:lastStatusSnapshot=$null
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=500
$timer.add_Tick({
 try {
  if(-not (Get-Process -Id $BrowserPid -ErrorAction SilentlyContinue)) {
   $timer.Stop();$frame.Close();return
  }
  if(-not [H2PhoneWindowNative]::IsWindowVisible($chrome) -or
    [H2PhoneWindowNative]::IsIconic($chrome)){
   $frame.Hide();return
  }
  if([H2PhoneWindowNative]::IsZoomed($chrome)){
   if($script:roundedW -gt 0){
    [H2PhoneWindowNative]::RestoreChromeWindow($chrome)
    $script:roundedW=0;$script:roundedH=0
   }
   $frame.Hide();return
  }
  [H2PhoneWindowNative]::FitHostedChrome($chrome,$frame.Handle,$bezel,$topPad,$bottomPad)|Out-Null
  if(-not $frame.Visible){$frame.Show()}
  Tick-H2AdsRefresh $chrome
  $currentStatusSnapshot=Get-H2AdsStatusSnapshot
  if($script:lastStatusSnapshot -cne $currentStatusSnapshot) {
   $script:lastStatusSnapshot=$currentStatusSnapshot
   $status.Invalidate()
  }
 } catch {}
})
$frame.add_FormClosed({
 $script:phoneChromeCoupled=$false
 $timer.Stop();$timer.Dispose()
 try { [H2PhoneWindowNative]::DetachChromeVisual($chrome,$frame.Handle) } catch {}
})
# Optional sidecar in a separate process. The original phone loop is unchanged.
try {
 if ($env:H2ADS_PANEL_URL -and $env:H2ADS_WORKER_KEY -and $env:H2ADS_WORKER_TOKEN -and $PSCommandPath) {
  $linksStart = New-Object System.Diagnostics.ProcessStartInfo
  $linksStart.FileName = (Join-Path $PSHOME "powershell.exe")
  $linksStart.Arguments = ('-NoProfile -NonInteractive -STA -WindowStyle Hidden -File "{0}" -BrowserPid {1} -LinksSidebar -LinksFrameHandle {2} -LinksFramePid {3} -InstanceId {4} -LinksContentTop {5}' -f $PSCommandPath,$BrowserPid,$frame.Handle.ToInt64(),$PID,$InstanceId,$topPad)
  $linksStart.UseShellExecute = $false
  $linksStart.CreateNoWindow = $true
  foreach ($key in @($linksStart.EnvironmentVariables.Keys)) {
   if ($key -like "H2ADS_*" -and $key -notin @("H2ADS_PANEL_URL","H2ADS_WORKER_KEY","H2ADS_WORKER_TOKEN")) {
    $linksStart.EnvironmentVariables.Remove($key)
   }
  }
  $linksProcess = [System.Diagnostics.Process]::Start($linksStart)
  if ($linksProcess) { $linksProcess.Dispose() }
 }
} catch { }
$timer.Start()
[System.Windows.Forms.Application]::Run($frame)
