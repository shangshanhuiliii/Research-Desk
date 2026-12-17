import { useEffect, useRef, type RefObject } from "react";

type Side = "topics" | "list";

export default function AtlasSpaceSplit({side, grid}: {side:Side; grid:RefObject<HTMLDivElement | null>}) {
  const key = "atlas.width." + side, css = "--ga-width-" + side;
  const current = useRef<{x:number;width:number} | undefined>(undefined);
  function width() {
    const board = grid.current;
    if (!board) return 0;
    const left = board.querySelector<HTMLElement>(".ga-topics")!.offsetWidth;
    return side === "topics" ? left : board.querySelector<HTMLElement>(".ga-middle")!.offsetWidth;
  }
  function resize(value?:number) {
    const board = grid.current;
    if (!board) return;
    if (value === undefined) board.style.removeProperty(css);
    else board.style.setProperty(css, value + "px");
  }
  function persist(reset = false) {
    if (reset) resize();
    else resize(width());
    try {
      if (reset) localStorage.removeItem(key);
      else localStorage.setItem(key, String(width()));
    } catch { /* Width is optional. */ }
  }
  useEffect(()=>{
    try {
      const saved = Number(localStorage.getItem(key));
      if (Number.isFinite(saved) && saved>0) resize(saved);
    } catch { /* Start at defaults. */ }
  },[key]);
  return <div className={"ga-split ga-split-"+side} role="separator" aria-orientation="vertical"
    tabIndex={0} aria-label={side==="topics"?"调整研究主题栏宽度":"调整文献列表宽度"}
    title="拖动或使用方向键调整宽度，双击恢复默认"
    onDoubleClick={()=>persist(true)}
    onKeyDown={e=>{
      if(e.key==="Home")persist(true);
      if(e.key!=="ArrowLeft" && e.key!=="ArrowRight")return;
      e.preventDefault();
      resize(width()+(e.key==="ArrowLeft"?-16:16));
      persist();
    }}
    onPointerDown={e=>{
      if(e.button!==0)return;
      e.preventDefault();
      current.current={x:e.clientX,width:width()};
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e=>{
      const drag=current.current;
      if(drag && e.currentTarget.hasPointerCapture(e.pointerId))
        resize(drag.width + e.clientX - drag.x);
    }}
    onLostPointerCapture={()=>{
      if(current.current)persist();
      current.current=undefined;
    }}/>;
}
