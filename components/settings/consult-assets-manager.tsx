"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CONSULT_ASSET_CATEGORIES, categoryLabel, type CategoryWithAssets, type ConsultAsset } from "@/lib/consult-assets";
import {
  createConsultAsset,
  createConsultVideoAsset,
  updateConsultAsset,
  deleteConsultAsset,
  createAssetCategory,
  updateAssetCategory,
  deleteAssetCategory,
  addAssetsToCategory,
  removeCategoryItem,
  moveCategoryItem,
  listCategoriesForManage,
  getPickerData,
} from "@/app/actions/consult-assets";
import { compressImageFile } from "@/lib/image/optimize";

// spec 025/029 — /settings "상담 자료": ① 카테고리 큐레이션(그릇에 Library 자료 담기, 2패널)
// ② 우리 기관 Library 관리(업로드·숨김·삭제). 가드는 기능 권한(consult_assets.manage).

function Thumb({ a, className }: { a: ConsultAsset; className: string }) {
  return a.kind === "video_link" || !a.image_url ? (
    <div className={`flex items-center justify-center bg-slate-800 text-white ${className}`}>▶</div>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={a.image_url} alt={a.title} loading="lazy" className={`object-cover ${className}`} />
  );
}

export function ConsultAssetsManager({
  initialAssets,
  initialCategories,
}: {
  initialAssets: ConsultAsset[];
  initialCategories: CategoryWithAssets[];
}) {
  const router = useRouter();
  const [categories, setCategories] = useState<CategoryWithAssets[]>(initialCategories);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(initialCategories[0]?.id ?? null);
  const [newCatName, setNewCatName] = useState("");
  const [editCatId, setEditCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState("");
  const [browserOpen, setBrowserOpen] = useState(false);
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  const selectedCat = categories.find((c) => c.id === selectedCatId) ?? null;

  const refreshCategories = async () => {
    const next = await listCategoriesForManage();
    setCategories(next);
    if (selectedCatId && !next.some((c) => c.id === selectedCatId)) {
      setSelectedCatId(next[0]?.id ?? null);
    }
  };

  const addCategory = () => {
    if (!newCatName.trim()) return;
    setError("");
    startTransition(async () => {
      const r = await createAssetCategory(newCatName);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      setNewCatName("");
      await refreshCategories();
      setSelectedCatId(r.category.id);
    });
  };

  const saveCatName = (id: string) => {
    const name = editCatName.trim();
    setEditCatId(null);
    if (!name) return;
    startTransition(async () => {
      const r = await updateAssetCategory(id, { name });
      if (!r.ok) setError(r.message);
      await refreshCategories();
    });
  };

  const moveCat = (id: string, dir: "up" | "down") => {
    const idx = categories.findIndex((c) => c.id === id);
    const swap = dir === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || swap < 0 || swap >= categories.length) return;
    const a = categories[idx];
    const b = categories[swap];
    startTransition(async () => {
      await updateAssetCategory(a.id, { display_order: b.display_order });
      await updateAssetCategory(b.id, { display_order: a.display_order });
      await refreshCategories();
    });
  };

  const toggleCatActive = (c: CategoryWithAssets) =>
    startTransition(async () => {
      const r = await updateAssetCategory(c.id, { active: !c.active });
      if (!r.ok) setError(r.message);
      await refreshCategories();
    });

  const removeCat = (c: CategoryWithAssets) =>
    startTransition(async () => {
      if (!window.confirm(`'${c.name}' 카테고리를 삭제할까요?\n(담긴 목록만 사라지고, 자료 원본은 Library에 남습니다)`)) return;
      const r = await deleteAssetCategory(c.id);
      if (!r.ok) setError(r.message);
      await refreshCategories();
    });

  const removeItem = (itemId: string) =>
    startTransition(async () => {
      const r = await removeCategoryItem(itemId);
      if (!r.ok) setError(r.message);
      await refreshCategories();
    });

  const moveItem = (itemId: string, dir: "up" | "down") =>
    startTransition(async () => {
      await moveCategoryItem(itemId, dir);
      await refreshCategories();
    });

  return (
    <div className="space-y-6">
      {/* ── 큐레이션: 카테고리 구성 (spec 029) ───────────────────────── */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-sm font-semibold text-slate-700">상담 카테고리 구성</p>
        <p className="mb-3 mt-0.5 text-[11px] text-slate-400">
          카테고리를 만들고 Library(우리 기관 + Carelog 제공)에서 쓸 자료를 골라 담으세요 — 상담 중 &apos;📚 자료&apos;에 이 구성이 그대로 보입니다.
        </p>
        <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
          {/* 좌: 카테고리 목록 */}
          <div className="space-y-1.5">
            {categories.map((c, i) => (
              <div key={c.id}
                className={`flex items-center gap-1 rounded-xl border px-2 py-1.5 ${
                  selectedCatId === c.id ? "border-sky-400 bg-sky-50" : "border-slate-200 bg-white"
                } ${c.active ? "" : "opacity-50"}`}>
                {editCatId === c.id ? (
                  <input value={editCatName} autoFocus onChange={(e) => setEditCatName(e.target.value)}
                    onBlur={() => saveCatName(c.id)}
                    onKeyDown={(e) => e.key === "Enter" && saveCatName(c.id)}
                    className="min-w-0 flex-1 rounded border border-sky-300 px-1.5 py-0.5 text-sm outline-none" />
                ) : (
                  <button type="button" onClick={() => setSelectedCatId(c.id)}
                    className="min-w-0 flex-1 truncate text-left text-sm font-medium text-slate-700">
                    {c.name} <span className="text-[10px] text-slate-400">({c.items.length})</span>
                  </button>
                )}
                <button type="button" title="이름 변경" onClick={() => { setEditCatId(c.id); setEditCatName(c.name); }}
                  className="px-1 text-xs text-slate-400 hover:text-slate-600">✏️</button>
                <button type="button" title="위로" disabled={i === 0 || isPending} onClick={() => moveCat(c.id, "up")}
                  className="px-0.5 text-xs text-slate-400 hover:text-slate-600 disabled:opacity-30">↑</button>
                <button type="button" title="아래로" disabled={i === categories.length - 1 || isPending} onClick={() => moveCat(c.id, "down")}
                  className="px-0.5 text-xs text-slate-400 hover:text-slate-600 disabled:opacity-30">↓</button>
                <button type="button" title={c.active ? "픽커에서 숨김" : "노출"} onClick={() => toggleCatActive(c)}
                  className="px-0.5 text-xs text-slate-400 hover:text-slate-600">{c.active ? "🙈" : "👁"}</button>
                <button type="button" title="삭제" onClick={() => removeCat(c)}
                  className="px-0.5 text-xs text-red-300 hover:text-red-500">✕</button>
              </div>
            ))}
            <div className="flex gap-1.5">
              <input value={newCatName} onChange={(e) => setNewCatName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addCategory()}
                placeholder="새 카테고리 (예: 임플란트 상담)"
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-sky-500" />
              <button type="button" onClick={addCategory} disabled={isPending || !newCatName.trim()}
                className="rounded-xl bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">＋</button>
            </div>
          </div>

          {/* 우: 담긴 자료 */}
          <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-3">
            {!selectedCat ? (
              <p className="py-8 text-center text-sm text-slate-400">왼쪽에서 카테고리를 만들거나 선택하세요.</p>
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-semibold text-slate-700">{selectedCat.name}</p>
                  <button type="button" onClick={() => setBrowserOpen(true)}
                    className="rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700">
                    ＋ 자료 담기
                  </button>
                </div>
                {selectedCat.items.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    아직 담긴 자료가 없어요 — &apos;＋ 자료 담기&apos;로 Library에서 골라 담으세요.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {selectedCat.items.map(({ itemId, asset }, i) => (
                      <li key={itemId} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5">
                        <Thumb a={asset} className="h-10 w-14 shrink-0 rounded" />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700">{asset.title}</span>
                        {asset.institution_id === null && (
                          <span className="shrink-0 rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-600">Carelog</span>
                        )}
                        <button type="button" disabled={i === 0 || isPending} onClick={() => moveItem(itemId, "up")}
                          className="px-0.5 text-xs text-slate-400 hover:text-slate-600 disabled:opacity-30">↑</button>
                        <button type="button" disabled={i === selectedCat.items.length - 1 || isPending} onClick={() => moveItem(itemId, "down")}
                          className="px-0.5 text-xs text-slate-400 hover:text-slate-600 disabled:opacity-30">↓</button>
                        <button type="button" title="카테고리에서 빼기" onClick={() => removeItem(itemId)}
                          className="px-1 text-xs text-red-300 hover:text-red-500">✕</button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
      </div>

      {/* ── 우리 기관 Library 관리 (업로드·숨김·삭제) ─────────────────── */}
      <LibrarySection
        onCategoryCreated={(id) => setSelectedCatId(id)}
        onChanged={() => {
          void refreshCategories();
          router.refresh();
        }}
        initialAssets={initialAssets}
      />

      {/* Library 브라우저 — 담기 */}
      {browserOpen && selectedCat && (
        <LibraryBrowser
          categoryName={selectedCat.name}
          alreadyIds={new Set(selectedCat.items.map((x) => x.asset.id))}
          onClose={() => setBrowserOpen(false)}
          onAdd={(ids) =>
            startTransition(async () => {
              const r = await addAssetsToCategory(selectedCat.id, ids);
              if (!r.ok) setError(r.message);
              setBrowserOpen(false);
              await refreshCategories();
            })
          }
        />
      )}
    </div>
  );
}

// ── Library 브라우저(담기 모달): 탭 우리 기관/Carelog 제공 + 분류·검색 + 체크 담기 ──
function LibraryBrowser({
  categoryName,
  alreadyIds,
  onClose,
  onAdd,
}: {
  categoryName: string;
  alreadyIds: Set<string>;
  onClose: () => void;
  onAdd: (assetIds: string[]) => void;
}) {
  const [tab, setTab] = useState<"mine" | "global">("mine");
  const [data, setData] = useState<{ mine: ConsultAsset[]; global: ConsultAsset[] } | null>(null);
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());

  useEffect(() => {
    getPickerData()
      .then((d) => setData({ mine: d.mine, global: d.global }))
      .catch(() => setData({ mine: [], global: [] }));
  }, []);

  const list = useMemo(() => {
    const src = tab === "mine" ? (data?.mine ?? []) : (data?.global ?? []);
    const q = query.trim().toLowerCase();
    return src.filter(
      (a) => (filter === "all" || a.category === filter) && (!q || a.title.toLowerCase().includes(q)),
    );
  }, [data, tab, filter, query]);

  const toggle = (id: string) =>
    setChecked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose} role="dialog" aria-label="Library에서 자료 담기">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-800">&apos;{categoryName}&apos;에 담기</h3>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="검색"
            className="ml-2 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-sky-500" />
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-100" aria-label="닫기">✕</button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-2">
          {(["mine", "global"] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${tab === t ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {t === "mine" ? "우리 기관" : "Carelog 제공"}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          {[{ id: "all", label: "전체" }, ...CONSULT_ASSET_CATEGORIES].map((c) => (
            <button key={c.id} type="button" onClick={() => setFilter(c.id)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${filter === c.id ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {c.label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {data === null ? (
            <p className="py-10 text-center text-sm text-slate-400">불러오는 중…</p>
          ) : list.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              {tab === "mine" ? "우리 기관 Library가 비어 있어요 — 아래 'Library 관리'에서 업로드하세요." : "해당 자료가 없습니다."}
            </p>
          ) : (
            <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {list.map((a) => {
                const inCat = alreadyIds.has(a.id);
                const isChecked = checked.has(a.id);
                return (
                  <li key={a.id}>
                    <button type="button" disabled={inCat} onClick={() => toggle(a.id)}
                      className={`relative block w-full overflow-hidden rounded-xl border text-left shadow-sm transition ${
                        inCat ? "border-emerald-200 opacity-50" : isChecked ? "border-sky-500 ring-2 ring-sky-300" : "border-slate-200 hover:border-sky-400"
                      }`} title={a.title}>
                      <Thumb a={a} className="h-20 w-full" />
                      <p className="truncate px-2 py-1.5 text-[11px] font-medium text-slate-700">{a.title}</p>
                      {inCat && <span className="absolute right-1 top-1 rounded bg-emerald-500 px-1 text-[10px] text-white">담김</span>}
                      {isChecked && <span className="absolute right-1 top-1 rounded bg-sky-600 px-1 text-[10px] text-white">✓</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-3">
          <button type="button" onClick={() => onAdd([...checked])} disabled={checked.size === 0}
            className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
            {checked.size}개 담기
          </button>
        </div>
      </div>
    </div>
  );
}

// ── 우리 기관 Library 관리(업로드·숨김·삭제) — 기존 spec 025/026 기능 유지 ──
function LibrarySection({
  initialAssets,
  onChanged,
  onCategoryCreated,
}: {
  initialAssets: ConsultAsset[];
  onChanged: () => void;
  onCategoryCreated: (id: string) => void;
}) {
  const [assets, setAssets] = useState<ConsultAsset[]>(initialAssets);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"image" | "video">("image");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [category, setCategory] = useState<string>("general");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const pickFile = (f: File | null) => {
    setFile(f);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return f ? URL.createObjectURL(f) : null;
    });
    if (f && !title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ""));
  };

  const handleAdd = () => {
    setError("");
    startTransition(async () => {
      try {
        let r;
        if (mode === "video") {
          r = await createConsultVideoAsset({ title, link_url: linkUrl, category, caption });
        } else {
          if (!file) {
            setError("이미지를 선택해 주세요.");
            return;
          }
          if (!title.trim()) {
            setError("제목을 입력해 주세요.");
            return;
          }
          const optimized = await compressImageFile(file);
          const fd = new FormData();
          fd.set("file", optimized);
          fd.set("title", title.trim());
          fd.set("category", category);
          fd.set("caption", caption.trim());
          r = await createConsultAsset(fd);
        }
        if (!r.ok) {
          setError(r.message);
          return;
        }
        setAssets((prev) => [r.asset, ...prev]);
        pickFile(null);
        setTitle("");
        setLinkUrl("");
        setCaption("");
        if (fileRef.current) fileRef.current.value = "";
        onChanged();
      } catch {
        setError("처리에 실패했습니다. 다시 시도해 주세요.");
      }
    });
  };

  const toggleActive = (a: ConsultAsset) =>
    startTransition(async () => {
      setAssets((prev) => prev.map((x) => (x.id === a.id ? { ...x, active: !a.active } : x)));
      const r = await updateConsultAsset(a.id, { active: !a.active });
      if (!r.ok) setError(r.message);
      onChanged();
    });

  const remove = (a: ConsultAsset) =>
    startTransition(async () => {
      if (!window.confirm("이 자료를 Library에서 삭제할까요?\n(담긴 카테고리에서도 사라지고, 이미 상담 기록에 삽입된 이미지는 그대로 남습니다)")) return;
      setAssets((prev) => prev.filter((x) => x.id !== a.id));
      const r = await deleteConsultAsset(a.id);
      if (!r.ok) setError(r.message);
      onChanged();
    });

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <button type="button" onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-slate-50">
        <span className="text-sm font-semibold text-slate-700">우리 기관 Library 관리</span>
        <span className="text-xs text-slate-400">업로드 · 숨김 · 삭제 ({assets.length})</span>
        <span className={`ml-auto text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}>⌄</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-slate-100 px-4 py-4">
          <BulkUpload
            existingTitles={new Set(assets.map((a) => a.title))}
            onUploaded={(added) => setAssets((prev) => [...added, ...prev])}
            onDone={(catId) => {
              if (catId) onCategoryCreated(catId);
              onChanged();
            }}
          />
          <div className="flex items-center gap-2">
            <div className="flex gap-1">
              {(["image", "video"] as const).map((m) => (
                <button key={m} type="button" onClick={() => { setMode(m); setError(""); }}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${mode === m ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                  {m === "image" ? "이미지" : "▶ 영상 링크"}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-3">
            {mode === "image" ? (
              <button type="button" onClick={() => fileRef.current?.click()}
                className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 text-xs text-slate-400 transition hover:border-sky-400 hover:text-sky-600">
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrl} alt="미리보기" className="h-full w-full object-cover" />
                ) : ("이미지 선택")}
              </button>
            ) : (
              <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-2xl text-white">▶</div>
            )}
            <div className="min-w-[14rem] flex-1 space-y-2">
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제목"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-500" />
              {mode === "video" && (
                <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="영상 링크 (https://…)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-500" />
              )}
              <div className="flex gap-2">
                <select value={category} onChange={(e) => setCategory(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-700" aria-label="분류">
                  {CONSULT_ASSET_CATEGORIES.map((c) => (<option key={c.id} value={c.id}>{c.label}</option>))}
                </select>
                <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="설명 문구(선택)"
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-sky-500" />
                <button type="button" onClick={handleAdd} disabled={isPending}
                  className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-700 disabled:opacity-50">
                  {isPending ? "등록 중…" : "등록"}
                </button>
              </div>
            </div>
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="sr-only"
            onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
          {error && <p className="text-xs text-red-500">{error}</p>}

          {assets.length > 0 && (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {assets.map((a) => (
                <li key={a.id} className={`overflow-hidden rounded-xl border bg-white shadow-sm ${a.active ? "border-slate-200" : "border-slate-100 opacity-60"}`}>
                  <Thumb a={a} className="h-20 w-full" />
                  <div className="space-y-1 p-2">
                    <p className="truncate text-[11px] font-medium text-slate-800" title={a.title}>{a.title}</p>
                    <div className="flex items-center gap-1">
                      <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">{categoryLabel(a.category)}</span>
                      {!a.active && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600">숨김</span>}
                    </div>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => toggleActive(a)} disabled={isPending}
                        className="rounded-lg border border-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                        {a.active ? "숨기기" : "노출"}
                      </button>
                      <button type="button" onClick={() => remove(a)} disabled={isPending}
                        className="rounded-lg border border-red-100 px-2 py-0.5 text-[10px] font-medium text-red-500 hover:bg-red-50 disabled:opacity-50">삭제</button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ── 여러 장 · 폴더 한 번에 올리기 (spec 044) ──
//   Drive 등에서 내려받은 폴더를 통째로 고르거나 끌어다 놓으면: 이미지 아닌 파일(.url·.txt 등) 제외,
//   내용이 같은 사진(사본) 1장만, 이미 같은 제목이 있으면 건너뜀(재시도 안전) → 파일명=제목 →
//   한 장씩 압축·등록 → (선택) 폴더 이름 카테고리에 순서대로 담기(하위 폴더가 여럿이면 폴더마다). DB 변경 없음.
type RawFile = { file: File; dir: string };
type BulkItem = { file: File; dir: string; title: string; skip?: "dup" | "exists" };

const IMAGE_EXT: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  gif: "image/gif", heic: "image/heic", bmp: "image/bmp",
};

/** 파일명 → 제목. 확장자·밑줄 정리 + 6자리 이상 숫자(차트번호·날짜·시각) 제거 — 공개 저장소라 환자 번호 노출 방지.
 *  "11"·"a"·"T10"처럼 이름만으론 뜻이 없으면 폴더 이름을 앞에 붙임(폴더 간 같은 이름 충돌 방지). */
function titleFromFileName(name: string, dir: string): string {
  const base = name
    .replace(/\.(jpe?g|png|webp|gif|heic|bmp)(의 사본| \(\d+\)| - 복사본)?$/i, "")
    .replace(/\.[^.\s]{1,5}$/, "");
  const cleaned = base
    .replace(/[_]+/g, " ")
    .replace(/(^|\s)\d{6,}(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const title = cleaned || base || name;
  const meaningless = !/[가-힣]/.test(title) && title.length <= 6;
  return meaningless && dir ? `${dir} ${title}` : title;
}

/** 이미지 MIME 보정 — "구치부.jpg의 사본"처럼 확장자가 깨진 파일도 이미지로 인식. */
function asImageFile(f: File): File | null {
  if (f.type.startsWith("image/")) return f;
  const m = f.name.toLowerCase().match(/\.(jpe?g|png|webp|gif|heic|bmp)/);
  if (!m) return null;
  return new File([f], f.name, { type: IMAGE_EXT[m[1]] ?? "image/jpeg" });
}

async function fileHash(f: File): Promise<string> {
  try {
    const buf = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return `${f.size}:${f.name}`;
  }
}

/** 상대 경로("치경부/a.jpg", "Crown/PFM/16.jpg") → 바로 위 폴더 이름. */
function parentDir(relPath: string): string {
  const parts = relPath.split("/").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : "";
}

/** 브라우저 드롭 — 폴더째 놓아도 안쪽 파일까지 읽음. */
async function filesFromDrop(dt: DataTransfer): Promise<RawFile[]> {
  const entries = Array.from(dt.items)
    .map((it) => (it as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  if (entries.length === 0) return Array.from(dt.files).map((file) => ({ file, dir: "" }));
  const out: RawFile[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) {
      const file = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push({ file, dir: parentDir(e.fullPath) });
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (batch.length === 0) break;
        for (const c of batch) await walk(c);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

function fromInput(list: FileList | null): RawFile[] {
  return Array.from(list ?? []).map((file) => ({
    file,
    dir: parentDir((file as File & { webkitRelativePath?: string }).webkitRelativePath ?? ""),
  }));
}

function BulkUpload({
  existingTitles,
  onUploaded,
  onDone,
}: {
  existingTitles: Set<string>;
  onUploaded: (added: ConsultAsset[]) => void;
  onDone: (categoryId: string | null) => void;
}) {
  const [items, setItems] = useState<BulkItem[]>([]);
  const [ignored, setIgnored] = useState(0);
  const [category, setCategory] = useState<string>("general");
  const [catName, setCatName] = useState("");
  const [toCat, setToCat] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const busy = progress !== null;

  useEffect(() => {
    // webkitdirectory 는 React 타입에 없어 직접 지정
    folderRef.current?.setAttribute("webkitdirectory", "");
    folderRef.current?.setAttribute("directory", "");
  }, []);

  const uploadable = items.filter((x) => !x.skip);
  const dirs = [...new Set(uploadable.map((x) => x.dir).filter(Boolean))];
  const perFolder = dirs.length > 1; // 하위 폴더 여럿 → 폴더마다 카테고리

  const prepare = async (raw: RawFile[]) => {
    setResult("");
    setError("");
    const imgs: RawFile[] = [];
    let skipped = 0;
    for (const r of raw) {
      const img = asImageFile(r.file);
      if (img) imgs.push({ file: img, dir: r.dir });
      else skipped++;
    }
    imgs.sort((a, b) => a.dir.localeCompare(b.dir, "ko") || a.file.name.localeCompare(b.file.name, "ko", { numeric: true }));
    const seen = new Set<string>();
    const titleUse = new Map<string, number>();
    const next: BulkItem[] = [];
    for (const { file, dir } of imgs) {
      const h = await fileHash(file);
      const base = titleFromFileName(file.name, dir);
      let title = base;
      if (seen.has(h)) {
        next.push({ file, dir, title, skip: "dup" });
        continue;
      }
      seen.add(h);
      const n = (titleUse.get(base) ?? 0) + 1;
      titleUse.set(base, n);
      if (n > 1) title = `${base} (${n})`; // 제목만 같고 다른 사진 → 번호
      next.push(existingTitles.has(title) ? { file, dir, title, skip: "exists" } : { file, dir, title });
    }
    setItems(next);
    setIgnored(skipped);
    const ds = [...new Set(next.map((x) => x.dir).filter(Boolean))];
    setCatName(ds.length === 1 ? ds[0] : "");
    setToCat(ds.length > 0);
  };

  /** 카테고리 이름 → id(있으면 재사용, 없으면 생성). */
  const ensureCategory = async (name: string, cache: Map<string, string>, failed: string[]) => {
    if (cache.has(name)) return cache.get(name)!;
    const c = await createAssetCategory(name);
    if (!c.ok) {
      failed.push(`카테고리 '${name}': ${c.message}`);
      return null;
    }
    cache.set(name, c.category.id);
    return c.category.id;
  };

  const run = async () => {
    if (uploadable.length === 0) return;
    setError("");
    setResult("");
    setProgress({ done: 0, total: uploadable.length });
    const added: { asset: ConsultAsset; dir: string }[] = [];
    const failed: string[] = [];
    for (const it of uploadable) {
      try {
        const optimized = await compressImageFile(it.file);
        const fd = new FormData();
        fd.set("file", optimized);
        fd.set("title", it.title);
        fd.set("category", category);
        fd.set("caption", "");
        const r = await createConsultAsset(fd);
        if (r.ok) added.push({ asset: r.asset, dir: it.dir });
        else failed.push(`${it.title}: ${r.message}`);
      } catch {
        failed.push(`${it.title}: 업로드 실패`);
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    if (added.length) onUploaded(added.map((x) => x.asset));

    let lastCatId: string | null = null;
    const catNames: string[] = [];
    if (toCat && added.length) {
      // 폴더별(여럿) 또는 하나의 이름으로 묶기
      const groups = new Map<string, string[]>();
      for (const x of added) {
        const name = (perFolder ? x.dir : catName).trim();
        if (!name) continue;
        groups.set(name, [...(groups.get(name) ?? []), x.asset.id]);
      }
      if (groups.size) {
        const cache = new Map((await listCategoriesForManage()).map((c) => [c.name, c.id] as const));
        for (const [name, ids] of groups) {
          const catId = await ensureCategory(name, cache, failed);
          if (!catId) continue;
          const a = await addAssetsToCategory(catId, ids);
          if (!a.ok) failed.push(`'${name}'에 담기: ${a.message}`);
          else {
            lastCatId = catId;
            catNames.push(name);
          }
        }
      }
    }
    setProgress(null);
    setItems([]);
    const catText = catNames.length === 1 ? ` · '${catNames[0]}' 카테고리에 담음` : catNames.length > 1 ? ` · 카테고리 ${catNames.length}개에 나눠 담음` : "";
    setResult(
      `${added.length}장 올렸습니다${catText}.` +
        (failed.length ? ` 실패 ${failed.length}건 — 같은 폴더를 다시 올리면 실패한 것만 이어서 올라갑니다.` : ""),
    );
    if (failed.length) setError(failed.slice(0, 5).join("\n"));
    if (filesRef.current) filesRef.current.value = "";
    if (folderRef.current) folderRef.current.value = "";
    onDone(lastCatId);
  };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (busy) return;
        void filesFromDrop(e.dataTransfer).then(prepare);
      }}
      className={`rounded-xl border-2 border-dashed p-3 transition ${dragOver ? "border-sky-400 bg-sky-50" : "border-slate-200 bg-slate-50/60"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-700">여러 장 한 번에 올리기</span>
        <span className="text-xs text-slate-400">폴더를 여기에 끌어다 놓거나</span>
        <button type="button" disabled={busy} onClick={() => folderRef.current?.click()}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">폴더 선택</button>
        <button type="button" disabled={busy} onClick={() => filesRef.current?.click()}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">사진 여러 장 선택</button>
      </div>
      <input ref={filesRef} type="file" accept="image/*" multiple className="sr-only"
        onChange={(e) => void prepare(fromInput(e.target.files))} />
      <input ref={folderRef} type="file" multiple className="sr-only"
        onChange={(e) => void prepare(fromInput(e.target.files))} />

      {items.length > 0 && (
        <div className="mt-3 space-y-2">
          <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-lg bg-white p-2 text-xs">
            {items.map((it, i) => (
              <li key={i} className={`flex items-center gap-2 ${it.skip ? "text-slate-400" : "text-slate-700"}`}>
                {perFolder && <span className="w-20 shrink-0 truncate text-slate-400" title={it.dir}>{it.dir}</span>}
                <span className="min-w-0 flex-1 truncate" title={it.file.name}>{it.title}</span>
                {it.skip === "dup" && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[10px]">같은 사진 · 건너뜀</span>}
                {it.skip === "exists" && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[10px]">이미 있음 · 건너뜀</span>}
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-slate-400">
            제목은 파일 이름에서 만들고, 6자리 이상 숫자(차트번호·날짜)는 뺍니다.
            {ignored > 0 && ` 사진이 아닌 파일 ${ignored}개(링크·문서 등)는 제외했습니다.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={busy}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-slate-700" aria-label="분류">
              {CONSULT_ASSET_CATEGORIES.map((c) => (<option key={c.id} value={c.id}>{c.label}</option>))}
            </select>
            <label className="flex items-center gap-1 text-xs text-slate-600">
              <input type="checkbox" checked={toCat} disabled={busy} onChange={(e) => setToCat(e.target.checked)} />
              {perFolder ? `폴더 이름대로 카테고리 ${dirs.length}개에 나눠 담기` : "카테고리에도 담기"}
            </label>
            {toCat && !perFolder && (
              <input value={catName} onChange={(e) => setCatName(e.target.value)} disabled={busy} placeholder="카테고리 이름 (예: 치경부)"
                className="w-40 rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none focus:border-sky-500" />
            )}
            <button type="button" onClick={() => void run()} disabled={busy || uploadable.length === 0}
              className="ml-auto rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">
              {progress ? `올리는 중… ${progress.done}/${progress.total}` : `${uploadable.length}장 올리기`}
            </button>
            {!busy && (
              <button type="button" onClick={() => setItems([])} className="text-xs text-slate-400 hover:text-slate-600">취소</button>
            )}
          </div>
        </div>
      )}
      {result && <p className="mt-2 text-xs font-medium text-emerald-600">{result}</p>}
      {error && <p className="mt-1 whitespace-pre-line text-xs text-red-500">{error}</p>}
    </div>
  );
}
