// Catalog and compatibility for the saved admin visibility setting.
export const H2_GAME_IDS=["jacare","blackjack","truco-paulista","truco-mineiro","poker","domino","roulette","tranca"] as const;
export type H2GameId=typeof H2_GAME_IDS[number];
export type PracticeGameId=Exclude<H2GameId,"jacare"|"blackjack">;
export const H2_GAMES:ReadonlyArray<{id:H2GameId;label:string;description:string}>= [
 {id:"jacare",label:"Jacaré Dourado",description:"Combinações · créditos fictícios"},
 {id:"blackjack",label:"Blackjack 21",description:"Cartas · solo e multiplayer"},
 {id:"truco-paulista",label:"Truco Paulista",description:"Manilha variável · solo e multiplayer"},
 {id:"truco-mineiro",label:"Truco Mineiro",description:"Manilhas fixas · solo e multiplayer"},
 {id:"poker",label:"Poker",description:"Five-card draw · solo e multiplayer"},
 {id:"domino",label:"Dominó",description:"Duplo-seis · solo e multiplayer"},
 {id:"roulette",label:"Roleta",description:"Europeia · sorteio demonstrativo"},
 {id:"tranca",label:"Tranca",description:"Canastras · solo e multiplayer"},
];
export function normalizeGameVisibility(value:string|null|undefined):H2GameId[]{
 if(value===undefined||value==="both")return ["jacare","blackjack"];
 if(value==="jacare"||value==="blackjack")return [value];
 if(value==="none"||value===null)return [];
 try {
  const list:unknown=JSON.parse(value);
  if(!Array.isArray(list)||!list.every(v=>typeof v==="string"&&H2_GAME_IDS.includes(v as H2GameId)))return [];
  return H2_GAME_IDS.filter(id=>list.includes(id));
 }catch{return [];}
}
