"use client";

/**
 * money brief — 페이지 참여도 계측 (GTM dataLayer 전용)
 *
 * 밀어 넣는 이벤트
 *  1) spa_page_view   : 클라이언트 라우팅으로 페이지가 바뀔 때 (최초 로드는 GA4 기본 page_view가 담당)
 *  2) scroll_depth    : 25 / 50 / 75 / 90 / 100% 도달 시 1회씩
 *  3) time_on_page    : 활성 체류 10 / 30 / 60 / 120 / 180 / 300초 도달 시 1회씩
 *  4) page_engagement : 이탈·탭 전환·라우팅 시 "직전 전송 이후 늘어난 초"를 델타로 전송
 *                       → GA4에서 engagement_seconds 를 합계(SUM)하면 총 체류시간이 돼요.
 *  5) ai_referral     : ChatGPT·Perplexity 등 생성형 AI 답변을 거쳐 들어온 방문 (세션 최초 1회)
 *                       → GEO(생성형 검색 최적화) 성과를 직접 확인하는 지표예요.
 *
 * 체류시간은 탭이 보이는 동안만 누적해요(백그라운드 시간 제외).
 *
 * 콘텐츠 구분 (GA 트래킹 규칙판 4번)
 *  - 위 5개 이벤트 모두에 content_type(페이지 종류), content_group(글 주제)을 붙여요.
 *  - content_type: home / guide / tool / about  (주소로 판별)
 *  - content_group: 글 페이지가 심어 둔 카테고리 이름 (없으면 보내지 않음)
 *  - GTM 자동 page_view 에는 아직 붙지 않아요(컨테이너 로드 시점이 앞서서).
 */

import { Suspense, useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";

type DL = Record<string, unknown>;

declare global {
  interface Window {
    dataLayer?: DL[];
  }
}

function push(payload: DL) {
  if (typeof window === "undefined") return;
  window.dataLayer = window.dataLayer || [];
  window.dataLayer.push(payload);
}

const SCROLL_MARKS = [25, 50, 75, 90, 100];
const TIME_MARKS = [10, 30, 60, 120, 180, 300];

/**
 * 생성형 AI 유입 판별표.
 * GA4 기본 채널 그룹에서는 이 트래픽이 대부분 Referral 로만 잡혀 따로 세기 어려워요.
 * 도메인이 바뀌거나 새 서비스가 생기면 여기만 고치면 돼요.
 */
const AI_REFERRERS: [RegExp, string][] = [
  [/(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/, "ChatGPT"],
  [/(^|\.)perplexity\.ai$/, "Perplexity"],
  [/(^|\.)claude\.ai$/, "Claude"],
  [/(^|\.)gemini\.google\.com$|(^|\.)bard\.google\.com$/, "Gemini"],
  [/(^|\.)copilot\.microsoft\.com$/, "Microsoft Copilot"],
  [/(^|\.)grok\.com$|(^|\.)x\.ai$/, "Grok"],
  [/(^|\.)you\.com$/, "You.com"],
  [/(^|\.)poe\.com$/, "Poe"],
  [/(^|\.)wrtn\.ai$/, "뤼튼"],
  [/(^|\.)liner\.com$/, "Liner"],
  [/(^|\.)genspark\.ai$/, "Genspark"],
  [/(^|\.)felo\.ai$/, "Felo"],
];

/** 주소로 페이지 종류를 판별. 새 최상위 페이지가 생기면 여기에 추가해요. */
function detectContentType(path: string): string {
  if (path === "/") return "home";
  if (path === "/guides" || path.startsWith("/guides/")) return "guide";
  if (path.startsWith("/calculator")) return "tool";
  if (path.startsWith("/about")) return "about";
  return "other";
}

/** 두 값을 한꺼번에 반환. content_group 은 글 페이지의 표식에서 읽어요(없으면 생략). */
function contentMeta(path: string): DL {
  const meta: DL = { content_type: detectContentType(path) };
  const group = document
    .querySelector("[data-content-group]")
    ?.getAttribute("data-content-group");
  if (group) meta.content_group = group;
  return meta;
}

function detectAiSource(): string | null {
  // 1) ChatGPT 등은 링크에 utm_source 를 붙여 보내요.
  const utm = new URLSearchParams(window.location.search).get("utm_source") || "";
  for (const [re, name] of AI_REFERRERS) {
    if (re.test(utm.toLowerCase().replace(/^https?:\/\//, ""))) return name;
  }
  // 2) 그 외에는 referrer 호스트로 판별
  if (!document.referrer) return null;
  let host = "";
  try {
    host = new URL(document.referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === window.location.hostname) return null;
  for (const [re, name] of AI_REFERRERS) if (re.test(host)) return name;
  return null;
}

function Tracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const qs = searchParams.toString();
  const pagePath = pathname + (qs ? `?${qs}` : "");
  const isFirst = useRef(true);

  useEffect(() => {
    // 이 페이지의 콘텐츠 구분 값은 들어온 시점에 잡아 둬요.
    // (페이지를 떠날 때 보내는 마지막 이벤트가 새 페이지 값을 달고 나가는 것을 막기 위해)
    let meta = contentMeta(pathname);

    // ---------- 1) SPA 페이지뷰 ----------
    let pvTimer = 0;
    if (isFirst.current) {
      // 최초 진입은 GTM 컨테이너 로드 시 GA4 구성 태그가 page_view를 이미 보내요.
      isFirst.current = false;
      // 생성형 AI 유입은 세션 최초 1회만 기록 (SPA 라우팅 중에는 referrer가 그대로라 중복돼요)
      const aiSource = detectAiSource();
      if (aiSource) {
        push({
          ...meta,
          event: "ai_referral",
          ai_source: aiSource,
          page_path: pagePath,
          page_referrer: document.referrer,
        });
      }
    } else {
      pvTimer = window.setTimeout(() => {
        push({
          ...meta,
          event: "spa_page_view",
          page_path: pagePath,
          page_location: window.location.href,
          page_title: document.title,
          page_referrer: document.referrer,
        });
      }, 120); // Next가 <title>을 갱신할 여유를 줌
    }

    // ---------- 페이지 단위 상태 ----------
    const firedScroll = new Set<number>();
    const firedTime = new Set<number>();
    let maxPercent = 0;
    let activeMs = 0; // 탭이 보이는 동안만 누적
    let sentSec = 0; // page_engagement 로 이미 보낸 누적 초
    let lastStamp =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    let visible =
      typeof document === "undefined" || document.visibilityState === "visible";

    const now = () =>
      typeof performance !== "undefined" ? performance.now() : Date.now();

    const settle = () => {
      const t = now();
      if (visible) activeMs += t - lastStamp;
      lastStamp = t;
      return Math.round(activeMs / 1000);
    };

    const depth = () => {
      const doc = document.documentElement;
      const total = Math.max(
        doc.scrollHeight,
        document.body ? document.body.scrollHeight : 0,
      );
      const view = window.innerHeight;
      if (total <= view + 4) return 100; // 한 화면에 다 들어오는 페이지
      const p = ((window.scrollY + view) / total) * 100;
      return Math.max(0, Math.min(100, Math.round(p)));
    };

    const checkScroll = () => {
      const p = depth();
      if (p > maxPercent) maxPercent = p;
      for (const m of SCROLL_MARKS) {
        if (maxPercent >= m && !firedScroll.has(m)) {
          firedScroll.add(m);
          push({
            ...meta,
            event: "scroll_depth",
            percent_scrolled: m,
            page_path: pagePath,
            engagement_seconds: settle(),
          });
        }
      }
    };

    const checkTime = () => {
      const s = settle();
      for (const m of TIME_MARKS) {
        if (s >= m && !firedTime.has(m)) {
          firedTime.add(m);
          push({
            ...meta,
            event: "time_on_page",
            seconds: m,
            time_milestone: m + "s",
            page_path: pagePath,
            percent_scrolled: maxPercent,
          });
        }
      }
    };

    // 직전 전송 이후 늘어난 초만 델타로 보냄 (합계 = 총 체류시간)
    const flush = (reason: string) => {
      const s = settle();
      const delta = s - sentSec;
      if (delta <= 0) return;
      sentSec = s;
      push({
        ...meta,
        event: "page_engagement",
        engagement_seconds: delta,
        total_seconds: s,
        percent_scrolled: maxPercent,
        page_path: pagePath,
        exit_reason: reason,
      });
    };

    const onScroll = () => checkScroll();
    const onVisibility = () => {
      settle();
      const nowVisible = document.visibilityState === "visible";
      if (!nowVisible) {
        visible = false;
        flush("hidden");
      } else {
        visible = true;
        lastStamp = now();
      }
    };
    const onPageHide = () => {
      settle();
      flush("pagehide");
      visible = false;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    const timer = window.setInterval(checkTime, 5000);
    // 이미지/폰트 로딩 후 문서 높이가 확정되면 한 번 측정
    const settleTimer = window.setTimeout(() => {
      // 글 주제 표식이 늦게 붙은 경우를 위해 한 번 더 읽어요.
      if (!meta.content_group) meta = contentMeta(pathname);
      checkScroll();
    }, 1200);

    return () => {
      // 라우팅으로 페이지를 떠날 때 남은 체류시간을 마저 보냄
      settle();
      checkTime();
      flush("route_change");
      window.clearTimeout(pvTimer);
      window.clearTimeout(settleTimer);
      window.clearInterval(timer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [pagePath, pathname]);

  return null;
}

export default function Analytics() {
  return (
    <Suspense fallback={null}>
      <Tracker />
    </Suspense>
  );
}
