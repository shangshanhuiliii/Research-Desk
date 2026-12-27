// Keep the user's order. A receipt may block a candidate, but never include
// another attachment after confirmation. The client must preview again.
export function previewSlice<T extends {hash:string;indexed:boolean}>(
  files:T[],limit:number,skip:boolean,approved:Record<string,unknown>,
  history:Set<string>,omit:(f:T)=>boolean
){
  const seen=new Set<string>(),deferred=new Set<string>(),selected:T[]=[];
  let fresh=0;
  for(const file of files){
    if(seen.has(file.hash))throw Error("选中项包含相同 PDF 的多个副本，请保留一个副本后预览。");
    seen.add(file.hash);
    if(files.length>64){
      if((skip && file.indexed)||omit(file))continue;
      if(fresh>=limit||selected.length>=512){deferred.add(file.hash);continue;}
      if(!history.has(file.hash)||approved[file.hash])fresh++;
    }
    selected.push(file);
  }
  return {selected,deferred};
}
