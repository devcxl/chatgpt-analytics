const USAGE_ANALYTICS_TAB = 'analytics';

/**
 * 判断当前 URL 是否处于官方 Analytics 页面。
 * ChatGPT 是 SPA，路由切换不会重新注入内容脚本，因此必须在运行时按完整 URL 判定：
 * - 新版设置页只有 `?tab=analytics` 才是分析页，`?tab=overview` 是概览页；
 * - 旧版 Codex 分析路径保留兼容。
 */
export function isAnalyticsUrl(url: URL): boolean {
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/codex/cloud/settings/analytics') return true;
  if (pathname !== '/settings/usage') return false;
  return url.searchParams.get('tab') === USAGE_ANALYTICS_TAB;
}

function isVisibleElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement) || !element.isConnected) return false;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function visibleSectionCount(element: HTMLElement): number {
  let count = 0;
  for (const section of element.querySelectorAll(':scope > section')) {
    if (isVisibleElement(section)) count += 1;
  }
  return count;
}

/**
 * 查找官方分析页的可见内容容器，作为面板挂载锚点。
 * 不使用泛化 fallback 选择器，避免匹配到聊天主界面等通用布局容器；
 * 同时过滤隐藏 Tab 中预先渲染的容器。
 */
export function findAnalyticsAnchor(): HTMLElement | null {
  const limitHistory = document.getElementById('consumer-plan-limit-history');
  if (isVisibleElement(limitHistory)) {
    const parent = limitHistory.parentElement;
    if (
      isVisibleElement(parent)
      && visibleSectionCount(parent) > 0
      && parent.closest('nav, aside, header') === null
    ) {
      return parent;
    }
  }

  let preferred: HTMLElement | null = null;
  let preferredSections = 0;
  for (const candidate of document.querySelectorAll('div[class*="gap-[22px]"]')) {
    if (!isVisibleElement(candidate) || candidate.closest('nav, aside, header')) continue;
    const count = visibleSectionCount(candidate);
    if (count > preferredSections) {
      preferred = candidate;
      preferredSections = count;
    }
  }
  if (preferred) return preferred;

  // 官方类名变化时的结构兜底：选择包含最多可见 section 的可见父容器。
  const groups = new Map<HTMLElement, number>();
  for (const section of document.querySelectorAll('section')) {
    if (!isVisibleElement(section) || section.closest('nav, aside, header')) continue;
    const parent = section.parentElement;
    if (!isVisibleElement(parent)) continue;
    groups.set(parent, (groups.get(parent) ?? 0) + 1);
  }

  let fallback: HTMLElement | null = null;
  let fallbackSections = 0;
  for (const [parent, count] of groups) {
    if (count >= 2 && count > fallbackSections) {
      fallback = parent;
      fallbackSections = count;
    }
  }
  return fallback;
}
