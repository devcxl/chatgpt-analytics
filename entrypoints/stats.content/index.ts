import { createApp } from 'vue';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import App from './App.vue';
import { findAnalyticsAnchor, isAnalyticsUrl } from './mount-target';

export default defineContentScript({
  // 必须匹配所有 ChatGPT 页面：SPA 站内跳转不会重新注入内容脚本。
  // 页面过滤由 main() 中的 isAnalyticsUrl() 在运行时完成。
  matches: ['https://chatgpt.com/*'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: 'chatgpt-analytics',
      position: 'inline',
      anchor: () => findAnalyticsAnchor(),
      append: 'last',
      isolateEvents: true,
      onMount: (uiContainer, _shadow, shadowHost) => {
        shadowHost.style.display = 'block';
        shadowHost.style.width = '100%';

        const mount = document.createElement('div');
        mount.id = 'chatgpt-analytics-mount';
        uiContainer.append(mount);

        // 官方页面异步重新渲染时，保证增强卡片始终插入在容器末尾
        const container = shadowHost.parentElement;
        const observer = new MutationObserver(() => {
          if (container?.isConnected && container.lastElementChild !== shadowHost) {
            container.append(shadowHost);
          }
        });
        if (container) observer.observe(container, { childList: true });

        const app = createApp(App);
        app.mount(mount);
        return { app, mount, observer, container };
      },
      onRemove: (mounted) => {
        mounted?.observer.disconnect();
        mounted?.app.unmount();
        mounted?.mount.remove();
      },
    });

    let observingPage = false;
    let pendingAnalyticsHref: string | null = null;
    let pendingTimer: number | undefined;
    let syncTimer: number | undefined;

    function isContainerUsable(container: Element | null | undefined): boolean {
      if (!container?.isConnected) return false;
      const rect = container.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    // 只在候选统计页启用全页渲染监听，避免聊天页流式输出时的无效回调。
    const pageObserver = new MutationObserver(() => syncPanel());
    function setPageObserver(active: boolean) {
      if (active === observingPage) return;
      observingPage = active;
      if (active) {
        pageObserver.observe(document.documentElement, { childList: true, subtree: true });
      } else {
        pageObserver.disconnect();
      }
    }

    function clearPendingNavigation() {
      pendingAnalyticsHref = null;
      if (pendingTimer !== undefined) {
        clearTimeout(pendingTimer);
        pendingTimer = undefined;
      }
    }

    function teardownPanel() {
      clearPendingNavigation();
      setPageObserver(false);
      if (ui.mounted) ui.remove();
    }

    function syncPanel() {
      const url = new URL(window.location.href);
      if (!isAnalyticsUrl(url)) {
        // 进入统计页的导航尚未提交时继续等待，不要提前关闭页面监听。
        if (pendingAnalyticsHref !== null) {
          setPageObserver(true);
          return;
        }
        teardownPanel();
        return;
      }

      clearPendingNavigation();

      if (ui.mounted) {
        if (isContainerUsable(ui.mounted.container)) return;
        ui.remove();
      }

      setPageObserver(true);
      if (!findAnalyticsAnchor()) return;
      ui.mount();
    }

    function scheduleSync() {
      if (syncTimer !== undefined) return;
      syncTimer = window.setTimeout(() => {
        syncTimer = undefined;
        syncPanel();
      }, 0);
    }

    /**
     * `wxt:locationchange` 在 URL 提交前触发，此时 location 仍是旧地址。
     * 等待目标 URL 真正提交后再同步，避免把面板挂到上一个页面的 DOM 上。
     */
    function waitForUrlCommit(expectedHref: string) {
      clearPendingNavigation();
      pendingAnalyticsHref = expectedHref;
      setPageObserver(true);
      const startedAt = Date.now();
      const check = () => {
        if (pendingAnalyticsHref !== expectedHref) return;
        if (window.location.href === expectedHref || Date.now() - startedAt > 2000) {
          clearPendingNavigation();
          syncPanel();
          return;
        }
        pendingTimer = window.setTimeout(check, 16);
      };
      pendingTimer = window.setTimeout(check, 0);
    }

    ctx.addEventListener(window, 'wxt:locationchange', (event) => {
      if (!isAnalyticsUrl(event.newUrl)) {
        teardownPanel();
        return;
      }
      if (window.location.href === event.newUrl.href) {
        setPageObserver(true);
        scheduleSync();
      } else {
        waitForUrlCommit(event.newUrl.href);
      }
    });

    ctx.onInvalidated(() => {
      clearPendingNavigation();
      if (syncTimer !== undefined) clearTimeout(syncTimer);
      setPageObserver(false);
    });

    syncPanel();
  },
});
