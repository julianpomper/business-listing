/**
 * Custom SvelteKit server adapter for @bull-board/api.
 *
 * Implements IServerAdapter so bull-board can register its routes and static
 * assets.  The `handleRequest` method is called from the SvelteKit catch-all
 * route at /admin/queue/[[path]].
 *
 * Static assets are streamed from node_modules/@bull-board/ui/dist/static/.
 * The HTML entry point is rendered by substituting EJS-style variables.
 */

import type { IServerAdapter, AppControllerRoute, AppViewRoute, UIConfig, BullBoardQueues, ControllerHandlerReturnType } from '@bull-board/api/typings/app';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';

const UI_DIST = new URL('../../../../node_modules/@bull-board/ui/dist', import.meta.url).pathname;

const MIME: Record<string, string> = {
	'.js': 'application/javascript',
	'.css': 'text/css',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.json': 'application/json',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2'
};

/** Convert a route pattern like `/api/queues/:queueName/:jobId` into a RegExp + param names. */
function compileRoute(pattern: string): { re: RegExp; params: string[] } {
	const params: string[] = [];
	const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const regStr = escaped.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, name) => {
		params.push(name);
		return '([^/]+)';
	});
	return { re: new RegExp(`^${regStr}$`), params };
}

function matchRoutes(
	routes: AppControllerRoute[],
	pathname: string,
	method: string
): { handler: AppControllerRoute['handler']; params: Record<string, string> } | null {
	for (const route of routes) {
		const methods = Array.isArray(route.method) ? route.method : [route.method];
		if (!methods.some((m) => m.toLowerCase() === method.toLowerCase())) continue;

		const patterns = Array.isArray(route.route) ? route.route : [route.route];
		for (const pattern of patterns) {
			const { re, params: paramNames } = compileRoute(pattern);
			const match = pathname.match(re);
			if (match) {
				const params: Record<string, string> = {};
				paramNames.forEach((name, i) => {
					params[name] = match[i + 1];
				});
				return { handler: route.handler, params };
			}
		}
	}
	return null;
}

function renderTemplate(template: string, vars: Record<string, string>): string {
	// Replace <%- key %> (unescaped) and <%= key %> (escaped)
	return template
		.replace(/<%=\s*(\w+)\s*%>/g, (_, k) => {
			const v = vars[k] ?? '';
			return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
		})
		.replace(/<%-\s*(\w+)\s*%>/g, (_, k) => vars[k] ?? '');
}

export class SvelteKitBullBoardAdapter implements IServerAdapter {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	private queues: BullBoardQueues = new Map<string, any>();
	private uiConfig: UIConfig = {};
	private apiRoutes: AppControllerRoute[] = [];
	private entryRoute: AppViewRoute | null = null;
	private staticPaths = new Map<string, string>(); // route prefix → fs path
	private viewsPath = '';
	private errorHandler: ((err: Error) => ControllerHandlerReturnType) | null = null;
	/** The base path this adapter is mounted at (e.g. /admin/queue) */
	readonly basePath: string;

	constructor({ basePath }: { basePath: string }) {
		this.basePath = basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
	}

	setQueues(queues: BullBoardQueues): this {
		this.queues = queues;
		return this;
	}

	setViewsPath(viewPath: string): this {
		this.viewsPath = viewPath;
		return this;
	}

	setStaticPath(staticsRoute: string, staticsPath: string): this {
		this.staticPaths.set(staticsRoute, staticsPath);
		return this;
	}

	setEntryRoute(route: AppViewRoute): this {
		this.entryRoute = route;
		return this;
	}

	setErrorHandler(handler: (error: Error) => ControllerHandlerReturnType): this {
		this.errorHandler = handler;
		return this;
	}

	setApiRoutes(routes: AppControllerRoute[]): this {
		this.apiRoutes = routes;
		return this;
	}

	setUIConfig(config: UIConfig): this {
		this.uiConfig = config;
		return this;
	}

	/**
	 * Handle a SvelteKit request for a path within this adapter's base.
	 * `subPath` is the portion after `basePath`, e.g. `/api/queues` or `/static/js/main.js`.
	 */
	async handleRequest(request: Request, subPath: string): Promise<Response> {
		// Normalize: ensure leading slash
		const path = subPath.startsWith('/') ? subPath : `/${subPath}`;

		// ── Static asset serving ──────────────────────────────────────────────
		for (const [routePrefix, fsDir] of this.staticPaths) {
			const prefix = routePrefix.endsWith('/') ? routePrefix : `${routePrefix}/`;
			if (path.startsWith(prefix) || path.startsWith(routePrefix)) {
				const relativePath = path.slice(routePrefix.length).replace(/^\//, '');
				// Security: prevent path traversal by checking resolved path is inside fsDir
				const filePath = join(fsDir, relativePath);
				const resolvedFile = resolve(filePath);
				const resolvedDir = resolve(fsDir);
				if (!resolvedFile.startsWith(resolvedDir + '/') && resolvedFile !== resolvedDir) {
					return new Response('Forbidden', { status: 403 });
				}
				if (!existsSync(resolvedFile)) {
					return new Response('Not found', { status: 404 });
				}
				const ext = '.' + resolvedFile.split('.').pop();
				const mime = MIME[ext] ?? 'application/octet-stream';
				const contents = await readFile(resolvedFile);
				return new Response(contents, {
					headers: {
						'Content-Type': mime,
						'Cache-Control': 'public, max-age=31536000, immutable'
					}
				});
			}
		}

		// ── API routes ────────────────────────────────────────────────────────
		const apiMatch = matchRoutes(this.apiRoutes, path, request.method);
		if (apiMatch) {
			try {
				const url = new URL(request.url);
				const query: Record<string, string> = {};
				url.searchParams.forEach((v, k) => { query[k] = v; });

				let body: Record<string, unknown> = {};
				try {
					const ct = request.headers.get('content-type') ?? '';
					if (ct.includes('application/json')) {
						body = await request.json();
					}
				} catch { /* ignore */ }

				const headers: Record<string, string | undefined> = {};
				request.headers.forEach((v, k) => { headers[k] = v; });

				const result = await apiMatch.handler({
					queues: this.queues,
					uiConfig: this.uiConfig,
					query,
					params: apiMatch.params,
					body: body as Record<string, any>,
					headers
				});

				const status = result.status ?? 200;
				const responseBody =
					typeof result.body === 'string'
						? result.body
						: JSON.stringify(result.body);
				const contentType =
					typeof result.body === 'string' ? 'text/html' : 'application/json';

				return new Response(responseBody, {
					status,
					headers: { 'Content-Type': contentType }
				});
			} catch (err) {
				if (this.errorHandler && err instanceof Error) {
					const errResult = this.errorHandler(err);
					return new Response(JSON.stringify(errResult.body), {
						status: errResult.status ?? 500,
						headers: { 'Content-Type': 'application/json' }
					});
				}
				return new Response(JSON.stringify({ error: String(err) }), {
					status: 500,
					headers: { 'Content-Type': 'application/json' }
				});
			}
		}

		// ── Entry point (HTML shell for SPA) ──────────────────────────────────
		if (this.entryRoute) {
			const patterns = Array.isArray(this.entryRoute.route)
				? this.entryRoute.route
				: [this.entryRoute.route];
			const isEntry = patterns.some((p) => {
				const { re } = compileRoute(p);
				return re.test(path) || path === '/' || path === '';
			});

			if (isEntry || path === '/' || path === '') {
				const viewResult = this.entryRoute.handler({
					basePath: `${this.basePath}/`,
					uiConfig: this.uiConfig
				});
				// Render EJS template
				const templatePath = join(this.viewsPath, viewResult.name);
				if (!existsSync(templatePath)) {
					return new Response('Board template not found', { status: 500 });
				}
				const template = await readFile(templatePath, 'utf-8');
				const params: Record<string, string> = {};
				for (const [k, v] of Object.entries(viewResult.params)) {
					params[k] = typeof v === 'string' ? v : JSON.stringify(v);
				}
				const html = renderTemplate(template, params);
				return new Response(html, {
					headers: { 'Content-Type': 'text/html; charset=utf-8' }
				});
			}
		}

		return new Response('Not found', { status: 404 });
	}
}

// ─── Singleton board setup ────────────────────────────────────────────────────

import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { getSyncQueue, getDuplicateScanQueue } from './queues.js';

let _adapter: SvelteKitBullBoardAdapter | null = null;

export function getBullBoardAdapter(): SvelteKitBullBoardAdapter {
	if (!_adapter) {
		_adapter = new SvelteKitBullBoardAdapter({ basePath: '/admin/queue' });

		createBullBoard({
			queues: [
				new BullMQAdapter(getSyncQueue()),
				new BullMQAdapter(getDuplicateScanQueue())
			],
			serverAdapter: _adapter,
			options: {
				uiConfig: { boardTitle: 'ListFlow Queue' }
			}
		});
	}
	return _adapter;
}
