import { Folder, Hash } from "lucide-react";
import type { Paper } from "./model";
import { uniqueLabels } from "./organization";

interface Props {
  paper: Paper;
  onCategory: (name: string) => void;
  onTag: (name: string) => void;
}

export default function PaperLabels({ paper, onCategory, onTag }: Props) {
  const category = paper.category?.trim() || "";
  return (
    <div className="paper-labels">
      <button
        className="category-chip"
        type="button"
        aria-label={"按分类查看：" + (category || "未分类")}
        onClick={(event) => {
          event.stopPropagation();
          onCategory(category);
        }}
      >
        <Folder aria-hidden="true" />
        {category || "未分类"}
      </button>
      {uniqueLabels(paper.tags).map((tag) => (
        <button
          className="tag-chip"
          type="button"
          key={tag}
          aria-label={"按标签查看：" + tag}
          onClick={(event) => {
            event.stopPropagation();
            onTag(tag);
          }}
        >
          <Hash aria-hidden="true" />
          {tag}
        </button>
      ))}
    </div>
  );
}
