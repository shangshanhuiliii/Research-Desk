import { Expand, X } from "lucide-react";
import AssistantChat from "./AssistantChat";
import type {BaseProps,Scope} from "./assistantData";
export default function AssistantDrawer(props:BaseProps & Scope & {close:()=>void;expand?:()=>void}){
  return <aside className="ai-drawer" aria-label="AI 助手">
    <div>{props.expand&&<button title="在 AI 助手中打开来源" onClick={props.expand}><Expand/></button>}
      <button aria-label="关闭 AI 助手" onClick={props.close}><X/></button></div>
    <AssistantChat {...props} compact/>
  </aside>;
}
