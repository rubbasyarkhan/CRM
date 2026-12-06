import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp } from './index.ts'

let cachedApp: ReturnType<typeof createApp>['app'] | null = null

export function normalizeVercelApiUrl(rawUrl: string | undefined): string {
  if (!rawUrl || rawUrl === '/') {
    return '/api/health'
  }
  const parsed = new URL(rawUrl, 'http://localhost')
  const rewrittenPath = parsed.searchParams.get('__path')

  if (
    rewrittenPath !== null &&
    (parsed.pathname === '/api' || parsed.pathname === '/api/' || parsed.pathname === '/api/index')
  ) {
    parsed.searchParams.delete('__path')
    const cleanSubpath = rewrittenPath.replace(/^\/+/, '')
    const search = parsed.searchParams.toString()
    return `/api/${cleanSubpath}${search ? `?${search}` : ''}`
  }

  parsed.searchParams.delete('__path')
  const search = parsed.searchParams.toString()
  const pathname = parsed.pathname.startsWith('/api')
    ? parsed.pathname
    : `/api${parsed.pathname.startsWith('/') ? '' : '/'}${parsed.pathname}`

  return `${pathname}${search ? `?${search}` : ''}`
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (!cachedApp) {
    cachedApp = createApp().app
  }
  req.url = normalizeVercelApiUrl(req.url)
  return cachedApp(req, res)
}
