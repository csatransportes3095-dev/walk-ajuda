import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const out='/tmp/h2-driver-cockpit-evidence',root=process.cwd();
const {chromium}=await import(pathToFileURL(path.join(process.env.DRIVER_UI_TOOLS,'node_modules/playwright/index.mjs')).href);
await fs.mkdir(out,{recursive:true});
const mock=String.raw`
import {useState} from 'react';
const fixtures={
  '2026-12':{earnings:[{date:'2026-12-28',uber:'100.00'}],expenses:[{date:'2026-12-28',fuel:'30.00'}],operational:[{date:'2026-12-28',kmInitial:'0',kmFinal:'50',timeInitial:'23:00',timeFinal:'01:00',rideCount:2}]},
  '2027-01':{earnings:[{date:'2027-01-02',uber:'80.00'}],expenses:[{date:'2027-01-02',fuel:'10.00'}],operational:[{date:'2027-01-02',kmInitial:'50',kmFinal:'80',timeInitial:'10:00',timeFinal:'11:00',rideCount:1}]},
};
const flag=new URLSearchParams(location.search);
function query(kind,period){
  return {useQuery(input,opts){
    const [recovered,setRecovered]=useState(false);
    const enabled=opts.enabled!==false,failed=enabled&&!recovered&&((flag.has('error')&&kind==='earnings')||(kind==='operational'&&(flag.has('operror')||(flag.has('previousoperror')&&input.month==='2026-12')))||(flag.has('expenseerror')&&kind==='expenses')||(flag.has('vehicleerror')&&kind==='vehicle'));
    const pending=enabled&&!recovered&&((flag.has('loading')&&kind==='earnings')||(flag.has('oploading')&&kind==='operational')||(flag.has('expenseloading')&&kind==='expenses')||(flag.has('vehicleloading')&&kind==='vehicle'));
    let data;
    if(enabled&&!failed&&!pending){
      if(period==='year')data=input.year==='2027'?(kind==='earnings'?[...fixtures['2027-01'].earnings,{date:'2027-02-01',uber:'100'}]:[...fixtures['2027-01'].expenses,{date:'2027-02-01',fuel:'20'}]):fixtures['2026-12'][kind];
      else if(kind==='goals')data={monthlyGoal:'300'};
      else if(kind==='vehicle')data={vehicleName:'Veículo teste',kmPerLiter:'10',fuelPricePerLiter:'6',tankCapacityLiters:'50',minRatePerKm:'2'};
      else data=fixtures[input.month]?.[kind]||[];
      if(kind==='operational'&&flag.has('opduplicate')&&data.length)data=[...data,{...data[0],id:999}];
      if(flag.has('emptycosts')&&(kind==='operational'||kind==='expenses'))data=[];
      if(flag.has('missingkm')&&kind==='operational')data=[];
      if(flag.has('missingkm')&&kind==='expenses')data=[{date:input.month+'-01',maintenance:'100'}];
    }
    return {data,isError:failed,isPending:pending,refetch:async()=>{window.retries=(window.retries||0)+1;window.retryQueries=[...(window.retryQueries||[]),{kind,month:input.month}];if(flag.has('retryrecover'))setRecovered(true);return{data};}};
  }};
}
const mutation={useMutation:()=>({isPending:false,mutateAsync:async()=>{window.writes=(window.writes||0)+1;throw Error('No financial writes in browser fixture');}})};
export const trpc={spreadsheet:{getEarningsByMonth:query('earnings','month'),getExpensesByMonth:query('expenses','month'),getOperationalByMonth:query('operational','month'),getGoalsByMonth:query('goals','month'),getEarningsByYear:query('earnings','year'),getExpensesByYear:query('expenses','year'),exportBackup:query('backup','month'),restoreBackup:mutation,deleteAllData:mutation,getVehicleConfig:query('vehicle','month'),saveVehicleConfig:mutation,acceptRide:{useMutation:()=>({isPending:false,mutateAsync:async input=>{window.fixtureRideCalls=[...(window.fixtureRideCalls||[]),input];if(flag.has('ridewait'))await new Promise(resolve=>{window.releaseRide=resolve;});if(flag.has('rideerror'))throw Error('Falha simulada');return{success:true};}})}}};
`;
const bundle=await build({
 stdin:{contents:`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {SpreadsheetInsightsPanel} from './client/src/components/SpreadsheetInsightsPanel';
import {H2DriverModuleNav} from './client/src/components/H2DriverModuleNav';
import {H2DriverEntryForm} from './client/src/components/H2DriverEntryForm';
import {H2DriverHistory} from './client/src/components/H2DriverHistory';
import {H2DriverRideAnalyzer,H2DriverRidePanel} from './client/src/components/H2DriverRideAnalyzer';
import {Tabs,TabsContent} from './client/src/components/ui/tabs';
function App(){const [month,setMonth]=useState('2027-01'),[tab,setTab]=useState('gastos');return <main className="mx-auto max-w-7xl bg-[#09111c] p-3 text-white"><SpreadsheetInsightsPanel token="fixture-not-real" selectedMonth={month} onSelectedMonthChange={setMonth} onDataChanged={()=>{}}/><Tabs value={tab} onValueChange={setTab}><H2DriverModuleNav/>{['gastos','ganhos','operacional','metas','analisador','graficos','particular','emprestimos'].map(x=><TabsContent key={x} value={x}><div data-testid="module-content">{x}</div></TabsContent>)}</Tabs></main>}
function EntryFixture(){const [date,setDate]=useState('2027-01-02'),[values,setValues]=useState({fuel:'',food:'',parking:''});return <main className="bg-[#09111c] p-3"><H2DriverEntryForm kind="expense" date={date} onDate={setDate} categories={[{key:'fuel',label:'Combustível',total:30},{key:'food',label:'Alimentação',total:10},{key:'parking',label:'Estacionamento',total:0}].map(c=>({...c,value:values[c.key]}))} onValue={(key,value)=>setValues(v=>({...v,[key]:value}))} busy={false} onSubmit={async amounts=>{window.fixtureEntries=[...(window.fixtureEntries||[]),amounts];setValues({fuel:'',food:'',parking:''});}}/></main>}
function HistoryFixture(){const [rows,setRows]=useState([{id:1,date:'2027-01-02',fuel:'45.50',food:'12.30'},{id:2,date:'2027-01-02',fuel:'-5.00',food:'0'}]);return <main className="bg-[#09111c] p-3"><H2DriverHistory kind="expense" rows={rows} labels={{fuel:'Combustível',food:'Alimentação'}} month="2027-01" loading={false} failed={false} busy={false} onEdit={row=>{window.edited=row.id;}} onDelete={async id=>{window.fixtureDeleted=[...(window.fixtureDeleted||[]),id];setRows(old=>old.filter(row=>String(row.id)!==id));}}/></main>}
function RideTabsFixture(){const [tab,setTab]=useState('analisador');return <Tabs value={tab} onValueChange={setTab}><H2DriverModuleNav/><TabsContent value="ganhos"><p>Histórico de ganhos fictício</p></TabsContent><H2DriverRidePanel active={tab==='analisador'} token="fixture-not-real" onRegistered={()=>{window.rideRefresh=(window.rideRefresh||0)+1;}}/></Tabs>}
createRoot(document.getElementById('root')).render(location.pathname==='/entry-fixture'?<EntryFixture/>:location.pathname==='/history-fixture'?<HistoryFixture/>:location.pathname==='/ride-tabs-fixture'?<RideTabsFixture/>:location.pathname==='/ride-fixture'?<H2DriverRideAnalyzer token="fixture-not-real" onRegistered={()=>{window.rideRefresh=(window.rideRefresh||0)+1;}}/>:<App/>);
`,resolveDir:root,sourcefile:'driver-cockpit-harness.tsx',loader:'tsx'},
 bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},tsconfig:'tsconfig.json',
 plugins:[{name:'synthetic-driver-data',setup(b){b.onResolve({filter:/^@\/lib\/trpc$/},()=>({path:'fixture',namespace:'mock-trpc'}));b.onLoad({filter:/.*/,namespace:'mock-trpc'},()=>({contents:mock,loader:'js',resolveDir:root}));}}]
});
const assets=await fs.readdir('dist/public/assets');
const css=(await Promise.all(assets.filter(n=>n.endsWith('.css')).map(n=>fs.readFile(path.join('dist/public/assets',n),'utf8')))).join('\n');
assert(css.length>0);
const server=http.createServer((req,res)=>{
 if(req.url==='/test.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].text);}
 if(req.url==='/test.css'){res.setHeader('Content-Type','text/css');return res.end(css);}
 res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/test.css"><body style="margin:0"><div id="root"></div><script src="/test.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true});
let passed=0;
async function test(name,fn,width=390){
 const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();
 page.setDefaultTimeout(7000);await page.clock.install({time:new Date('2027-01-02T15:00:00Z')});
 try{await fn(page);assert.equal(await page.evaluate(()=>window.writes||0),0);console.log('PASS '+name);passed++;}
 catch(e){await page.screenshot({path:path.join(out,'failure.png'),fullPage:true});throw e;}finally{await context.close();}
}
async function balance(page,expected){
 const p=page.getByTestId('driver-balance');await p.waitFor();
 assert.equal((await p.textContent()).replace(/\s/g,''),expected);
}
try{
 await test('mobile overview shows one balance, collapsed details and no horizontal overflow',async page=>{
  await page.goto(origin);await balance(page,'R$70,00');
  assert.equal(await page.getByTestId('h2-driver-overview').count(),1);
  assert.equal(await page.getByText('Líquido/km',{exact:true}).isVisible(),false);
  assert.equal(await page.getByRole('button',{name:'Apagar todos os lançamentos'}).count(),0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
 },360);
 await test('week crosses the month boundary and shows full-period amounts',async page=>{
  await page.goto(origin);await page.getByRole('button',{name:'Semana',exact:true}).click();
  await balance(page,'R$140,00');await page.getByText('27/12/2026 a 02/01/2027',{exact:true}).waitFor();
  await page.getByText('Rentabilidade e desempenho',{exact:true}).click();
  await page.getByText('Líquido/km',{exact:true}).waitFor();
  assert((await page.getByText('Líquido/km',{exact:true}).locator('..').textContent()).replace(/\s/g,'').includes('R$1,75'));
 });
 await test('annual revenue is not divided by monthly operational data',async page=>{
  await page.goto(origin);await page.getByRole('button',{name:'Ano',exact:true}).click();await balance(page,'R$150,00');
  await page.getByText('Rentabilidade e desempenho',{exact:true}).click();
  assert((await page.getByText('Líquido/km',{exact:true}).locator('..').textContent()).includes('—'));
 });
 await test('historical month does not show today or yesterday data',async page=>{
  await page.goto(origin);await page.getByLabel('Competência',{exact:true}).fill('2026-12');await balance(page,'R$70,00');
  assert.equal(await page.getByRole('button',{name:'Mês',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Hoje',exact:true}).click();assert.equal(await page.getByLabel('Competência',{exact:true}).inputValue(),'2027-01');await balance(page,'R$70,00');
 });
 await test('all eight internal tabs and the external cards link remain available',async page=>{
  await page.goto(origin);
  const nav=[['Ganhos','ganhos'],['Gastos','gastos'],['Operacional','operacional'],['Metas','metas'],['Analisar corrida','analisador'],['Gráficos','graficos'],['Particular','particular'],['Empréstimos','emprestimos']];
  assert.equal(await page.getByRole('tablist',{name:'Módulos H2 Driver'}).count(),1);
  for(const [label,key] of nav){const tab=page.getByRole('tab',{name:'Abrir módulo '+label,exact:true});await tab.click();assert.equal(await tab.getAttribute('aria-selected'),'true');assert.equal(await page.getByTestId('module-content').textContent(),key);}
  assert.equal(await page.getByRole('link',{name:'Abrir módulo Cartões'}).getAttribute('href'),'/cartoes');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
 },1280);
 await test('backup and deletion are a single optional section; cancelling writes nothing',async page=>{
  await page.goto(origin);await page.getByRole('button',{name:/Backup e dados/}).click();
  const del=page.getByRole('button',{name:'Apagar todos os lançamentos',exact:true});await del.waitFor();assert.equal(await del.count(),1);
  page.once('dialog',d=>d.dismiss());await del.click();assert.equal(await page.evaluate(()=>window.writes||0),0);
 });
 await test('loading and request failure are not displayed as zero financial balance',async page=>{
  await page.goto(origin+'/?loading');await balance(page,'—');await page.getByText('Carregando registros do período…',{exact:true}).waitFor();
  await page.goto(origin+'/?error');await balance(page,'—');await page.getByText('Não foi possível confirmar os dados.',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Tentar novamente',exact:true}).click();assert((await page.evaluate(()=>window.retries||0))>0);
 });
 await test('entry form has one submit and saves multiple distinct categories in the fixture',async page=>{
  await page.goto(origin+'/entry-fixture');
  const submit=page.getByRole('button',{name:'Registrar gasto',exact:true});
  await submit.waitFor();assert.equal(await submit.count(),1);
  await page.getByLabel('Valor Combustível',{exact:true}).fill('45,50');
  await page.getByRole('button',{name:'Outra categoria',exact:true}).click();
  await page.getByLabel('Valor Alimentação',{exact:true}).fill('12,30');
  assert.equal(await page.getByLabel('Categoria 2',{exact:true}).locator('option[value="fuel"]').count(),0);
  await submit.click();await page.getByText('Gasto registrado.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.fixtureEntries),[{fuel:'45.50',food:'12.30',parking:'0.00'}]);
  assert.equal(await page.getByLabel('Categoria 1',{exact:true}).inputValue(),'fuel');
  await page.screenshot({path:path.join(out,'entry-mobile.png'),fullPage:true});
 });
 await test('invalid or empty entries cannot submit; totals stay collapsed',async page=>{
  await page.goto(origin+'/entry-fixture');
  await page.getByRole('button',{name:'Registrar gasto',exact:true}).click();
  await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.fixtureEntries?.length||0),0);
  await page.getByLabel('Valor Combustível',{exact:true}).fill('1,234');
  await page.getByRole('button',{name:'Registrar gasto',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.fixtureEntries?.length||0),0);
  await page.getByText('Totais por categoria no mês selecionado',{exact:true}).click();
  await page.getByText('R$ 30,00',{exact:false}).waitFor();
 });
 await test('history shows one record per id including reversals, and confirms whole-record deletion',async page=>{
  await page.goto(origin+'/history-fixture');await page.getByText('Lançamento #1',{exact:true}).waitFor();
  assert.equal(await page.getByTestId('driver-history-entry').count(),2);
  const first=page.getByTestId('driver-history-entry').filter({hasText:'Lançamento #1'});
  assert((await first.textContent()).includes('Combustível')&&(await first.textContent()).includes('Alimentação'));
  assert((await page.getByTestId('driver-history-entry').filter({hasText:'Lançamento #2'}).textContent()).replace(/\s/g,'').includes('-R$5,00'));
  await page.getByRole('button',{name:'Editar lançamento 1',exact:true}).click();assert.equal(await page.evaluate(()=>window.edited),1);
  page.once('dialog',async d=>{assert(d.message().includes('Todas as categorias')&&d.message().includes('Alimentação'));await d.dismiss();});
  await page.getByRole('button',{name:'Excluir lançamento inteiro 1',exact:true}).click();assert.equal(await page.getByTestId('driver-history-entry').count(),2);
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Excluir lançamento inteiro 1',exact:true}).click();
  await page.getByText('Lançamento #1',{exact:true}).waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>window.fixtureDeleted),['1']);assert.equal(await page.getByTestId('driver-history-entry').count(),1);
 });
 await test('operational request failure keeps balance and exposes a targeted retry',async page=>{
  await page.goto(origin+'/?operror');await balance(page,'R$70,00');
  await page.getByText('Rentabilidade e desempenho',{exact:true}).click();
  await page.getByText('Não foi possível carregar o Operacional.',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Tentar novamente — Operacional',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.retryQueries),[{kind:'operational',month:'2027-01'}]);
  await balance(page,'R$70,00');
  await page.getByRole('button',{name:'Ano',exact:true}).click();await balance(page,'R$150,00');
  assert.equal(await page.getByRole('button',{name:'Tentar novamente — Operacional',exact:true}).count(),0);
 });
 await test('crossing week exposes previous operational request failure without hiding money',async page=>{
  await page.goto(origin+'/?previousoperror');await page.getByRole('button',{name:'Semana',exact:true}).click();await balance(page,'R$140,00');
  await page.getByText('Rentabilidade e desempenho',{exact:true}).click();
  await page.getByRole('button',{name:'Tentar novamente — Operacional',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.retryQueries),[{kind:'operational',month:'2027-01'},{kind:'operational',month:'2026-12'}]);
 });
 await test('operational loading has its own status and preserves money',async page=>{
  await page.goto(origin+'/?oploading');await balance(page,'R$70,00');
  await page.getByText('Rentabilidade e desempenho',{exact:true}).click();
  await page.getByText('Carregando indicadores operacionais…',{exact:true}).waitFor();
 });
 await test('real ride analyzer registers both ledgers only on explicit confirmation',async page=>{
  await page.goto(origin+'/ride-fixture');
  await page.getByLabel('Valor líquido (R$)',{exact:true}).fill('35,00');
  await page.getByLabel('Busca (km)',{exact:true}).fill('3');
  await page.getByLabel('Viagem (km)',{exact:true}).fill('12');
  await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.fixtureRideCalls?.length||0),0);
  const register=page.getByRole('button',{name:'Registrar corrida — Uber',exact:true});
  page.once('dialog',d=>d.dismiss());await register.click();
  assert.equal(await page.evaluate(()=>window.fixtureRideCalls?.length||0),0);
  page.once('dialog',d=>d.accept());await register.click();
  await page.getByText('Corrida registrada em Ganhos e Operacional.',{exact:true}).waitFor();
  const calls=await page.evaluate(()=>window.fixtureRideCalls);
  assert.equal(calls.length,1);assert.equal(calls[0].fareValue,'35.00');assert.equal(calls[0].pickupKm,'3.00');assert.equal(calls[0].tripKm,'12.00');
  assert.equal(await page.evaluate(()=>window.rideRefresh),1);
 });
 await test('uncertain registration response blocks blind retry',async page=>{
  await page.goto(origin+'/ride-fixture?rideerror');
  await page.getByLabel('Valor líquido (R$)',{exact:true}).fill('35');
  await page.getByLabel('Busca (km)',{exact:true}).fill('3');
  await page.getByLabel('Viagem (km)',{exact:true}).fill('12');
  await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).click();
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Registrar corrida — Uber',exact:true}).click();
  await page.getByText('Não repita uma corrida cujo resultado seja incerto.',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.fixtureRideCalls.length),1);
  await page.getByRole('button',{name:'Conferi o histórico',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),false);
 });
 await test('switching modules preserves pending ride guards and the uncertain response',async page=>{
  await page.goto(origin+'/ride-tabs-fixture?ridewait&rideerror');
  await page.getByLabel('Valor líquido (R$)',{exact:true}).fill('35');
  await page.getByLabel('Busca (km)',{exact:true}).fill('3');
  await page.getByLabel('Viagem (km)',{exact:true}).fill('12');
  await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).click();
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Registrar corrida — Uber',exact:true}).click();
  await page.waitForFunction(()=>typeof window.releaseRide==='function');
  const gains=page.getByRole('tab',{name:'Abrir módulo Ganhos',exact:true}),analyzer=page.getByRole('tab',{name:'Abrir módulo Analisar corrida',exact:true});
  await gains.click();await page.getByText('Histórico de ganhos fictício',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).count(),0);
  await analyzer.click();assert.equal(await page.getByLabel('Valor líquido (R$)',{exact:true}).inputValue(),'35');
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),true);
  await gains.click();await page.evaluate(()=>window.releaseRide());
  await analyzer.click();await page.getByText('Não repita uma corrida cujo resultado seja incerto.',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.fixtureRideCalls.length),1);
 });
 await test('ambiguous operational snapshots do not distort financial totals or the ride estimate',async page=>{
  await page.goto(origin+'/?opduplicate');await balance(page,'R$70,00');
  await page.getByText('Rentabilidade e desempenho',{exact:true}).click();
  await page.getByText('Há registros operacionais repetidos em',{exact:false}).waitFor();
  assert((await page.getByText('Líquido/km',{exact:true}).locator('..').textContent()).includes('—'));
  await page.goto(origin+'/ride-fixture?opduplicate');
  await page.getByText('Há registros operacionais repetidos no mês.',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.fixtureRideCalls?.length||0),0);
 });
 await test('expense query failure blocks the estimate and recovers only after confirmed retry',async page=>{
  await page.goto(origin+'/ride-fixture?expenseerror&retryrecover');
  await page.getByText('Não foi possível confirmar os custos da corrida.',{exact:false}).waitFor();
  await page.getByLabel('Valor líquido (R$)',{exact:true}).fill('35');
  await page.getByLabel('Busca (km)',{exact:true}).fill('3');
  await page.getByLabel('Viagem (km)',{exact:true}).fill('12');
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:/Registrar corrida/}).count(),0);
  await page.getByRole('button',{name:'Tentar novamente — Custos',exact:true}).click();
  await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).click();
  await page.getByRole('button',{name:'Registrar corrida — Uber',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureRideCalls?.length||0),0);
 });
 await test('cost loading, operational error and vehicle error cannot be treated as zero costs',async page=>{
  for(const query of ['expenseloading','operror','vehicleerror','vehicleloading']){
    await page.goto(origin+'/ride-fixture?'+query);
    const button=page.getByRole('button',{name:'Calcular rentabilidade',exact:true});await button.waitFor();
    assert.equal(await button.isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:/Registrar corrida/}).count(),0);
    await page.getByText(query.includes('loading')?'Carregando custos e configuração do veículo…':'Não foi possível confirmar os custos da corrida.',{exact:query.includes('loading')}).waitFor();
  }
 });
 await test('confirmed empty ledgers remain usable but known costs without distance block estimates',async page=>{
  await page.goto(origin+'/ride-fixture?emptycosts');
  await page.getByLabel('Valor líquido (R$)',{exact:true}).fill('35');
  await page.getByLabel('Busca (km)',{exact:true}).fill('3');
  await page.getByLabel('Viagem (km)',{exact:true}).fill('12');
  await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).click();
  await page.getByRole('button',{name:'Registrar corrida — Uber',exact:true}).waitFor();
  await page.goto(origin+'/ride-fixture?missingkm');
  await page.getByText('Há gastos registrados sem quilometragem mensal suficiente',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Calcular rentabilidade',exact:true}).isDisabled(),true);
 });
 console.log('DRIVER_BROWSER_PASSED '+passed);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
