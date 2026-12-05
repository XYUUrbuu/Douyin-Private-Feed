import React, { useState } from "react";
import { X, Plus } from "lucide-react";
import { extractAwemeId, VideoItem } from "../types/video";

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImport: (newItems: VideoItem[]) => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  onImport,
}) => {
  const [rawText, setRawText] = useState("");
  const [defaultTag, setDefaultTag] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsed: VideoItem[] = [];
    const seen = new Set<string>();
    const tags = defaultTag
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    for (const line of lines) {
      const id = extractAwemeId(line);
      if (!id || seen.has(id)) continue;
      seen.add(id);

      // 尝试提取链接之外的文字作为标题，否则用默认标题
      const cleanedTitle = line
        .replace(/https?:\/\/\S+/g, "")
        .replace(id, "")
        .trim();

      parsed.push({
        aweme_id: id,
        title: cleanedTitle || `私密作品 ${id.slice(-6)}`,
        tags,
        is_favorite: false,
        view_count: 0,
        created_at: new Date().toISOString(),
      });
    }

    if (parsed.length === 0) {
      setError("未识别到有效的抖音视频 ID 或链接（请粘贴含 video/数字ID 或纯数字 ID 的内容）");
      return;
    }

    onImport(parsed);
    setRawText("");
    setDefaultTag("");
    setError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-dy-border bg-dy-surface p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-dy-text">
              导入抖音私密作品（M0 手动版）
            </h2>
            <p className="mt-0.5 text-xs text-dy-muted">
              支持每行粘贴一条视频链接、分享文案或纯视频 ID（M2 将升级为私密页一键批量同步）
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-dy-muted hover:bg-dy-card hover:text-dy-text"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-dy-text">
              视频链接 / 作品 ID（每行一条）
            </label>
            <textarea
              rows={6}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setError(null);
              }}
              placeholder={
                "例如：\nhttps://www.douyin.com/video/7321098765432109876\n7321098765432109877 我的自定义标题"
              }
              className="w-full rounded-xl border border-dy-border bg-dy-bg p-3 font-mono text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-dy-text">
              批量附加标签（可选，空格或逗号分隔）
            </label>
            <input
              type="text"
              value={defaultTag}
              onChange={(e) => setDefaultTag(e.target.value)}
              placeholder="例如：日常 穿搭 2026"
              className="w-full rounded-xl border border-dy-border bg-dy-bg px-3 py-2 text-xs text-dy-text placeholder:text-dy-muted/60 focus:border-dy-accent focus:outline-none"
            />
          </div>

          {error && <p className="text-xs text-rose-400">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-dy-card px-4 py-2 text-xs text-dy-muted hover:text-dy-text"
            >
              取消
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-dy-accent px-4 py-2 text-xs font-medium text-white hover:bg-dy-accent/90"
            >
              <Plus className="h-3.5 w-3.5" />
              添加到作品库
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
