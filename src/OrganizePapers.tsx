import { useEffect, useId, useRef, useState } from "react";
import { Check, Plus, Undo2, X } from "lucide-react";
import type { Change, Workspace } from "./model";
import { cleanLabel, labelKey, splitTags, uniqueLabels } from "./organization";
import { directionCatalog, directionName, registerDirection } from "./directions";
import { validDirection } from "./directionRules.mjs";
import "./organize-editor.css";

interface Props {
  ws: Workspace;
  ids: string[];
  change: Change;
  onClose: () => void;
  notify: (message: string) => void;
}

type CategoryAction = "keep" | "set" | "clear";

export default function OrganizePapers({
  ws,
  ids,
  change,
  onClose,
  notify,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const categoryList = useId();
  // Keep the selection and its initial values stable while the local library updates.
  const [selection] = useState(() => {
    const chosen = new Set(ids);
    return ws.papers.filter((paper) => chosen.has(paper.id));
  });
  const batch = selection.length > 1;
  const catalog=directionCatalog(ws);
  const initialCategory = batch ? "" : directionName(selection[0]?.category ?? "",catalog);
  const [shareDirection,share]=useState(false);
  const [category, setCategory] = useState(initialCategory);
  const [action, setAction] = useState<CategoryAction>(batch ? "keep" : "set");
  const [input, setInput] = useState("");
  const [removed, setRemoved] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);

  const categories = uniqueLabels(
    [...catalog.map(d=>d.name),...ws.papers.map(p=>directionName(p.category??"",catalog))],
  ).sort((a, b) => a.localeCompare(b));
  const libraryTags = uniqueLabels(ws.papers.flatMap((paper) => paper.tags));
  const selectedTags = uniqueLabels(selection.flatMap((paper) => paper.tags));
  const tagCounts = new Map<string, number>();
  for (const paper of selection) {
    for (const tag of uniqueLabels(paper.tags)) {
      const key = labelKey(tag);
      tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1);
    }
  }

  const additions = splitTags(input, catalog);
  const addedKeys = new Set(additions.map(labelKey));
  const suggestions = libraryTags
    .filter((tag) => {
      const key = labelKey(tag);
      return (
        !addedKeys.has(key) &&
        !removed.includes(key) &&
        tagCounts.get(key) !== selection.length
      );
    })
    .sort((a, b) => a.localeCompare(b));
  // Let a partial final tag narrow the suggestions once the library has many tags.
  const lastTerm = labelKey(input.split(/[,，;；、\n]/).at(-1) ?? "");
  const matches = lastTerm
    ? suggestions.filter((tag) => labelKey(tag).includes(lastTerm))
    : suggestions;
  const conflict = removed.some((key) => addedKeys.has(key));
  const newCategory = action === "clear" ? "" : directionName(cleanLabel(category),catalog);
  const canEnroll = action==="set" && validDirection(newCategory) && !catalog.some(d=>d.name===newCategory);
  const enroll=canEnroll && shareDirection;
  const categoryChanged =
    action !== "keep" &&
    selection.some(
      (paper) => labelKey(directionName(paper.category ?? "",catalog)) !== labelKey(newCategory),
    );
  const tagChanged =
    removed.length > 0 ||
    additions.some((tag) => tagCounts.get(labelKey(tag)) !== selection.length);
  const needsCategory = batch && action === "set" && !newCategory;

  function chooseTag(tag: string) {
    const terms = splitTags(input, catalog);
    if (lastTerm && terms.length && labelKey(tag).includes(lastTerm))
      terms.pop();
    setInput([...uniqueLabels([...terms, tag]), ""].join("，"));
  }

  async function save() {
    if (
      saving ||
      conflict ||
      needsCategory ||
      (!categoryChanged && !tagChanged && !enroll)
    )
      return;
    setError("");
    setSaving(true);
    try {
      const selectedIds = new Set(selection.map((paper) => paper.id));
      await change((draft) => {
        const papers = draft.papers.filter((paper) =>
          selectedIds.has(paper.id),
        );
        if (papers.length !== selectedIds.size)
          throw new Error("选中的文献已变化，请重新选择后整理。");
        if(enroll)registerDirection(draft,newCategory);
        // Reuse the spelling already stored in this workspace, including concurrent additions.
        const categoryName = draft.papers
          .map((paper) => paper.category)
          .find((name) => name && labelKey(name) === labelKey(newCategory));
        const canonicalTags = new Map(
          uniqueLabels(draft.papers.flatMap((paper) => paper.tags)).map(
            (tag) => [labelKey(tag), tag],
          ),
        );
        const tagsToAdd = additions.map(
          (tag) => canonicalTags.get(labelKey(tag)) ?? tag,
        );
        for (const paper of papers) {
          if (categoryChanged) {
            if (newCategory)
              paper.category = cleanLabel(categoryName ?? newCategory);
            else delete paper.category;
          }
          if (tagChanged) {
            const retained = paper.tags.filter(
              (tag) => !removed.includes(labelKey(tag)),
            );
            paper.tags = uniqueLabels([...retained, ...tagsToAdd]);
          }
        }
      });
      notify(batch ? `已整理 ${selection.length} 篇文献` : "分类与标签已保存");
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      className="organize-editor"
      ref={dialog}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <header>
        <h2 id={heading}>整理论文</h2>
        <button
          type="button"
          aria-label="关闭整理窗口"
          disabled={saving}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      <p className="organize-subject">
        {batch ? `已选 ${selection.length} 篇文献` : selection[0]?.title}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={saving}>
          <legend>主分类</legend>
          {batch && (
            <select
              aria-label="分类操作"
              value={action}
              onChange={(e) =>
                setAction(e.currentTarget.value as CategoryAction)
              }
            >
              <option value="keep">保留各自分类</option>
              <option value="set">设置主分类</option>
              <option value="clear">清除主分类</option>
            </select>
          )}
          {action === "set" && (
            <>
              <input
                aria-label="主分类"
                placeholder="选择或输入分类"
                list={categoryList}
                value={category}
                onChange={(e) => {setCategory(e.currentTarget.value);share(false)}}
              />
              <datalist id={categoryList}>
                {categories.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {canEnroll && <label><input type="checkbox" style={{width:"auto"}} checked={shareDirection}
                onChange={e=>share(e.target.checked)}/> 加入研究方向，供后续 AI 分类使用</label>}
            </>
          )}
          {!batch && category.trim() && (
            <button
              type="button"
              className="organize-clear"
              onClick={() => setCategory("")}
            >
              清除主分类
            </button>
          )}
        </fieldset>
        {selectedTags.length > 0 && (
          <fieldset disabled={saving}>
            <legend>已有标签</legend>
            <div className="organize-chips">
              {selectedTags.map((tag) => {
                const key = labelKey(tag);
                const deleting = removed.includes(key);
                return (
                  <button
                    type="button"
                    key={key}
                    aria-label={(deleting ? "保留标签 " : "移除标签 ") + tag}
                    title={deleting ? "撤销移除" : "移除标签"}
                    className={deleting ? "removed" : ""}
                    onClick={() =>
                      setRemoved((previous) =>
                        deleting
                          ? previous.filter((name) => name !== key)
                          : [...previous, key],
                      )
                    }
                  >
                    <span>{tag}</span>
                    {batch && (
                      <small>
                        {tagCounts.get(key)}/{selection.length}
                      </small>
                    )}
                    {deleting ? <Undo2 /> : <X />}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <fieldset disabled={saving}>
          <legend>添加标签</legend>
          <input
            aria-label="添加标签"
            placeholder="输入标签，多个用逗号分隔"
            value={input}
            onChange={(e) => setInput(e.currentTarget.value)}
          />
          {matches.length > 0 && (
            <div
              className="organize-chips suggestions"
              aria-label="已有标签建议"
            >
              {matches.slice(0, 12).map((tag) => (
                <button
                  type="button"
                  key={tag}
                  aria-label={"添加标签 " + tag}
                  onClick={() => chooseTag(tag)}
                >
                  <Plus />
                  <span>{tag}</span>
                </button>
              ))}
            </div>
          )}
        </fieldset>
        {(error || conflict) && (
          <p className="organize-error" role="alert">
            {error || "同一标签同时列在添加和移除中，请保留一项操作。"}
          </p>
        )}
        <footer>
          <button type="button" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            className="primary"
            type="submit"
            disabled={
              saving ||
              conflict ||
              needsCategory ||
              !selection.length ||
              (!categoryChanged && !tagChanged && !enroll)
            }
          >
            <Check />
            {saving ? "正在保存…" : "保存整理"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
