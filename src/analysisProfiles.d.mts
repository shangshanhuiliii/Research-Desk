export type PdfProfile="standard"|"deep"|"replicate"|"quick"|"custom";
export type Profile=PdfProfile|"digest"|"classify"|"value";
export const profiles:Record<Profile,{label:string;tier:string;cap:number;rank:number;hint:string}>;
export function profileLabel(id?:string):string;
export function pdfProfile(id:unknown):id is PdfProfile;
