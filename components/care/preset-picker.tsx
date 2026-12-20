"use client";

// spec 045 §3-2 — 보드의 [상담 세트]: 묶음 탭 + 카드. 누르면 바로 담고, 빈칸이 있으면 치아 표·보기 칩을 콕콕.
import { useMemo, useState } from "react";
import type { ConsultPreset } from "@/lib/care/preset";
import { FDI_LOWER, FDI_UPPER, presetBlanks, presetSegments, teethLabel } from "@/lib/care/preset";
import { Icon, Sheet, SheetHead } from "@/components/care/ui";

export function PresetPicker({
  presets,
  loading,
  sqlMissing,
  onClose,
  onInsert,
}: {
  presets: ConsultPreset[];
  loading?: boolean;
  sqlMissing?: boolean;
  onClose: () => void;
  onInsert: (p: ConsultPreset, values: Record<string, string>) => void;
}) {
  const groups = useMemo(() => [...new Set(presets.map((p) => p.group_name).filter(Boolean))], [presets]);
  const frequent = useMemo(() => [...presets].filter((p) => p.use_count > 0).sort((a, b) => b.use_count - a.use_count).slice(0, 6), [presets]);
  const [tab, setTab] = useState<string>(frequent.length ? "__freq" : "__all");
  const [filling, setFilling] = useState<ConsultPreset | null>(null);

  const list = tab === "__freq" ? frequent : tab === "__all" ? presets : presets.filter((p) => p.group_name === tab);

  function pick(p: ConsultPreset) {
    if (presetBlanks(p.body).length) setFilling(p);
    else onInsert(p, {});
  }

  return (
    <Sheet onClose={onClose} label="상담 세트" wide>
      {filling ? (
        <FillBlanks preset={filling} onBack={() => setFilling(null)} onClose={onClose} onDone={(v) => onInsert(filling, v)} />
      ) : (
        <>
          <SheetHead title="상담 세트" sub="누르면 문구·사진·영상·주의사항이 한 번에 담겨요" onClose={onClose} />
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-[#E4E2DC] bg-white px-5 py-2">
            {[
              ...(frequent.length ? [{ k: "__freq", label: "자주 쓰는" }] : []),
              { k: "__all", label: "전체" },
              ...groups.map((g) => ({ k: g, label: g })),
            ].map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setTab(t.k)}
                className={`h-10 shrink-0 rounded-full px-4 text-[14px] font-semibold ${tab === t.k ? "bg-[#1D5F99] text-white" : "text-[#5B6470] hover:bg-[#F6F5F2]"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="min-h-[300px] flex-1 overflow-y-auto p-5">
            {loading ? (
              <p className="py-16 text-center text-[14px] text-[#8A919A]">불러오는 중…</p>
            ) : sqlMissing ? (
              <p className="py-16 text-center text-[14px] text-[#5B6470]">상담 세트를 쓰려면 새 기능 SQL을 먼저 실행해 주세요.</p>
            ) : list.length === 0 ? (
              <div className="py-16 text-center text-[14px] text-[#5B6470]">
                <p>아직 만든 세트가 없어요.</p>
                <p className="mt-1 text-[13px] text-[#8A919A]">설정 → 상담 세트에서 만들 수 있어요. 만든 뒤 이 창을 다시 열면 보여요.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((p) => {
                  const thumb = p.assets.find((a) => a.image_url)?.image_url;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => pick(p)}
                      className="group flex min-h-[112px] gap-3 rounded-2xl border border-[#E4E2DC] bg-white p-3 text-left transition hover:border-[#B04B32] hover:bg-[#FDF7F4]"
                    >
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} alt="" className="h-[88px] w-[88px] shrink-0 rounded-xl object-cover" />
                      ) : (
                        <span className="flex h-[88px] w-[88px] shrink-0 items-center justify-center rounded-xl bg-[#FBF0EB] text-[#B04B32]">
                          <Icon name="layers" size={28} />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col">
                        {p.group_name && <span className="text-[12px] font-semibold text-[#B04B32]">{p.group_name}</span>}
                        <span className="text-[16px] font-bold leading-snug">{p.title}</span>
                        <span className="mt-1 line-clamp-2 text-[12.5px] leading-5 text-[#5B6470]">{p.body.replace(/\{(치아|선택[^}]*)\}/g, "○")}</span>
                        <span className="mt-auto flex gap-2 pt-1.5 text-[12px] text-[#8A919A]">
                          {p.assets.filter((a) => a.image_url).length > 0 && <span>사진 {p.assets.filter((a) => a.image_url).length}</span>}
                          {p.video_links.length + p.assets.filter((a) => a.kind === "video_link").length > 0 && (
                            <span>영상 {p.video_links.length + p.assets.filter((a) => a.kind === "video_link").length}</span>
                          )}
                          {p.caution && <span>주의사항</span>}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}

function FillBlanks({
  preset,
  onBack,
  onClose,
  onDone,
}: {
  preset: ConsultPreset;
  onBack: () => void;
  onClose: () => void;
  onDone: (values: Record<string, string>) => void;
}) {
  const segs = useMemo(() => presetSegments(preset.body), [preset.body]);
  const blanks = segs.flatMap((s) => (s.kind === "blank" ? [s.blank] : []));
  const [teeth, setTeeth] = useState<Record<string, string[]>>({});
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [active, setActive] = useState(blanks[0]?.key ?? "");

  const values: Record<string, string> = {};
  for (const b of blanks) {
    if (b.kind === "tooth") values[b.key] = teethLabel(teeth[b.key] ?? []);
    else values[b.key] = choice[b.key] ?? "";
  }
  const cur = blanks.find((b) => b.key === active);

  function toggleTooth(key: string, t: string) {
    setTeeth((m) => {
      const list = m[key] ?? [];
      const next = list.includes(t) ? list.filter((x) => x !== t) : [...list, t];
      const order = [...FDI_UPPER, ...FDI_LOWER];
      return { ...m, [key]: next.sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
    });
  }

  return (
    <>
      <SheetHead
        title={preset.title}
        sub="빈칸을 눌러 채워 주세요"
        onClose={onClose}
        right={
          <button type="button" onClick={onBack} className="flex h-11 items-center gap-1 rounded-xl px-3 text-[14px] font-semibold text-[#5B6470] hover:bg-[#F6F5F2]">
            <Icon name="back" size={18} /> 세트 목록
          </button>
        }
      />
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
        <div className="rounded-2xl border border-[#F0DDD3] bg-[#FDF7F4] p-4 text-[16px] leading-8">
          {segs.map((s, i) =>
            s.kind === "text" ? (
              <span key={i} className="whitespace-pre-wrap">
                {s.text}
              </span>
            ) : (
              <button
                key={i}
                type="button"
                onClick={() => setActive(s.blank.key)}
                className={`mx-0.5 inline-flex h-9 items-center rounded-lg border px-2.5 align-middle text-[15px] font-semibold ${
                  active === s.blank.key ? "border-[#B04B32] bg-white text-[#8E3A25] ring-2 ring-[#B04B32]/20" : "border-[#E9D3C8] bg-white text-[#8E3A25]"
                }`}
              >
                {values[s.blank.key] || (s.blank.kind === "tooth" ? "치아 고르기" : "고르기")}
              </button>
            ),
          )}
        </div>

        {cur?.kind === "tooth" && (
          <div className="space-y-2">
            <p className="text-[13px] font-semibold text-[#5B6470]">치아를 눌러 고르세요 (여러 개 가능 · 환자 기준)</p>
            {[FDI_UPPER, FDI_LOWER].map((row, ri) => (
              <div key={ri} className="grid grid-cols-16 gap-1" style={{ gridTemplateColumns: "repeat(16, minmax(0, 1fr))" }}>
                {row.map((t, i) => {
                  const on = (teeth[cur.key] ?? []).includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleTooth(cur.key, t)}
                      className={`h-12 rounded-lg border text-[14px] font-semibold tabular-nums ${i === 8 ? "ml-1" : ""} ${
                        on ? "border-[#B04B32] bg-[#B04B32] text-white" : "border-[#E4E2DC] bg-white text-[#1F2328] hover:border-[#B04B32]"
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        {cur?.kind === "choice" && (
          <div className="flex flex-wrap gap-2">
            {cur.options.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => {
                  setChoice((m) => ({ ...m, [cur.key]: o }));
                  const next = blanks[blanks.findIndex((b) => b.key === cur.key) + 1];
                  if (next) setActive(next.key);
                }}
                className={`h-12 rounded-xl border px-5 text-[16px] font-semibold ${
                  choice[cur.key] === o ? "border-[#B04B32] bg-[#B04B32] text-white" : "border-[#E4E2DC] bg-white hover:border-[#B04B32]"
                }`}
              >
                {o}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-[#E4E2DC] bg-white px-5 py-3">
        <button
          type="button"
          onClick={() => onDone(values)}
          className="h-12 rounded-xl bg-[#B04B32] px-6 text-[16px] font-bold text-white hover:bg-[#8E3A25]"
        >
          기록에 담기
        </button>
      </div>
    </>
  );
}
