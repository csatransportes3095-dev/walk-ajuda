/** Complementary lookup of approved FAQs only. It does not call any service
 * or change inputs, sessions, commands, codes, prices or customer data. */
const STOP=new Set("a o os as um uma de do da dos das e ou em no na nos nas para por com sem que qual quais quanto quantos como onde quando eu me meu minha seu sua voce voces tem ter pode podem posso quero queria gostaria saber informar dizer favor ola oi bom boa dia tarde noite porfavor sobre esse essa isso este esta aqui ai ser preciso precisa fazer funciona funcionar possivel consigo consegue algum alguma jeito mais informacao informacoes duvida servico servicos".split(" "));
const PROTECTED=new Set("codigo codigos otp pin token senha senhas password autenticacao autenticar validacao validar verificacao verificar confirmacao confirmar identificacao identificar cpf rg cnpj email mail telefone telefones celular login entrar acesso acessar menu voltar retomar inicio sair cancelar parar bloquear desbloquear pedido pedidos indicacao indicacoes indicar referral referrals protocolo conta contas cadastro cadastrar recuperar seguranca chave verification code verify auth authentication contrasena clave confirm number numero numeros opcao opcoes".split(" "));
const GROUPS=[
  ["preco","precos","valor","valores","custa","custar","custo","custos","custaria","orcamento","cotacao"],
  ["parcelamento","parcelar","parcelado","parcelas","dividir","prestacoes","prestacao"],
  ["pagamento","pagamentos","pagar","pagaria","pagam","pix","cartao","boleto","dinheiro"],
  ["agendamento","agendar","agenda","marcar","marcacao","reagendar","reagendamento","horario","horarios"],
  ["atendimento","atendente","humano","suporte","ajuda","conversar"],
  ["documento","documentos","documentacao"],
  ["prazo","prazos","demora","demorar","tempo"],
  ["desconto","descontos","promocao","promocoes","cupom"],
  ["tutorial","tutoriais","instrucoes","orientacoes","instruir","orientar"],
];
const canonical=new Map(GROUPS.flatMap(group=>group.map(word=>[word,group[0]] as const)));
const normalize=(value:string)=>value.normalize("NFD").replace(/\p{M}+/gu,"").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
function near(a:string,b:string):boolean{
  if(a===b)return true;
  if(Math.min(a.length,b.length)<5||Math.abs(a.length-b.length)>1)return false;
  let i=0,j=0,changes=0;
  while(i<a.length&&j<b.length){
    if(a[i]===b[j]){i++;j++;continue;}
    if(++changes>1)return false;
    if(a.length>=b.length)i++;
    if(b.length>=a.length)j++;
  }
  return changes+(a.length-i)+(b.length-j)<=1;
}
export function isH2AutoGlobalSearchEligible(input:string):boolean{
  if(typeof input!=="string"||!input.trim()||input.length>280||
    /[\p{N}@]|https?:\/\/|www\./iu.test(input)||/^[!\/]/.test(input.trim()))return false;
  const text=normalize(input);
  if(!text||/^(?:sim|nao|ok|certo|(?:um|dois|tres|quatro|cinco|seis|sete|oito|nove|zero|dez)(?:\s+(?:um|dois|tres|quatro|cinco|seis|sete|oito|nove|zero|dez))*)$/.test(text))return false;
  const credentials=["codigo","codigos","senha","senhas","token","email","telefone","autenticacao","validacao","verificacao","confirmacao","identificacao","password","contrasena"];
  return text.split(" ").every(word=>!PROTECTED.has(word)&&!credentials.some(p=>near(word,p)));
}
function terms(input:string):Set<string>{
  return new Set(normalize(input).split(" ").filter(word=>word.length>=3&&!STOP.has(word)).map(word=>canonical.get(word)??word));
}
function score(query:Set<string>,candidate:Set<string>):number{
  if(!query.size||!candidate.size)return 0;
  const used=new Set<string>();let total=0;
  for(const word of query){
    if(candidate.has(word)&&!used.has(word)){used.add(word);total++;continue;}
    for(const other of candidate)if(!used.has(other)&&near(word,other)){used.add(other);total+=0.85;break;}
  }
  return 2*total/(query.size+candidate.size);
}
type Entry={id:string;question:string;variations:string;answer:string;enabled:boolean};
export function findH2AutoGlobalFaq<T extends Entry>(input:string,entries:readonly T[]):T|null{
  if(!isH2AutoGlobalSearchEligible(input)||entries.length>1000)return null;
  const query=terms(input);if(!query.size)return null;
  let best:T|null=null,highest=0,second=0,totalCandidates=0;
  for(const entry of entries){
    if(!entry.enabled||entry.answer.trim().length<3)continue;
    let current=0;
    for(const question of [entry.question,...entry.variations.split(/\r\n|\r|\n/)]){
      if(++totalCandidates>20000)return null;
      if(!isH2AutoGlobalSearchEligible(question))continue;
      current=Math.max(current,score(query,terms(question)));
    }
    if(best&&entry.answer.trim()===best.answer.trim()){highest=Math.max(highest,current);continue;}
    if(current>highest){second=highest;highest=current;best=entry;}
    else second=Math.max(second,current);
  }
  // Retrieval score, not a calibrated probability. Refuse ambiguous matches.
  return highest>=0.85&&highest-second>=0.15?best:null;
}
