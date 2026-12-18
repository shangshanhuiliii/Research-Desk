import type {ReadingDocs} from "./readingFiles";
export interface QualityRef {
  part:"analysis"|"abstract"|"overview"; line:number; page:number; quote:string; why:string; other:number[];
}
export interface Audit {
  issues:string[]; format:string[]; refs:QualityRef[]; links:number; quotes:number; matched:number; loose:number; repeated:number;
}
export function auditReading(docs:ReadingDocs,pages:string[],title?:string):Audit;
export function repairMarkup(text:string):string;
