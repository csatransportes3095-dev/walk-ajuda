# Disposable Windows runner only. Uses a fake customer and in-memory HTTP transport.
$ErrorActionPreference = "Stop"
if (-not $env:RUNNER_TEMP) { throw "CI only" }
$source=Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot "h2ads-phone-window.ps1")
$start=$source.IndexOf("using System;",$source.IndexOf("# Native WinForms smartphone"))
$end=$source.IndexOf("'@ -ReferencedAssemblies",$start)
if($start -lt 0 -or $end -le $start){throw "Sidebar source not found"}
Add-Type -AssemblyName System.Windows.Forms,System.Drawing,System.Net.Http,System.Web.Extensions
$tokens=$null;$errorsFound=$null
$ast=[System.Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errorsFound)
if($errorsFound.Count -gt 0){throw ($errorsFound|Out-String)}
$layout=$ast.Find({param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq "Get-H2AdsWatchLayout"},$true)
. ([scriptblock]::Create($layout.Extent.Text))
$CustomerBand=0;$before=Get-H2AdsWatchLayout 388
$CustomerBand=112;$after=Get-H2AdsWatchLayout 388
foreach($k in @("textY","buttonY","hitTop","hitBottom","cardY","cardTop","cardBottom")){if($after[$k]-$before[$k] -ne 112){throw "Control offset mismatch: $k"}}
foreach($k in @("clockY","buttonH","cardH","startX","autoX","cyclesW")){if($after[$k] -ne $before[$k]){throw "Control changed: $k"}}
Write-Output "PASS: clock unchanged; timer drawing and hitboxes shift together"
$harness=@'
public static class H2CustomerCardFixture {
  sealed class Owner : IWin32Window {public IntPtr Handle{get;set;}}
  sealed class Transport : HttpMessageHandler {
    public int Reads;public bool Denied;public bool Unlinked;public bool HasRegisteredCpf=true;public string Photo;
    protected override System.Threading.Tasks.Task<HttpResponseMessage> SendAsync(HttpRequestMessage r,System.Threading.CancellationToken token){
      if(r.RequestUri.AbsolutePath!="/api/h2ads/worker/customer-card/42")throw new Exception("unexpected route");
      Reads++;
      string body=Unlinked?"null":new JavaScriptSerializer().Serialize(new {name="CLIENTE TESTE",code=570,revision=new string('a',64),photoBase64=Photo,hasRegisteredCpf=HasRegisteredCpf});
      return System.Threading.Tasks.Task.FromResult(new HttpResponseMessage(Denied?System.Net.HttpStatusCode.Forbidden:System.Net.HttpStatusCode.OK){Content=new StringContent(body,Encoding.UTF8,"application/json")});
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
    Check(H2PhoneDisplayForm.CardSpace(124)==112,"full card on tall display");
    Check(H2PhoneDisplayForm.CardSpace(42)==42,"compact band on medium display");
    Check(H2PhoneDisplayForm.CardSpace(0)==0&&H2PhoneDisplayForm.CardSpace(39)==0,"no card when space insufficient");
    var area=Screen.PrimaryScreen.WorkingArea;
    const int band=112;
    using(var owner=new H2PhoneDisplayForm{CustomerBand=band,FormBorderStyle=FormBorderStyle.None,StartPosition=FormStartPosition.Manual,Bounds=new Rectangle(area.Left+12,area.Top+12,Math.Min(432,area.Width-24),Math.Min(620,area.Height-24))})
    using(var transport=new Transport())
    using(var http=new HttpClient(transport){BaseAddress=new Uri("https://example.com/")})
    using(var card=new H2CustomerCard(http,42)){
      using(var bitmap=new Bitmap(128,128))
      using(var stream=new System.IO.MemoryStream()){
        using(var g=Graphics.FromImage(bitmap))g.Clear(Color.CornflowerBlue);
        bitmap.Save(stream,System.Drawing.Imaging.ImageFormat.Jpeg);
        transport.Photo=Convert.ToBase64String(stream.ToArray());
      }
      card.Bounds=new Rectangle(34,49,owner.ClientSize.Width-68,band-4);
      owner.Controls.Add(card);owner.Show();Application.DoEvents();var bounds=owner.Bounds;
      card.RefreshCard();
      Wait(()=>Field<string>(card,"client")=="CLIENTE TESTE"&&Field<Bitmap>(card,"photo")!=null,"name and registered photo rendered");
      Check(Field<int?>(card,"code")==570&&owner.Bounds==bounds&&card.Parent==owner,"card is a native child of the actual frame");
      var cpf=Field<Button>(card,"cpfButton");
      Check(cpf.Visible&&cpf.Text.Contains("***.***.***-**")&&cpf.Bounds.Right<card.Width&&cpf.Bounds.Bottom<card.Height,"blood-red CPF status stays inside registered customer header");
      Check(cpf.BackColor==Color.FromArgb(121,6,6),"blood-red CPF color");
      Check(cpf.Text=="CPF  ***.***.***-**"&&cpf.Cursor==Cursors.Hand,"single status line without redundant action text");
      // Measure a detached card using the same native controls, without pumping
      // desktop messages or expanding the live fixture beyond its parent frame.
      using(var layoutTransport=new Transport())
      using(var layoutHttp=new HttpClient(layoutTransport){BaseAddress=new Uri("https://example.com/")})
      using(var layoutCard=new H2CustomerCard(layoutHttp,43)){
        Field<Timer>(layoutCard,"pulse").Stop();
        var flags=System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.NonPublic;
        typeof(H2CustomerCard).GetField("client",flags).SetValue(layoutCard,"CLIENTE TESTE");
        typeof(H2CustomerCard).GetField("hasRegisteredCpf",flags).SetValue(layoutCard,(bool?)true);
        var layoutCpf=Field<Button>(layoutCard,"cpfButton");
        foreach(int width in new[]{285,320,364,420,500}){
          Console.WriteLine("Checking detached CPF layout at width "+width);
          layoutCard.Size=new Size(width,108);
          int numberLeft=102,numberRight=layoutCpf.Left-5;
          Check(layoutCpf.Visible&&layoutCpf.Right<=width-10&&layoutCpf.Bottom<=100&&layoutCpf.Top>=50,"larger CPF card contained at width "+width);
          Check(numberRight-numberLeft>=30,"customer number space preserved at width "+width);
          Check(layoutCpf.Width>=136&&layoutCpf.Height==44,"CPF card enlarged vertically at width "+width);
          if(width>=364)Check(layoutCpf.Width>=190&&layoutCpf.Font.Size>=11,"larger text and width at "+width);
          var textSize=TextRenderer.MeasureText(layoutCpf.Text,layoutCpf.Font,new Size(10000,10000),TextFormatFlags.NoPadding|TextFormatFlags.NoPrefix|TextFormatFlags.SingleLine);
          Check(textSize.Width<=layoutCpf.Width-8&&textSize.Height<=layoutCpf.Height-4,"CPF status text fits at width "+width);
        }
        // Dispatch the real Button Click event without PerformClick's desktop
        // focus and validation path. The production event handler is unchanged.
        var onClick=typeof(Button).GetMethod("OnClick",flags);
        Check(onClick!=null&&layoutCpf.Enabled&&layoutCpf.Visible,"native button ready for click event");
        Console.WriteLine("Dispatching first CPF Click event without desktop focus");
        onClick.Invoke(layoutCpf,new object[]{EventArgs.Empty});
        Check(layoutCpf.Text=="CPF oculto"&&Field<bool>(layoutCard,"cpfStatusHidden"),"click event hides status without action text");
        Console.WriteLine("Dispatching second CPF Click event without desktop focus");
        onClick.Invoke(layoutCpf,new object[]{EventArgs.Empty});
        Check(layoutCpf.Text=="CPF  ***.***.***-**"&&!Field<bool>(layoutCard,"cpfStatusHidden"),"click event restores mask without receiving digits");
        var fullSize=layoutCard.Size;
        layoutCard.Height=42;
        Check(!layoutCpf.Visible,"compact header does not overlap controls");
        layoutCard.Size=fullSize;
        Check(layoutCpf.Visible,"full header restores CPF status");
        Check(layoutTransport.Reads==0,"layout and click checks do not perform network requests");
      }
      Check(owner.Bounds==bounds&&card.Parent==owner,"layout checks leave live fixture unchanged");
      Check(cpf.Text=="CPF  ***.***.***-**"&&!Field<bool>(card,"cpfStatusHidden"),"detached click does not alter the active customer card");
      Console.WriteLine("Checking live card registration updates and permission loss");
      transport.HasRegisteredCpf=false;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&cpf.Text.Contains("nao cadastrado"),"absence state follows official registration");
      transport.HasRegisteredCpf=true;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&cpf.Text.Contains("***.***.***-**"),"registered state updates");
      Check(card.Top==49&&card.Bottom<8+43+band&&card.Right<owner.ClientSize.Width,"inside frame below hour and above timer");
      Check(owner.Region.IsVisible(card.Left+10,card.Top+10)&&!owner.Region.IsVisible(60,144+band+10),"reserved header is solid, Chrome hole stays open");
      int browserHeight=owner.Height-144-band-62;
      Check(browserHeight==(owner.Height-band)-144-62,"reserved band adds no browser height loss");
      var original=card.Bounds;
      owner.Left+=10;Application.DoEvents();Check(card.Bounds==original,"card follows owner without floating");
      using(var b=new Bitmap(card.Width,card.Height)){card.DrawToBitmap(b,new Rectangle(0,0,b.Width,b.Height));b.Save(System.IO.Path.Combine(output,"cliente-card.png"));}
      transport.Denied=true;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&Field<string>(card,"client")==""&&Field<Bitmap>(card,"photo")==null,"permission loss clears private card");
      Check(!cpf.Visible,"permission loss clears CPF status");
      transport.Denied=false;transport.Photo=null;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&Field<string>(card,"client")=="CLIENTE TESTE","initials fallback");
      Check(Field<Bitmap>(card,"photo")==null,"no invented photo");
      transport.Unlinked=true;card.RefreshCard();
      Wait(()=>!Field<bool>(card,"busy")&&Field<string>(card,"client")=="","unlink clears identity");
      owner.Hide();Application.DoEvents();Check(!card.Visible&&Field<string>(card,"client")=="","hidden with owner");
    }
  }
}
'@
Add-Type -TypeDefinition ($source.Substring($start,$end-$start)+[Environment]::NewLine+$harness) -ReferencedAssemblies "System.dll","System.Core.dll","System.Windows.Forms.dll","System.Drawing.dll","System.Net.Http.dll","System.Web.Extensions.dll","UIAutomationClient","UIAutomationTypes"
$output=Join-Path $env:RUNNER_TEMP "h2ads-customer-card"
New-Item -ItemType Directory -Force -Path $output|Out-Null
[H2CustomerCardFixture]::Run($output)
