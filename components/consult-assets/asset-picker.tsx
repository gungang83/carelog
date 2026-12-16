"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { CONSULT_ASSET_CATEGORIES, categoryLabel, type ConsultAsset, type PickerData } from "@/lib/consult-assets";
import { getPickerData, createConsultAsset } from "@/app/actions/consult-assets";
import { compressImageFile } from "@/lib/image/optimize";
import { DrawEditor, type DrawResult } from "@/components/draw/draw-editor";
import type { DrawDoc, DrawPaper } from "@/lib/draw/doc";
import { pruneRecentAssets, pushRecentAsset, readRecentAssets, RECENT_EVENT, type RecentAsset } from "@/lib/consult-assets-recent";

export type AssetInsertPayload = {
  kind: "image" | "video_link";
  image_url: string | null;
  link_url: string | null;
  title: string;
  caption: string | null;
};

// spec 025/026/029 — 상담 에디터 자료 픽커.
//   기본 뷰 = 기관이 구성한 카테고리(큐레이션). '전체 Library' 탭 = 우리 기관/Carelog 제공 + 분류·검색.
//   카테고리 미구성 기관은 Library 뷰 폴백. 스테이지(크게 열고 그리기)·빈 캔버스·즉석 업로드 유지.
export function AssetPicker({
  onInsert,
  onInsertAnnotated,
  onClose,
  initialAsset,
}: {
  onInsert: (asset: AssetInsertPayload) => void;
  onInsertAnnotated?: (r: DrawResult) => void;
  onClose: () => void;
  /** spec 044 §7 — 상담보드 '최근 자료' 썸네일에서 열면 바로 그 자료를 크게 연다 */
  initialAsset?: RecentAsset | null;
}) {
  const [data, setData] = useState<PickerData | null>(null);
  // view: "recent" · 카테고리 id · "library"
  const [view, setView] = useState<string>("library");
  const [recent, setRecent] = useState<RecentAsset[]>([]);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [libTab, setLibTab] = useState<"mine" | "global">("mine");
  const [libFilter, setLibFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<RecentAsset | null>(null);
  const [withCaption, setWithCaption] = useState(true);
  const [uploadTitle, setUploadTitle] = useState("");
  // 스테이지 — 자료 이미지(원본 = 자료 URL, 다시 올리지 않음) 또는 빈 종이
  //   key = 그림별 기억 키(자료 주소 또는 blank:종이). 그림을 바꿨다 돌아와도 그린 것이 남는다.
  const [stage, setStage] = useState<{ key: string; image: Blob | null; ref?: string; paper?: DrawPaper; assetId?: string } | null>(null);
  const drawn = useRef(new Map<string, DrawDoc>());
  const [inked, setInked] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState("");
  const [stageBusy, setStageBusy] = useState(false);
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const sync = () => setRecent(readRecentAssets());
    sync();
    window.addEventListener(RECENT_EVENT, sync);
    if (initialAsset) pickRef.current(initialAsset);
    getPickerData()
      .then((d) => {
        setData(d);
        const known = new Set([...d.mine, ...d.global, ...d.categories.flatMap((c) => c.items.map((i) => i.asset))].map((a) => a.id));
        pruneRecentAssets(known, d.mine[0]?.institution_id ?? null);
        if (readRecentAssets().some((a) => known.has(a.id))) setView("recent");
        else if (d.categories.length > 0) setView(d.categories[0].id);
      })
      .catch(() => setData({ categories: [], mine: [], global: [] }));
    return () => window.removeEventListener(RECENT_EVENT, sync);
    // 열 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasCategories = (data?.categories.length ?? 0) > 0;

  // 최근 사용 — id → 자료(지금 볼 수 있는 것만, 다른 기관·삭제된 자료는 자연히 빠짐)
  const recentAssets: RecentAsset[] = useMemo(() => {
    if (!data) return recent;
    const byId = new Map<string, ConsultAsset>();
    for (const a of [...data.mine, ...data.global, ...data.categories.flatMap((c) => c.items.map((i) => i.asset))]) byId.set(a.id, a);
    return recent.map((r) => byId.get(r.id)).filter((a): a is ConsultAsset => !!a);
  }, [data, recent]);

  const visibleAssets: RecentAsset[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (a: RecentAsset) => !q || a.title.toLowerCase().includes(q) || (a.caption ?? "").toLowerCase().includes(q);
    if (view === "recent") return recentAssets.filter(match);
    if (!data) return [];
    const matchC = (a: ConsultAsset) => !q || a.title.toLowerCase().includes(q) || (a.caption ?? "").toLowerCase().includes(q);
    if (view !== "library") {
      const cat = data.categories.find((c) => c.id === view);
      return (cat?.items ?? []).map((i) => i.asset).filter(matchC);
    }
    const src = libTab === "mine" ? data.mine : data.global;
    return src.filter((a) => (libFilter === "all" || a.category === libFilter) && matchC(a));
  }, [data, view, libTab, libFilter, query, recentAssets]);

  const insert = (a: RecentAsset) => {
    pushRecentAsset(a);
    onInsert({
      kind: (a.kind ?? "image") as "image" | "video_link",
      image_url: a.image_url,
      link_url: a.link_url,
      title: a.title,
      caption: withCaption ? a.caption : null,
    });
    onClose();
  };

  // spec 026 — 스테이지로 크게 열기(그리며 설명 → 기록에 담기)
  const openStage = async (a: RecentAsset) => {
    if (!a.image_url || stageBusy) return;
    if (stage?.key === a.image_url) return; // 이미 보고 있는 그림
    setStageBusy(true);
    setOpeningId(a.id);
    setError("");
    try {
      const res = await fetch(a.image_url);
      if (!res.ok) throw new Error(String(res.status));
      setStage({ key: a.image_url, image: await res.blob(), ref: a.image_url, assetId: a.id });
      pushRecentAsset(a);
    } catch {
      setError("이미지를 열지 못했습니다.");
    } finally {
      setStageBusy(false);
      setOpeningId(null);
    }
  };

  // spec 044 — 자료를 누르면 바로 크게 열고 그리기(중간 미리보기 없음). 영상·그리기 미지원 화면은 미리보기.
  const pick = (a: RecentAsset) => {
    if (a.kind !== "video_link" && a.image_url && onInsertAnnotated) void openStage(a);
    else setPreview(a);
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;

  // spec 028 확장 — 빈 캔버스(백지·모눈·줄노트) → 바로 스테이지
  const openBlankCanvas = (tpl: "blank" | "grid" | "lined") => {
    const paper: DrawPaper = tpl === "blank" ? "plain" : tpl;
    setStage({ key: `blank:${paper}`, image: null, paper });
  };

  // 즉석 업로드 → 기관 Library 등록 + 바로 삽입 (기능 권한 없으면 서버가 거절 메시지)
  const handleQuickUpload = (file: File | null) => {
    if (!file) return;
    setError("");
    startTransition(async () => {
      try {
        const optimized = await compressImageFile(file);
        const fd = new FormData();
        fd.set("file", optimized);
        fd.set("title", uploadTitle.trim() || file.name.replace(/\.[^.]+$/, ""));
        fd.set("category", libFilter !== "all" ? libFilter : "general");
        const r = await createConsultAsset(fd);
        if (!r.ok) {
          setError(r.message);
          return;
        }
        insert(r.asset);
      } catch {
        setError("이미지 처리에 실패했습니다.");
      }
    });
  };

  // 스테이지 옆 썸네일 목록 — 지금 보던 목록(카테고리·최근) 그대로, 사진만
  const railAssets = visibleAssets.filter((a) => a.kind !== "video_link" && a.image_url);
  const stageRail = (
    <>
      <select value={view} onChange={(e) => setView(e.target.value)} aria-label="자료 목록"
        className="m-1.5 mb-0 shrink-0 rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-semibold text-slate-700">
        {recentAssets.length > 0 && <option value="recent">🕘 최근</option>}
        {(data?.categories ?? []).map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        <option value="library">{hasCategories ? "전체 Library" : "전체"}</option>
      </select>
      {toast && <p className="pointer-events-none absolute inset-x-1.5 top-1.5 z-10 rounded bg-emerald-600 py-1 text-center text-[10px] font-semibold text-white shadow ">✓ {toast}</p>}
      <ul className="flex min-h-0 flex-1 gap-1.5 overflow-x-auto p-1.5 sm:flex-col sm:overflow-y-auto sm:overflow-x-hidden">
        {data === null && railAssets.length === 0 ? (
          <li className="p-2 text-[11px] text-slate-400">불러오는 중…</li>
        ) : railAssets.length === 0 ? (
          <li className="p-2 text-[11px] text-slate-400">사진이 없습니다</li>
        ) : (
          railAssets.map((a) => {
            const k = a.image_url!;
            const active = stage?.key === k;
            return (
              <li key={`rail-${view}-${a.id}`} className="shrink-0">
                <button type="button" onClick={() => void openStage(a)} disabled={stageBusy} title={a.title}
                  className={`relative block w-16 overflow-hidden rounded-lg border bg-white text-left transition sm:w-full ${active ? "border-sky-500 ring-2 ring-sky-400" : "border-slate-200 hover:border-sky-300"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.image_url!} alt={a.title} loading="lazy" className="h-11 w-full object-cover sm:h-16" />
                  <p className="hidden truncate px-1 py-0.5 text-[10px] text-slate-600 sm:block">{a.title}</p>
                  {openingId === a.id && <span className="absolute inset-0 flex items-center justify-center bg-white/70 text-[10px] font-semibold text-teal-700">여는 중…</span>}
                  {(inked.has(k) || saved.has(k)) && (
                    <span className={`absolute right-0.5 top-0.5 rounded px-1 text-[9px] font-bold text-white ${saved.has(k) ? "bg-emerald-500" : "bg-rose-500"}`}>
                      {saved.has(k) ? "✓" : "✏"}
                    </span>
                  )}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </>
  );

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose} role="dialog" aria-label="상담 자료 선택">
      <div className="relative flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        {/* 헤더 */}
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-800">📚 상담 자료</h3>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="검색"
            className="ml-2 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-sky-500" />
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="닫기">✕</button>
        </div>

        {/* 뷰 선택: 기관 카테고리(큐레이션) + 전체 Library */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-4 py-2">
          {recentAssets.length > 0 && (
            <button type="button" onClick={() => setView("recent")}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${view === "recent" ? "bg-amber-500 text-white" : "bg-amber-50 text-amber-700 hover:bg-amber-100"}`}>
              🕘 최근
            </button>
          )}
          {(data?.categories ?? []).map((c) => (
            <button key={c.id} type="button" onClick={() => setView(c.id)}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${view === c.id ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {c.name}
            </button>
          ))}
          <button type="button" onClick={() => setView("library")}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${view === "library" ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
            {hasCategories ? "전체 Library" : "전체"}
          </button>
        </div>

        {/* Library 뷰 보조 필터 */}
        {view === "library" && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 px-4 py-2">
            {(["mine", "global"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setLibTab(t)}
                className={`rounded-full px-2.5 py-1 text-xs font-semibold transition ${libTab === t ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                {t === "mine" ? "우리 기관" : "Carelog 제공"}
              </button>
            ))}
            <span className="mx-0.5 h-4 w-px bg-slate-200" />
            {[{ id: "all", label: "전체" }, ...CONSULT_ASSET_CATEGORIES].map((c) => (
              <button key={c.id} type="button" onClick={() => setLibFilter(c.id)}
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${libFilter === c.id ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                {c.label}
              </button>
            ))}
          </div>
        )}

        {/* 빈 캔버스 */}
        {onInsertAnnotated && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50/60 px-4 py-2">
            <span className="text-[11px] font-semibold text-slate-500">🗒 빈 캔버스에 그리기:</span>
            {([{ tpl: "blank", label: "백지" }, { tpl: "grid", label: "모눈" }, { tpl: "lined", label: "줄노트" }] as const).map(({ tpl, label }) => (
              <button key={tpl} type="button" onClick={() => openBlankCanvas(tpl)}
                className="rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-700 transition hover:bg-teal-100"
                title={`${label}를 전체화면으로 열어 그리며 설명 — '기록에 담기'로 삽입`}>
                {label}
              </button>
            ))}
          </div>
        )}

        {/* 본문 */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {data === null ? (
            <p className="py-10 text-center text-sm text-slate-400">불러오는 중…</p>
          ) : visibleAssets.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              {view === "recent" ? (
                "최근 사용한 자료가 없습니다."
              ) : view !== "library" ? (
                <>이 카테고리에 담긴 자료가 없습니다.<br />설정 → 상담 자료에서 Library의 자료를 담아 구성하세요.</>
              ) : (data.mine.length + data.global.length) === 0 ? (
                <>등록된 상담 자료가 없습니다.<br />설정 → 상담 자료에서 미리 등록하거나, 아래에서 바로 올려 쓰세요.</>
              ) : (
                "검색 결과가 없습니다."
              )}
            </div>
          ) : (
            <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {visibleAssets.map((a) => (
                <li key={`${view}-${a.id}`} className="group relative">
                  <button type="button" onClick={() => pick(a)} disabled={stageBusy}
                    className="relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-white text-left shadow-sm transition hover:border-sky-400 hover:shadow disabled:cursor-wait" title={a.title}>
                    {openingId === a.id && (
                      <span className="absolute inset-0 z-[1] flex items-center justify-center bg-white/70 text-[11px] font-semibold text-teal-700">여는 중…</span>
                    )}
                    {a.kind === "video_link" || !a.image_url ? (
                      <div className="flex h-20 w-full items-center justify-center bg-slate-800 text-2xl text-white">▶</div>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={a.image_url} alt={a.title} loading="lazy" className="h-20 w-full object-cover" />
                    )}
                    <p className="truncate px-2 py-1.5 text-[11px] font-medium text-slate-700">
                      {a.kind === "video_link" ? "▶ " : ""}{a.title}
                    </p>
                    {a.institution_id === null && (
                      <span className="absolute right-1 top-1 rounded bg-violet-500/90 px-1 text-[9px] font-semibold text-white">Carelog</span>
                    )}
                  </button>
                  {a.kind !== "video_link" && a.image_url && onInsertAnnotated && (
                    <button type="button" onClick={() => insert(a)} disabled={stageBusy}
                      className="absolute left-1 top-1 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 shadow-sm ring-1 ring-slate-200 transition hover:bg-sky-50 sm:opacity-0 sm:group-hover:opacity-100"
                      title="그리지 않고 그대로 에디터에 넣기">
                      + 그대로
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 푸터: 캡션 옵션 + 즉석 업로드 */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-2.5">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={withCaption} onChange={(e) => setWithCaption(e.target.checked)} className="size-3.5 rounded border-slate-300" />
            설명 문구 함께 삽입
          </label>
          <div className="ml-auto flex items-center gap-2">
            <input value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="새 자료 제목(선택)"
              className="w-36 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-sky-500" />
            <button type="button" onClick={() => fileRef.current?.click()} disabled={isPending}
              className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-100 disabled:opacity-50">
              {isPending ? "올리는 중…" : "+ 바로 올려 삽입"}
            </button>
          </div>
          {error && <p className="w-full text-xs text-red-500">{error}</p>}
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="sr-only"
          onChange={(e) => { handleQuickUpload(e.target.files?.[0] ?? null); if (fileRef.current) fileRef.current.value = ""; }} />

        {/* 확대 미리보기 */}
        {preview && (
          <div className="absolute inset-0 z-10 flex flex-col bg-white" role="dialog" aria-label={`${preview.title} 미리보기`}>
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
              <button type="button" onClick={() => setPreview(null)} className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100">← 목록</button>
              <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{preview.title}</p>
              {preview.institution_id === null && (
                <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-600">Carelog 제공</span>
              )}
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">{categoryLabel(preview.category)}</span>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-slate-50 p-4">
              {preview.kind === "video_link" || !preview.image_url ? (
                <div className="space-y-3 text-center">
                  <div className="mx-auto flex h-24 w-40 items-center justify-center rounded-xl bg-slate-800 text-4xl text-white">▶</div>
                  {preview.link_url && (
                    <a href={preview.link_url} target="_blank" rel="noopener noreferrer" className="block break-all text-xs text-sky-600 underline">{preview.link_url}</a>
                  )}
                  <p className="text-[11px] text-slate-400">영상은 링크로 기록에 담겨요 — 환자에게 전달되면 대기실·집에서 볼 수 있어요.</p>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.image_url} alt={preview.title} className="max-h-full max-w-full rounded-lg object-contain" />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
              <p className="min-w-0 flex-1 truncate text-xs text-slate-500">{preview.caption ?? ""}</p>
              <div className="flex shrink-0 gap-2">
                {preview.kind !== "video_link" && preview.image_url && onInsertAnnotated && (
                  <button type="button" onClick={() => openStage(preview)} disabled={stageBusy}
                    className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-sm font-semibold text-teal-700 transition hover:bg-teal-100 disabled:opacity-50"
                    title="전체화면으로 열고 펜/마우스로 그리며 설명 — '기록에 담기'로 그린 스냅샷 삽입">
                    {stageBusy ? "여는 중…" : "🖊 크게 열고 그리기"}
                  </button>
                )}
                <button type="button" onClick={() => insert(preview)}
                  className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-700">
                  {preview.kind === "video_link" ? "기록에 넣기" : "에디터에 삽입"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* spec 026 스테이지 — 그리며 설명 → 기록에 담기. spec 044: 옆 썸네일로 그림을 바꿔 가며 보여 주기 */}
        {stage && (
          <DrawEditor
            key={stage.key}
            image={stage.image}
            doc={drawn.current.get(stage.key) ?? null}
            base={{ ref: stage.ref, paper: stage.paper }}
            title={stage.image ? "크게 보며 그리기" : "빈 캔버스"}
            saveLabel={saved.has(stage.key) ? "✓ 담음 · 다시 담기" : "기록에 담기"}
            closeLabel="닫기"
            rail={stageRail}
            onDocChange={(d) => {
              drawn.current.set(stage.key, d);
              const has = d.items.length > 0;
              setInked((prev) => {
                if (prev.has(stage.key) === has) return prev;
                const next = new Set(prev);
                if (has) next.add(stage.key);
                else next.delete(stage.key);
                return next;
              });
            }}
            onClose={() => {
              setStage(null);
              onClose();
            }}
            onSave={(r) => {
              onInsertAnnotated?.(r);
              setSaved((prev) => new Set(prev).add(stage.key));
              setToast("기록에 담았습니다");
              window.setTimeout(() => setToast(""), 1800);
            }}
          />
        )}
      </div>
    </div>
  );
}
