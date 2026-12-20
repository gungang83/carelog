"use client";

// spec 045 §3 — 상담 세트 관리: 이야기(빈칸 {치아}·{선택: a|b}) + 설명 자료 + 영상 + 주의사항을 한 묶음으로.
//   보드의 [상담 세트]에서 고르면 기록 본문에 [케어 · 제목] / 사진 / ▶ 영상 / [주의사항 · 제목] 순서로 담긴다.
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { ConsultAsset } from "@/lib/consult-assets";
import type { ConsultPreset } from "@/lib/care/preset";
import { deletePreset, listPresetsForManage, reorderPresets, savePreset, type PresetInput } from "@/app/actions/consult-presets";

const EMPTY: PresetInput = { group_name: "", title: "", body: "", asset_ids: [], video_links: [], caution: "", active: true };

export function ConsultPresetsManager({ assets }: { assets: ConsultAsset[] }) {
  const [list, setList] = useState<ConsultPreset[] | null>(null);
  const [edit, setEdit] = useState<PresetInput | null>(null);
  const [msg, setMsg] = useState("");
  const [isPending, start] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    void listPresetsForManage().then(setList);
  }, []);

  const images = useMemo(() => assets.filter((a) => a.active && a.kind === "image" && a.image_url), [assets]);
  const groups = useMemo(() => [...new Set((list ?? []).map((p) => p.group_name).filter(Boolean))], [list]);

  function insertAtCursor(token: string) {
    if (!edit) return;
    const el = bodyRef.current;
    const pos = el ? el.selectionStart : edit.body.length;
    const body = edit.body.slice(0, pos) + token + edit.body.slice(pos);
    setEdit({ ...edit, body });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos + token.length, pos + token.length);
    });
  }

  function save() {
    if (!edit) return;
    setMsg("");
    const bad = edit.video_links.find((v) => (v.title.trim() || v.url.trim()) && !/^https:\/\//.test(v.url.trim()));
    if (bad) {
      setMsg(`'${bad.title.trim() || "영상"}' 주소를 https://로 시작하게 넣어 주세요.`);
      return;
    }
    start(async () => {
      const r = await savePreset(edit);
      if (!r.ok) return setMsg(r.message);
      setList((v) => {
        const cur = v ?? [];
        return cur.some((p) => p.id === r.preset.id) ? cur.map((p) => (p.id === r.preset.id ? r.preset : p)) : [...cur, r.preset];
      });
      setEdit(null);
      setMsg("✓ 저장됨");
      setTimeout(() => setMsg(""), 2500);
    });
  }

  function remove(id: string) {
    if (!window.confirm("이 세트를 지울까요?")) return;
    start(async () => {
      const r = await deletePreset(id);
      if (r.ok) setList((v) => (v ?? []).filter((p) => p.id !== id));
      else setMsg(r.message);
    });
  }

  function move(id: string, dir: -1 | 1) {
    const cur = [...(list ?? [])];
    const i = cur.findIndex((p) => p.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    setList(cur);
    start(async () => {
      await reorderPresets(cur.map((p) => p.id));
    });
  }

  if (list === null) return <p className="text-sm text-slate-400">불러오는 중…</p>;

  if (edit) {
    const field = "w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#B04B32]";
    return (
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-2">
          <input
            value={edit.title}
            onChange={(e) => setEdit({ ...edit, title: e.target.value })}
            placeholder="세트 이름 (예: 치경부 마모 — 레진)"
            maxLength={60}
            className={`${field} h-11 min-w-[14rem] flex-[2]`}
          />
          <input
            value={edit.group_name}
            onChange={(e) => setEdit({ ...edit, group_name: e.target.value })}
            placeholder="묶음 (예: 보존)"
            maxLength={20}
            list="preset-groups"
            className={`${field} h-11 w-36 flex-1`}
          />
          <datalist id="preset-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </div>

        <div>
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-500">오늘 나눈 이야기</span>
            <button type="button" onClick={() => insertAtCursor("{치아}")} className="h-8 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">
              + 치아 빈칸
            </button>
            <button
              type="button"
              onClick={() => insertAtCursor("{선택: 레진|글래스아이오노머}")}
              className="h-8 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              + 고르기 빈칸
            </button>
          </div>
          <textarea
            ref={bodyRef}
            value={edit.body}
            onChange={(e) => setEdit({ ...edit, body: e.target.value })}
            rows={5}
            placeholder={"{치아} 치아 목 부분이 칫솔질로 조금씩 패였어요.\n{선택: 레진|글래스아이오노머}으로 메우면 시린 느낌이 줄어요."}
            className={`${field} py-2 leading-relaxed`}
          />
          <p className="mt-1 text-xs text-slate-400">빈칸은 보드에서 고를 때 채워요. 한 줄이 환자 화면의 한 문단이 돼요.</p>
        </div>

        <div>
          <p className="mb-1 text-xs font-semibold text-slate-500">함께 볼 설명 자료 {edit.asset_ids.length ? `· ${edit.asset_ids.length}개` : ""}</p>
          {images.length === 0 ? (
            <p className="text-xs text-slate-400">위 &lsquo;상담 자료&rsquo;에 그림을 먼저 올려 주세요.</p>
          ) : (
            <div className="grid max-h-56 grid-cols-4 gap-1.5 overflow-y-auto rounded-lg bg-slate-50 p-1.5 sm:grid-cols-6">
              {images.map((a) => {
                const on = edit.asset_ids.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      setEdit({ ...edit, asset_ids: on ? edit.asset_ids.filter((x) => x !== a.id) : [...edit.asset_ids, a.id].slice(0, 12) })
                    }
                    className={`relative aspect-square overflow-hidden rounded-md border-2 bg-white ${on ? "border-[#B04B32]" : "border-transparent"}`}
                    title={a.title}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={a.image_url ?? ""} alt={a.title} className="size-full object-cover" loading="lazy" />
                    {on && (
                      <span className="absolute right-1 top-1 rounded bg-[#B04B32] px-1 text-[10px] font-bold text-white">
                        {edit.asset_ids.indexOf(a.id) + 1}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <p className="mb-1 text-xs font-semibold text-slate-500">영상으로 한 번 더 (유튜브 등 https 링크)</p>
          <div className="space-y-1.5">
            {edit.video_links.map((v, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
                <input
                  value={v.title}
                  onChange={(e) => setEdit({ ...edit, video_links: edit.video_links.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)) })}
                  placeholder="영상 이름"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[#B04B32] sm:w-44 sm:shrink-0"
                />
                <input
                  value={v.url}
                  onChange={(e) => setEdit({ ...edit, video_links: edit.video_links.map((x, k) => (k === i ? { ...x, url: e.target.value } : x)) })}
                  placeholder="영상 주소 붙여넣기 (https://youtu.be/…)"
                  inputMode="url"
                  className={`h-10 min-w-0 flex-1 rounded-lg border bg-white px-3 text-sm outline-none focus:border-[#B04B32] ${
                    v.url && !/^https:\/\//.test(v.url.trim()) ? "border-red-300" : "border-slate-300"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setEdit({ ...edit, video_links: edit.video_links.filter((_, k) => k !== i) })}
                  className="h-10 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs text-slate-400 hover:text-slate-600"
                >
                  빼기
                </button>
              </div>
            ))}
            {edit.video_links.length < 4 && (
              <button
                type="button"
                onClick={() => setEdit({ ...edit, video_links: [...edit.video_links, { title: "", url: "" }] })}
                className="h-9 rounded-lg border border-dashed border-slate-300 px-3 text-xs font-semibold text-slate-500"
              >
                + 영상 링크
              </button>
            )}
          </div>
        </div>

        <div>
          <p className="mb-1 text-xs font-semibold text-slate-500">꼭 지켜 주세요 (한 줄에 하나)</p>
          <textarea
            value={edit.caution}
            onChange={(e) => setEdit({ ...edit, caution: e.target.value })}
            rows={3}
            placeholder={"오늘 하루는 딱딱한 음식을 피해 주세요.\n칫솔은 부드러운 모로 살살 닦아 주세요."}
            className={`${field} py-2 leading-relaxed`}
          />
        </div>

        <div className="flex items-center gap-2">
          <button type="button" onClick={save} disabled={isPending} className="h-10 rounded-lg bg-[#B04B32] px-4 text-sm font-semibold text-white disabled:opacity-50">
            {isPending ? "저장 중…" : "세트 저장"}
          </button>
          <button type="button" onClick={() => setEdit(null)} className="h-10 rounded-lg px-3 text-sm text-slate-500 hover:bg-slate-50">
            취소
          </button>
          {msg && <span className="text-xs text-red-600">{msg}</span>}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs text-slate-500">자주 하는 설명을 세트로 만들어 두면, 보드에서 한 번에 이야기·자료·영상·주의사항이 담겨요.</p>
      {list.length === 0 ? (
        <p className="rounded-lg bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">아직 만든 세트가 없어요.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
          {list.map((p, i) => (
            <li key={p.id} className="flex items-center gap-2 px-3 py-2">
              {p.assets[0]?.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.assets[0].image_url} alt="" className="size-10 shrink-0 rounded-md object-cover" loading="lazy" />
              ) : (
                <span className="size-10 shrink-0 rounded-md bg-[#FBF0EB]" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800">{p.title}</span>
                <span className="block text-xs text-slate-500">
                  {[p.group_name, p.assets.length ? `자료 ${p.assets.length}` : "", p.video_links.length ? `영상 ${p.video_links.length}` : "", p.use_count ? `${p.use_count}번 씀` : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <button type="button" onClick={() => move(p.id, -1)} disabled={i === 0} className="size-9 rounded-md text-slate-400 hover:bg-slate-50 disabled:opacity-30" aria-label="위로">
                ↑
              </button>
              <button
                type="button"
                onClick={() => move(p.id, 1)}
                disabled={i === list.length - 1}
                className="size-9 rounded-md text-slate-400 hover:bg-slate-50 disabled:opacity-30"
                aria-label="아래로"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={() =>
                  setEdit({
                    id: p.id,
                    group_name: p.group_name,
                    title: p.title,
                    body: p.body,
                    asset_ids: p.asset_ids,
                    video_links: p.video_links,
                    caution: p.caution,
                    active: p.active,
                  })
                }
                className="h-9 rounded-md px-2.5 text-xs font-semibold text-[#1D5F99] hover:bg-slate-50"
              >
                고치기
              </button>
              <button type="button" onClick={() => remove(p.id)} className="h-9 rounded-md px-2 text-xs text-slate-400 hover:text-slate-600">
                지우기
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setEdit({ ...EMPTY })} className="h-10 rounded-lg bg-[#B04B32] px-4 text-sm font-semibold text-white">
          + 새 세트
        </button>
        {msg && <span className="text-xs text-emerald-700">{msg}</span>}
      </div>
    </div>
  );
}
