export type RouteParams = Record<string, string>;
export type RouteHandler = (params: RouteParams) => void | Promise<void>;

interface RouteEntry {
  pattern: RegExp;
  paramNames: string[];
  handler: RouteHandler;
}

export class Router {
  private routes: RouteEntry[] = [];
  private notFoundHandler: RouteHandler = () => {};
  private beforeNavigate: ((destination: string) => boolean) | null = null;

  add(path: string, handler: RouteHandler): this {
    const paramNames: string[] = [];
    const regexSource = path
      .replace(/\/+$/, '')
      .replace(/:([A-Za-z0-9_]+)/g, (_match, name: string) => {
        paramNames.push(name);
        return '([^/]+)';
      });

    const pattern = new RegExp(`^${regexSource || ''}/?$`);
    this.routes.push({ pattern, paramNames, handler });
    return this;
  }

  onNotFound(handler: RouteHandler): this {
    this.notFoundHandler = handler;
    return this;
  }

  setBeforeNavigate(handler: (destination: string) => boolean): this {
    this.beforeNavigate = handler;
    return this;
  }

  navigate(path: string): void {
    if (this.beforeNavigate && !this.beforeNavigate(path)) return;
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    void this.resolve(path);
  }

  start(): void {
    window.addEventListener('popstate', () => {
      if (this.beforeNavigate && !this.beforeNavigate(window.location.pathname)) {
        window.history.forward();
        return;
      }
      void this.resolve(window.location.pathname);
    });

    document.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest('a[data-link]') as HTMLAnchorElement | null;
      if (!anchor) return;

      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('http')) return;

      event.preventDefault();
      this.navigate(href);
    });

    void this.resolve(window.location.pathname);
  }

  private async resolve(pathname: string): Promise<void> {
    const normalized = pathname.replace(/\/+$/, '') || '/';
    for (const route of this.routes) {
      const match = normalized.match(route.pattern);
      if (!match) continue;

      const params: RouteParams = {};
      route.paramNames.forEach((name, idx) => {
        params[name] = decodeURIComponent(match[idx + 1]);
      });

      await route.handler(params);
      return;
    }

    await this.notFoundHandler({});
  }
}
