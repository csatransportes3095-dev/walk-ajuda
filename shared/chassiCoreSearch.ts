export type ChassiCoreCatalogItem={code:string;name:string};
function normalize(value:string){return value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();}
export function filterChassiCoreCatalog<T extends ChassiCoreCatalogItem>(items:readonly T[],query:string):T[]{
  const terms=normalize(query).split(/\s+/).filter(Boolean);
  return items.filter(item=>{const text=normalize(item.name);return terms.every(term=>text.includes(term));});
}
