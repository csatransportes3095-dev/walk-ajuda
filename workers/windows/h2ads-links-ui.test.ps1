# Windows GUI test: compile the exact production sidebar class and supply an
# in-memory HTTP transport. No server, Chrome, Worker, profile or proxy is used.
$ErrorActionPreference = "Stop"
if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne "STA") { throw "STA required" }
$source=Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot "h2ads-phone-window.ps1")
$start=$source.IndexOf("using System;")
$end=$source.IndexOf("'@ -ReferencedAssemblies",$start)
if($start -lt 0 -or $end -le $start){throw "Sidebar source not found"}
$native=$source.Substring($start,$end-$start)
if(-not $native.Contains("public sealed class H2LinksSidebar")){throw "Unexpected source"}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Net.Http,System.Web.Extensions,WindowsBase,PresentationCore,PresentationFramework,System.Xaml
$visualRefs=@("System.dll","System.Core.dll","System.Windows.Forms.dll","System.Drawing.dll","System.Net.Http.dll","System.Web.Extensions.dll",
    [System.Windows.Threading.Dispatcher].Assembly.Location,[System.Windows.Media.Imaging.BitmapSource].Assembly.Location,
    [System.Windows.Window].Assembly.Location,[System.Xaml.XamlReader].Assembly.Location)
$harness=@'
public static class H2LinksUiHarness {
  private const string Url="https://example.com/vehicle";
  private static readonly string Code=new string('a',48);
  private sealed class Catalog {
    public readonly List<H2LinksSidebar.Entry> Items=new List<H2LinksSidebar.Entry>();
    public int Reads, Writes, Denied;
  }
  private sealed class Transport : HttpMessageHandler {
    private readonly Catalog catalog;
    private readonly string worker;
    private readonly JavaScriptSerializer json=new JavaScriptSerializer();
    public Transport(Catalog c,string w){catalog=c;worker=w;}
    protected override async System.Threading.Tasks.Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,System.Threading.CancellationToken cancel){
      if(request.RequestUri.Scheme!="https"||request.RequestUri.Host!="example.com"||
         request.RequestUri.AbsolutePath!="/api/h2ads/worker/saved-links"||
         request.Headers.Authorization==null||request.Headers.Authorization.Parameter!="fixture-"+worker||
         !request.Headers.Contains("X-H2ADS-Worker-Key"))throw new InvalidOperationException("Unexpected test request");
      if(request.Method==HttpMethod.Get){catalog.Reads++;return Reply(HttpStatusCode.OK);}
      if(request.Method!=HttpMethod.Post)throw new InvalidOperationException("Unexpected verb");
      IEnumerable<string> values;
      if(worker!="A"||!request.Headers.TryGetValues("X-H2ADS-Links-Grant",out values)||String.Join("",values)!=Code){
        catalog.Denied++;return Reply(HttpStatusCode.Forbidden);
      }
      var value=json.Deserialize<Dictionary<string,string>>(await request.Content.ReadAsStringAsync());
      catalog.Items.Add(new H2LinksSidebar.Entry{id=Guid.NewGuid().ToString(),name=value["name"],url=value["url"],group=value["group"].ToUpperInvariant(),enabled=true});
      catalog.Writes++;return Reply(HttpStatusCode.Created);
    }
    private HttpResponseMessage Reply(HttpStatusCode code){
      return new HttpResponseMessage(code){Content=new StringContent(json.Serialize(catalog.Items),Encoding.UTF8,"application/json")};
    }
  }
  private static readonly System.Reflection.BindingFlags Private=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
  private static T Get<T>(H2LinksSidebar x,string key){return (T)typeof(H2LinksSidebar).GetField(key,Private).GetValue(x);}
  private static void Invoke(H2LinksSidebar x,string method){typeof(H2LinksSidebar).GetMethod(method,Private).Invoke(x,null);}
  private static void Check(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("PASS: "+name);}
  private static void Wait(Func<bool> ok,string name){
    var timeout=DateTime.UtcNow.AddSeconds(10);
    while(!ok()&&DateTime.UtcNow<timeout){Application.DoEvents();System.Threading.Thread.Sleep(20);}
    Check(ok(),name);
  }
  private static Button FindButton(Control root,string name){
    foreach(Control child in root.Controls){
      var button=child as Button;
      if(button!=null&&button.Text==name)return button;
      var nested=FindButton(child,name);if(nested!=null)return nested;
    }
    return null;
  }
  private static H2LinksSidebar Make(Form frame,Catalog catalog,string worker){
    var constructor=typeof(H2LinksSidebar).GetConstructor(Private,null,
      new Type[]{typeof(IntPtr),typeof(uint),typeof(Uri),typeof(string),typeof(string),typeof(HttpMessageHandler)},null);
    return (H2LinksSidebar)constructor.Invoke(new object[]{frame.Handle,(uint)System.Diagnostics.Process.GetCurrentProcess().Id,
      new Uri("https://example.com/"),"key-"+worker,"fixture-"+worker,new Transport(catalog,worker)});
  }
  private static Form Owner(string title,Rectangle bounds){
    var form=new Form{Text=title,StartPosition=FormStartPosition.Manual,Bounds=bounds,BackColor=Color.FromArgb(20,29,42)};
    form.Controls.Add(new Label{Dock=DockStyle.Fill,Text="INSTANCIA DE TESTE\nSem Chrome, sem proxy",TextAlign=ContentAlignment.MiddleCenter,ForeColor=Color.White});
    form.Show();Application.DoEvents();return form;
  }
  private static void SaveBitmap(Control view,string filename){
    using(var bitmap=new Bitmap(view.Width,view.Height)){
      view.DrawToBitmap(bitmap,new Rectangle(0,0,view.Width,view.Height));
      bitmap.Save(filename,System.Drawing.Imaging.ImageFormat.Png);
    }
  }
  public static void Run(string output){
    // Fail the CI test on event-handler exceptions instead of opening modal dialogs.
    Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
    var catalog=new Catalog();
    var area=Screen.PrimaryScreen.WorkingArea;
    if(area.Width<640||area.Height<480)throw new Exception("Insufficient desktop size for isolated test");
    var bounds=new Rectangle(area.Left+40,area.Top+30,260,Math.Min(580,area.Height-75));
    Form a=null,b=null;H2LinksSidebar first=null,second=null;
    try{
      a=Owner("H2ADS fixture A",bounds);
      b=Owner("H2ADS fixture B",new Rectangle(area.Right-bounds.Width-40,bounds.Y,bounds.Width,bounds.Height));
      first=Make(a,catalog,"A");second=Make(b,catalog,"B");
      try{
        Wait(()=>{
          Invoke(first,"Follow");Invoke(second,"Follow");
          return first.Visible&&second.Visible&&first.Width==34&&second.Width==34;
        },"both start collapsed");
      }catch{
        Console.WriteLine("Desktop "+area+"; A owner "+a.Bounds+" visible="+a.Visible+
          "; sidebar "+first.Bounds+" visible="+first.Visible+" expanded="+Get<bool>(first,"expanded")+
          " stopped="+Get<bool>(first,"stopped"));
        Console.WriteLine("B owner "+b.Bounds+" visible="+b.Visible+
          "; sidebar "+second.Bounds+" visible="+second.Visible+" expanded="+Get<bool>(second,"expanded")+
          " stopped="+Get<bool>(second,"stopped"));
        throw;
      }
      Check(!first.Bounds.IntersectsWith(a.Bounds),"collapsed outside owner");
      var mark=Get<Button>(first,"watermarkButton");
      var links=Get<Button>(first,"tab");
      Check(mark.Visible&&mark.Top>=links.Bottom,"watermark tab is below links");
      H2Watermark.SelfTest();
      H2Watermark.VisualFixture(a);
      SaveBitmap(first,System.IO.Path.Combine(output,"lateral-recolhida.png"));
      Get<Button>(first,"tab").PerformClick();
      Wait(()=>first.Width>=220&&!Get<bool>(first,"fetching"),"expand and load");
      Check(!first.Bounds.IntersectsWith(a.Bounds),"expanded outside owner");
      Check(a.Bounds==bounds,"owner dimensions preserved");
      Check(Get<Button>(first,"add").Visible,"expanded add button visible");
      Get<Button>(first,"add").PerformClick();
      Check(Get<bool>(first,"editing"),"add form opens");
      Get<TextBox>(first,"nameField").Text="Link Veiculo";
      Get<TextBox>(first,"urlField").Text=Url;
      Get<ComboBox>(first,"groupField").Text="Veiculos";
      Get<TextBox>(first,"grantField").Text=new string('b',48);
      Get<Button>(first,"saveButton").PerformClick();
      Wait(()=>catalog.Denied==1&&!Get<bool>(first,"saving"),"invalid grant denied");
      Check(catalog.Items.Count==0&&Get<bool>(first,"editing"),"denial preserves catalog and form");
      Get<TextBox>(first,"grantField").Text=Code;
      Get<Button>(first,"saveButton").PerformClick();
      Wait(()=>catalog.Writes==1&&!Get<bool>(first,"saving")&&!Get<bool>(first,"editing"),"authorized global add");
      Check(catalog.Items.Count==1&&catalog.Items[0].group=="VEICULOS","group created");
      // A single expanded sidebar at a time: both owners remain open and
      // the shared catalog is unchanged. Avoid overlapping test windows.
      Console.WriteLine("Closing first sidebar before switching focus to second fixture");
      Get<Button>(first,"fold").PerformClick();
      Wait(()=>first.Width==34&&!Get<bool>(first,"expanded"),"first fixture collapses before switch");
      Application.DoEvents();
      Invoke(second,"Follow");
      Check(Get<Button>(second,"tab").Visible&&second.Visible,"second fixture ready");
      Console.WriteLine("Opening second fixture sidebar");
      Get<Button>(second,"tab").PerformClick();
      Console.WriteLine("Second fixture click returned");
      Wait(()=>Get<H2LinksSidebar.Entry[]>(second,"entries").Length==1&&!Get<bool>(second,"fetching"),"second instance sees global link");
      var list=Get<FlowLayoutPanel>(second,"list");
      var group=FindButton(list,"v VEICULOS");
      Check(group!=null,"group rendered");
      SaveBitmap(second,System.IO.Path.Combine(output,"lateral-expandida.png"));
      group.PerformClick();
      Check(FindButton(list,"COPIAR")==null,"group collapses");
      FindButton(list,"> VEICULOS").PerformClick();
      var copy=FindButton(list,"COPIAR");
      Check(copy!=null,"group expands");
      // Only the disposable hosted test desktop clipboard is used.
      Clipboard.Clear();copy.PerformClick();
      Check(Clipboard.GetText()==Url,"clipboard contains exact URL");
      Wait(()=>second.Width==34&&!Get<bool>(second,"expanded"),"auto-collapse after copy");
      Get<Button>(first,"tab").PerformClick();
      Wait(()=>first.Width>=220&&!Get<bool>(first,"fetching"),"first fixture reopens");
      a.Left+=18;Invoke(first,"Follow");
      Check(a.Width==bounds.Width&&a.Height==bounds.Height&&first.Left==a.Right+2,"sidebar follows move without resize");
      Get<Button>(first,"fold").PerformClick();
      Wait(()=>first.Width==34&&!Get<bool>(first,"expanded"),"manual collapse");
      Check(catalog.Writes==1&&catalog.Reads>=2,"shared fixture and no duplicate writes");
    } finally {
      try{Clipboard.Clear();}catch{}
      if(first!=null){Invoke(first,"StopCompanion");first.Dispose();}
      if(second!=null){Invoke(second,"StopCompanion");second.Dispose();}
      if(a!=null)a.Dispose();if(b!=null)b.Dispose();
    }
  }
}
'@
Add-Type -TypeDefinition ($native + [Environment]::NewLine + $harness) -ReferencedAssemblies $visualRefs
$output=Join-Path $env:RUNNER_TEMP "h2ads-sidebar-ui"
if(-not $env:RUNNER_TEMP){throw "Use this test only on the disposable CI Windows runner"}
New-Item -ItemType Directory -Force -Path $output|Out-Null
[H2LinksUiHarness]::Run($output)
Write-Output "H2ADS: native control interactions passed with simulated global catalog"
