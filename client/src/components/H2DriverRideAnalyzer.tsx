import {useEffect,useRef,useState} from "react";
import {trpc} from "@/lib/trpc";
import {driverToday,driverNumber,estimateDriverRide,driverOperationalDuplicateDates} from "@shared/h2DriverCockpit";
import {TabsContent} from "@/components/ui/tabs";

// Mount only after the first visit, then keep the financial guard and
// in-flight result alive while other modules are selected.
export function H2DriverRidePanel({active,token,onRegistered,className}:{active:boolean;token:string;onRegistered:()=>void|Promise<unknown>;className?:string}){
  const [visited,setVisited]=useState(active);
  useEffect(()=>{if(active)setVisited(true);},[active]);
  return <TabsContent value="analisador" forceMount hidden={!active} aria-hidden={!active} style={active?undefined:{display:"none"}} className={(className||"")+" data-[state=inactive]:!hidden"}>
    {(active||visited)&&<H2DriverRideAnalyzer key={token} token={token} onRegistered={onRegistered}/>}
  </TabsContent>;
}
export function H2DriverRideAnalyzer({token,onRegistered}:{token:string;onRegistered:()=>void|Promise<unknown>}) {
  const today = driverToday();
  const todayMonth = today.slice(0, 7);

  // Configuração do veículo
  const vehicleQuery=trpc.spreadsheet.getVehicleConfig.useQuery({ token }, { enabled: !!token });
  const {data:vehicleConfig,refetch:refetchConfig}=vehicleQuery;
  const saveConfigMut = trpc.spreadsheet.saveVehicleConfig.useMutation({ onSuccess: () => { refetchConfig(); setEditingConfig(false); } });

  const acceptRideMut=trpc.spreadsheet.acceptRide.useMutation({retry:false});
  const registerLock=useRef(false);
  const [registering,setRegistering]=useState(false);
  const [registerError,setRegisterError]=useState("");
  const [registerSuccess,setRegisterSuccess]=useState(false);
  const [uncertain,setUncertain]=useState(false);

  // Buscar gastos do dia para combustível
  const expensesQuery=trpc.spreadsheet.getExpensesByMonth.useQuery({token,month:todayMonth},{enabled:!!token});
  const operationalQuery=trpc.spreadsheet.getOperationalByMonth.useQuery({token,month:todayMonth},{enabled:!!token});
  const expensesMonth=expensesQuery.data,operationalMonth=operationalQuery.data;
  const todayExpenses=Array.isArray(expensesMonth)?expensesMonth.filter((e:any)=>String(e.date).slice(0,10)===today):[];
  const todayFuel=todayExpenses.reduce((sum:number,e:any)=>sum+(driverNumber(e.fuel,true)??NaN),0);
  const costQueries=[expensesQuery,operationalQuery,vehicleQuery];
  const costsFailed=costQueries.some(q=>q.isError);
  const costsLoading=!costsFailed&&costQueries.some(q=>q.isPending||q.isFetching);
  const costDataConfirmed=!costsFailed&&!costsLoading&&Array.isArray(expensesMonth)&&Array.isArray(operationalMonth)&&vehicleConfig!==undefined;
  const retryCosts=()=>{void Promise.allSettled(costQueries.map(q=>q.refetch()));};

  // Buscar ganhos do dia para resumo
  const earningsQuery=trpc.spreadsheet.getEarningsByMonth.useQuery({ token, month: todayMonth }, { enabled: !!token });
  const {data:earningsMonth}=earningsQuery;
  const todayEarnings = (earningsMonth || []).filter((e: any) => String(e.date).slice(0, 10) === today);

  // Estado do formulário de corrida
  const [platform, setPlatform] = useState<'uber' | 'ninetynine' | 'indrive' | 'particular' | 'deliveries'>('uber');
  const [fareValue, setFareValue] = useState('');
  const [pickupKm, setPickupKm] = useState('');
  const [tripKm, setTripKm] = useState('');
  const [duration, setDuration] = useState('');
  const [extraCost, setExtraCost] = useState('');
  const [analysisError, setAnalysisError] = useState('');
  const [analysisSnapshot, setAnalysisSnapshot] = useState<string|null>(null);

  // Estado de configuração do veículo
  const [editingConfig, setEditingConfig] = useState(false);
  const [cfgName, setCfgName] = useState('');
  const [cfgKmL, setCfgKmL] = useState('');
  const [cfgFuelPrice, setCfgFuelPrice] = useState('');
  const [cfgTank, setCfgTank] = useState('');
  const [cfgMinKm, setCfgMinKm] = useState('');

  useEffect(() => {
    if (vehicleConfig) {
      setCfgName(vehicleConfig.vehicleName || 'Meu Veículo');
      setCfgKmL(vehicleConfig.kmPerLiter || '10');
      setCfgFuelPrice(vehicleConfig.fuelPricePerLiter || '6');
      setCfgTank(vehicleConfig.tankCapacityLiters || '50');
      setCfgMinKm(vehicleConfig.minRatePerKm || '2');
    }
  }, [vehicleConfig]);

  // A confirmed absent configuration can use the existing reference values.
  // A failed/loading query, malformed value or ambiguous daily snapshot cannot.
  const kmPerLiter=driverNumber(vehicleConfig?.kmPerLiter??'10')??NaN;
  const fuelPrice=driverNumber(vehicleConfig?.fuelPricePerLiter??'6')??NaN;
  const minRatePerKm=driverNumber(vehicleConfig?.minRatePerKm??'2')??NaN;
  const costPerKm=fuelPrice/kmPerLiter;
  const ambiguousOperational=driverOperationalDuplicateDates(operationalMonth).length>0;
  const monthKm=(operationalMonth||[]).reduce((sum:number,row:any)=>{
    const initial=driverNumber(row.kmInitial),final=driverNumber(row.kmFinal);
    return initial===null||final===null||initial<0||final<initial?NaN:sum+final-initial;
  },0);
  const otherMonthlyCosts=(expensesMonth||[]).reduce((sum:number,row:any)=>sum+['carRental','maintenance','oilChange','washing','insurance','internetPhone','food','parking','tolls','financing','fines','accessories','otherExpenses'].reduce((inner,key)=>inner+(driverNumber(row[key],true)??NaN),0),0);
  const missingDistance=costDataConfirmed&&Number.isFinite(otherMonthlyCosts)&&otherMonthlyCosts!==0&&monthKm<=0;
  const invalidCosts=costDataConfirmed&&(!Number.isFinite(monthKm)||!Number.isFinite(otherMonthlyCosts)||!Number.isFinite(costPerKm)||kmPerLiter<=0||fuelPrice<=0||!Number.isFinite(minRatePerKm)||minRatePerKm<=0||otherMonthlyCosts<0);
  const historicalOtherCostPerKm=monthKm>0?otherMonthlyCosts/monthKm:0;
  const realCostPerKm=costPerKm+historicalOtherCostPerKm;
  const costReady=costDataConfirmed&&!ambiguousOperational&&!missingDistance&&!invalidCosts;
  // Discard the old estimate after any loss of reliable cost data.
  useEffect(()=>{if(!costReady)setAnalysisSnapshot(null);},[costReady]);

  // The estimate remains local and is valid only for the exact inputs shown.
  const scenario={fare:fareValue,pickup:pickupKm,trip:tripKm,minutes:duration,extras:extraCost,costPerKm:realCostPerKm,fuelPerKm:costPerKm,targetPerKm:minRatePerKm};
  const scenarioKey=JSON.stringify([today,platform,scenario]);
  const analysis=costReady&&analysisSnapshot===scenarioKey?estimateDriverRide(scenario):null;
  function calcAnalysis(){
    const next=estimateDriverRide(scenario);
    if(registerLock.current||uncertain||!costReady)return;
    setRegisterSuccess(false);
    setAnalysisSnapshot(next?scenarioKey:null);
    setAnalysisError(next?"":"Informe valor e distância válidos e confira o consumo, combustível e custos. Se informar tempo, ele deve ser positivo.");
  }
  async function registerRide(){
    if(!analysis||!costReady||registerLock.current||uncertain)return;
    const fare=driverNumber(fareValue),pickup=driverNumber(pickupKm,true),trip=driverNumber(tripKm);
    if(fare===null||pickup===null||trip===null||fare<=0||pickup<0||trip<=0)return;
    const amount=fare.toFixed(2),pickupValue=pickup.toFixed(2),tripValue=trip.toFixed(2);
    if(Number(amount)!==fare||Number(pickupValue)!==pickup||Number(tripValue)!==trip){
      setRegisterError("Informe valor e distâncias com até duas casas decimais.");return;
    }
    if(!window.confirm("Registrar o ganho de R$ "+amount.replace(".",",")+" e somar "+analysis.totalKm.toFixed(2).replace(".",",")+" km e uma corrida em Operacional?"))return;
    registerLock.current=true;setRegistering(true);setRegisterError("");setRegisterSuccess(false);
    try{
      const result=await acceptRideMut.mutateAsync({token,date:today,platform,fareValue:amount,pickupKm:pickupValue,tripKm:tripValue,note:analysis.score});
      if(!result?.success)throw Error("Resultado não confirmado.");
      setAnalysisSnapshot(null);setFareValue("");setPickupKm("");setTripKm("");setDuration("");setExtraCost("");
      setRegisterSuccess(true);
    }catch(error){
      setAnalysisSnapshot(null);setUncertain(true);
      setRegisterError((error instanceof Error?error.message+" ":"")+"Confira Ganhos e Operacional antes de tentar outro registro. Não repita uma corrida cujo resultado seja incerto.");
    }finally{
      // A cache refresh failure is never represented as a failed write.
      try{await onRegistered();}catch{}
      registerLock.current=false;setRegistering(false);
    }
  }

  const platformLabels: Record<string, string> = { uber: 'Uber', ninetynine: '99', indrive: 'InDrive', particular: 'Particular', deliveries: 'Entregas' };
  const todayTotal = todayEarnings.reduce((sum: number, row: any) => sum + ['uber','ninetynine','indrive','particular','deliveries','tips','otherEarnings'].reduce((s, k) => s + parseFloat(row[k] || '0'), 0), 0);

  return (
    <fieldset disabled={registering} className="min-w-0 space-y-4 animate-in fade-in-0 slide-in-from-bottom-1 duration-200">
      {/* Resumo do dia */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-emerald-900/30 border border-emerald-500/30 rounded-xl p-3 text-center">
          <p className="text-xs text-emerald-400/70 mb-1">Ganhos Hoje</p>
          <p className="text-xl font-bold text-emerald-400">{earningsQuery.isError||earningsQuery.isPending||!Array.isArray(earningsMonth)||!Number.isFinite(todayTotal)?"—":todayTotal.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>
        </div>
        <div className="bg-orange-900/30 border border-orange-500/30 rounded-xl p-3 text-center">
          <p className="text-xs text-orange-400/70 mb-1">Combustível Hoje</p>
          <p className="text-xl font-bold text-orange-400">{expensesQuery.isError||expensesQuery.isPending||!Array.isArray(expensesMonth)||!Number.isFinite(todayFuel)?"—":todayFuel.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>
          {costReady&&todayFuel > 0 && <p className="text-[10px] text-orange-400/50">R$ {costPerKm.toFixed(2)}/km</p>}
        </div>
      </div>

      {/* Configuração do veículo */}
      <div className="bg-card/60 border border-border rounded-xl p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-orange-400">🚗 {vehicleConfig?.vehicleName || 'Meu Veículo'}</h3>
          <button onClick={() => setEditingConfig(!editingConfig)} className="text-xs text-muted-foreground hover:text-foreground border border-border rounded-lg px-2 py-1">
            {editingConfig ? 'Cancelar' : '⚙️ Configurar'}
          </button>
        </div>
        {!editingConfig ? (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div><p className="text-xs text-muted-foreground">Consumo</p><p className="text-sm font-bold text-white">{kmPerLiter} km/L</p></div>
            <div><p className="text-xs text-muted-foreground">Combustível</p><p className="text-sm font-bold text-white">R$ {fuelPrice.toFixed(2)}/L</p></div>
            <div><p className="text-xs text-muted-foreground">Meta/km</p><p className="text-sm font-bold text-white">R$ {minRatePerKm.toFixed(2)}</p></div>
          </div>
        ) : (
          <div className="space-y-2">
            <input className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm" placeholder="Nome do veículo" value={cfgName} onChange={e => setCfgName(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <input className="bg-background border border-border rounded-lg px-3 py-2 text-sm" placeholder="km/L (ex: 10)" value={cfgKmL} onChange={e => setCfgKmL(e.target.value)} />
              <input className="bg-background border border-border rounded-lg px-3 py-2 text-sm" placeholder="R$/L (ex: 6.00)" value={cfgFuelPrice} onChange={e => setCfgFuelPrice(e.target.value)} />
              <input className="bg-background border border-border rounded-lg px-3 py-2 text-sm" placeholder="Tanque (L)" value={cfgTank} onChange={e => setCfgTank(e.target.value)} />
              <input className="bg-background border border-border rounded-lg px-3 py-2 text-sm" placeholder="Meta R$/km (ex: 2)" value={cfgMinKm} onChange={e => setCfgMinKm(e.target.value)} />
            </div>
            <button
              onClick={() => saveConfigMut.mutate({ token, vehicleName: cfgName, kmPerLiter: cfgKmL, fuelPricePerLiter: cfgFuelPrice, tankCapacityLiters: cfgTank, minRatePerKm: cfgMinKm })}
              disabled={saveConfigMut.isPending}
              className="w-full bg-orange-600 hover:bg-orange-500 text-white rounded-lg py-2 text-sm font-bold"
            >
              {saveConfigMut.isPending ? 'Salvando...' : 'Salvar Configuração'}
            </button>
          </div>
        )}
      </div>

      {/* Formulário de análise */}
      <div className="bg-card/60 border border-border rounded-xl p-4 space-y-3">
        <h3 className="text-base font-bold text-white">Vale a pena aceitar esta corrida?</h3><p className="text-xs text-slate-400">Use o valor líquido recebido do aplicativo. O cálculo é uma estimativa local; não aceita corrida automaticamente.</p>

        {/* Plataforma */}
        <div className="grid grid-cols-5 gap-1">
          {(['uber','ninetynine','indrive','particular','deliveries'] as const).map(p => (
            <button key={p} onClick={() => setPlatform(p)}
              className={`py-2 rounded-lg text-[10px] font-bold border transition-all ${platform === p ? 'bg-orange-500 border-orange-400 text-white' : 'bg-background border-border text-muted-foreground'}`}>
              {platformLabels[p]}
            </button>
          ))}
        </div>

        {/* Campos */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="driver-fare" className="text-xs text-muted-foreground mb-1 block">Valor líquido (R$)</label>
            <input className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm" id="driver-fare" inputMode="decimal" placeholder="35,00" value={fareValue} onChange={e => setFareValue(e.target.value)} />
          </div>
          <div>
            <label htmlFor="driver-pickup" className="text-xs text-muted-foreground mb-1 block">Busca (km)</label>
            <input className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm" id="driver-pickup" inputMode="decimal" placeholder="3,0" value={pickupKm} onChange={e => setPickupKm(e.target.value)} />
          </div>
          <div>
            <label htmlFor="driver-trip" className="text-xs text-muted-foreground mb-1 block">Viagem (km)</label>
            <input className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm" id="driver-trip" inputMode="decimal" placeholder="12,0" value={tripKm} onChange={e => setTripKm(e.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="text-xs text-slate-300">Tempo total (min, opcional)<input inputMode="decimal" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-base" placeholder="35" value={duration} onChange={e=>setDuration(e.target.value)}/></label>
          <label className="text-xs text-slate-300">Extras não incluídos no custo/km (R$, opcional)<input inputMode="decimal" className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-base" placeholder="0" value={extraCost} onChange={e=>setExtraCost(e.target.value)}/></label>
        </div>
        {costDataConfirmed&&!vehicleConfig&&<p className="text-xs text-amber-300">Consumo e preço de combustível de referência. Configure seu veículo antes de confiar na estimativa.</p>}
        {costsLoading?<p role="status" className="text-xs text-slate-300">Carregando custos e configuração do veículo…</p>:!costDataConfirmed?<div role="alert" className="space-y-2 text-xs text-amber-200"><p>Não foi possível confirmar os custos da corrida. O cálculo e o registro ficam bloqueados até carregar os dados.</p><button type="button" onClick={retryCosts} className="min-h-10 rounded-md border border-amber-300/40 px-3 py-2">Tentar novamente — Custos</button></div>:ambiguousOperational?<p role="alert" className="text-xs text-amber-200">Há registros operacionais repetidos no mês. Revise-os em Operacional antes de calcular ou registrar outra corrida.</p>:invalidCosts?<p role="alert" className="text-xs text-amber-200">Há valores de custo, veículo ou quilometragem inválidos. Revise os dados antes de calcular.</p>:missingDistance?<p role="alert" className="text-xs text-amber-200">Há gastos registrados sem quilometragem mensal suficiente para rateá-los. Preencha Operacional antes de calcular.</p>:!(monthKm>0)?<p className="text-xs text-slate-400">Sem quilometragem histórica ou outros custos registrados neste mês. A estimativa considera combustível e extras informados; registre os custos reais quando disponíveis.</p>:null}
        <button type="button" disabled={registering||uncertain||!costReady} onClick={calcAnalysis} className="w-full rounded-xl bg-cyan-300 py-3 text-sm font-bold text-slate-950 hover:bg-cyan-200 disabled:opacity-50">Calcular rentabilidade</button>
        {analysisError&&<p role="alert" className="text-xs text-amber-300">{analysisError}</p>}
        {registerSuccess&&<p role="status" className="text-sm text-emerald-300">Corrida registrada em Ganhos e Operacional.</p>}
        {registerError&&<p role="alert" className="text-sm text-amber-200">{registerError}</p>}
        {uncertain&&<button type="button" onClick={()=>{setUncertain(false);setRegisterError("");}} className="min-h-11 w-full rounded-lg border border-slate-600 px-3 text-sm text-slate-200">Conferi o histórico</button>}
      </div>

      {/* Resultado da análise */}
      {analysis && (
        <div className="border-2 rounded-xl p-4 space-y-3" style={{ borderColor: analysis.color + '60', background: analysis.color + '10' }}>
          <div>
            <p className="text-sm font-semibold text-slate-300">Resultado estimado</p>
            <p className="mt-1 text-2xl font-bold" style={{color:analysis.color}}>{analysis.label}</p>
            <p className="text-xs text-slate-400">Inclui busca, viagem, custos registrados e extras informados.</p>
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="bg-background/50 rounded-lg p-2">
              <p className="text-xs text-muted-foreground">Total km</p>
              <p className="font-bold">{analysis.totalKm.toFixed(1)} km</p>
            </div>
            <div className="bg-background/50 rounded-lg p-2">
              <p className="text-xs text-muted-foreground">R$/km</p>
              <p className="font-bold">R$ {analysis.ratePerKm.toFixed(2)}</p>
            </div>
            <div className="bg-background/50 rounded-lg p-2">
              <p className="text-xs text-muted-foreground">Combustível</p>
              <p className="font-bold text-orange-400">- R$ {analysis.fuelCost.toFixed(2)}</p>
            </div>
            <div className="bg-background/50 rounded-lg p-2">
              <p className="text-xs text-muted-foreground">Custo real estimado</p>
              <p className="font-bold text-amber-300">R$ {analysis.operatingCost.toFixed(2)}</p>
              <p className="text-[10px] text-muted-foreground">R$ {analysis.realCostPerKm.toFixed(2)}/km</p>
            </div>
            <div className="bg-background/50 rounded-lg p-2">
              <p className="text-xs text-muted-foreground">Saldo estimado</p>
              <p className={`font-bold ${analysis.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>R$ {analysis.netProfit.toFixed(2)}</p>
            </div>
            <div className="bg-background/50 rounded-lg p-2"><p className="text-xs text-muted-foreground">Líquido/hora</p><p className="font-bold">{analysis.netHourly===null?"—":"R$ "+analysis.netHourly.toFixed(2)}</p></div>
            <div className="bg-background/50 rounded-lg p-2"><p className="text-xs text-muted-foreground">Valor para não ter prejuízo</p><p className="font-bold">R$ {analysis.operatingCost.toFixed(2)}</p></div>
          </div>

          <button type="button" onClick={()=>void registerRide()} disabled={registering||uncertain||!costReady} className="w-full rounded-xl bg-cyan-300 py-3 text-sm font-bold text-slate-950 disabled:opacity-50">{registering?"Registrando…":"Registrar corrida — "+platformLabels[platform]}</button>
          <p className="text-xs text-slate-300">O registro confirmado inclui ganho, distância e uma corrida em Operacional. O tempo e os extras são usados apenas na estimativa.</p>
        </div>
      )}

      {/* Dica */}
      <div className="bg-muted/20 border border-border/50 rounded-xl p-3 text-xs text-muted-foreground">
        <p className="font-semibold mb-1">💡 Como funciona</p>
        <p>O cálculo usa sua configuração do veículo e os gastos registrados. Calcular não grava dados; somente a confirmação de Registrar corrida faz o lançamento. Não use enquanto estiver dirigindo.</p>
      </div>
    </fieldset>
  );
}
