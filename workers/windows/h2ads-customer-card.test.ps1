# Disposable Windows runner only. Uses a fake customer and in-memory HTTP transport.
$ErrorActionPreference = "Stop"
if (-not $env:RUNNER_TEMP) { throw "CI only" }
$source=Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot "h2ads-phone-window.ps1")
$start=$source.IndexOf("using System;")
$end=$source.IndexOf("'@ -ReferencedAssemblies",$start)
if($start -lt 0 -or $end -le $start){throw "Sidebar source not found"}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Net.Http,System.Web.Extensions
$harness=@'
public static class H2CustomerCardFixture {
  sealed class Owner : IWin32Window {public IntPtr Handle{get;set;}}
  sealed class Transport : HttpMessageHandler {
    public int Reads;public bool Denied;public bool Unlinked;public string Photo;
    protected override System.Threading.Tasks.Task<HttpResponseMessage> SendAsync(HttpRequestMessage r,System.Threading.CancellationToken token){
      if(r.RequestUri.AbsolutePath!="/api/h2ads/worker/customer-card/42")throw new Exception("unexpected route");
      Reads++;
      string body=Unlinked?"null":new JavaScriptSerializer().Serialize(new {name="CLIENTE TESTE",code=570,revision=new string('a',64),photoBase64=Photo});
      return System.Threading.Tasks.Task.FromResult(new HttpResponseMessage(Denied?HttpStatusCode.Forbidden:HttpStatusCode.OK){Content=new StringContent(body,Encoding.UTF8,"application/json")});
    }
  }
  static T Field<T>(H2CustomerCard card,string name){
    return (T)typeof(H2CustomerCard).GetField(name,System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic).GetValue(card);
  }
  static void Check(bool value,string label){if(!value)throw new Exception(label);Console.WriteLine("PASS: "+label);}
  static void Wait(Func<bool> value,string label){
    var end=DateTime.UtcNow.AddSeconds(8);
    while(!value()&&DateTime.UtcNow<end){Application.DoEvents();System.Threading.Thread.Sleep(20);}
    Check(value(),label);
  }
  public static void Run(string output){
    Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
    Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
    var desk=new Rectangle(0,0,1200,900);var phone=new Rectangle(100,150,400,700);
    var top=H2CustomerCard.Position(phone,desk,Rectangle.Empty);
    Check(top.Bottom<phone.Top&&!top.IntersectsWith(phone),"card above when room");
    Check(top.Width==phone.Width-18&&top.Bottom==phone.Top-2&&top.Height==106,"card spans frame and sits flush above it");
    var narrow=new Rectangle(0,0,900,780);phone=new Rectangle(10,20,420,740);
    var links=new Rectangle(432,32,34,158);
    var side=H2CustomerCard.Position(phone,narrow,links);
    Check(!side.IsEmpty&&!side.IntersectsWith(phone)&&!side.IntersectsWith(links),"card avoids collapsed links");
    links=new Rectangle(432,32,300,740);
    Check(H2CustomerCard.Position(phone,narrow,links).IsEmpty,"hide when no room without resizing");
    var area=Screen.PrimaryScreen.WorkingArea;
    using(var owner=new Form{StartPosition=FormStartPosition.Manual,Bounds=new Rectangle(area.Left+12,area.Top+130,Math.Min(420,area.Width-24),Math.Min(520,area.Height-160))})
    using(var transport=new Transport())
    using(var http=new HttpClient(transport){BaseAddress=new Uri("https://example.com/")})
    using(var card=new H2CustomerCard(http,42)){
      using(var bitmap=new Bitmap(128,128))
      using(var stream=new System.IO.MemoryStream()){
        using(var g=Graphics.FromImage(bitmap))g.Clear(Color.CornflowerBlue);
        bitmap.Save(stream,System.Drawing.Imaging.ImageFormat.Jpeg);
        transport.Photo=Convert.ToBase64String(stream.ToArray());
      }
      owner.Show();Application.DoEvents();var bounds=owner.Bounds;
      card.Follow(bounds,area,Rectangle.Empty,new Owner{Handle=owner.Handle});
      Wait(()=>Field<string>(card,"client")=="CLIENTE TESTE"&&Field<Bitmap>(card,"photo")!=null,"name and registered photo rendered");
      Check(Field<int?>(card,"code")==570&&owner.Bounds==bounds&&!card.Bounds.IntersectsWith(bounds),"code and owner size unchanged");
      Check(card.Width==Math.Min(480,bounds.Width-18)&&card.Bottom==bounds.Top-2,"wide card positioned tightly above original frame");
      Check(card.Region!=null&&!card.Region.IsVisible(0,0)&&!card.Region.IsVisible(card.Width-1,0)&&card.Region.IsVisible(card.Width/2,card.Height/2),"native rounded window shape");
      using(var b=new Bitmap(card.Width,card.Height)){card.DrawToBitmap(b,new Rectangle(0,0,b.Width,b.Height));b.Save(System.IO.Path.Combine(output,"cliente-card.png"));}
      transport.Denied=true;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&Field<string>(card,"client")==""&&Field<Bitmap>(card,"photo")==null,"permission loss clears private card");
      transport.Denied=false;transport.Photo=null;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&Field<string>(card,"client")=="CLIENTE TESTE","initials fallback");
      Check(Field<Bitmap>(card,"photo")==null,"no invented photo");
      transport.Unlinked=true;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&Field<string>(card,"client")=="","unlink clears identity");
      card.HideCard();Check(!card.Visible,"hidden with owner");
    }
  }
}
'@
Add-Type -TypeDefinition ($source.Substring($start,$end-$start)+[Environment]::NewLine+$harness) -ReferencedAssemblies "System.dll","System.Core.dll","System.Windows.Forms.dll","System.Drawing.dll","System.Net.Http.dll","System.Web.Extensions.dll"
$output=Join-Path $env:RUNNER_TEMP "h2ads-customer-card"
New-Item -ItemType Directory -Force -Path $output|Out-Null
[H2CustomerCardFixture]::Run($output)
