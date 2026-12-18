export interface Publication {
  status:string; venue:string; year:number|null; type:string; source:string; proof:string;
  note?:string; doi?:string; publishedTitle?:string; original?:string; second?:string;
  checkedAt:number; arxiv?:string; alias?:string; inputTitle?:string; firstAuthor?:string;
}
export function validPublication(value:unknown):value is Publication;
export function mergePublication(previous:Publication|undefined,next:Publication):Publication;
