import cors from 'cors'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDatabase } from './db.ts'
import { createGrowthRouter } from './growthRoutes.ts'
import { createImportRouter } from './importRoutes.ts'
import { createSecurityAndIntegrationsRouter } from './integrationsRoutes.ts'
import { createLeadGenRouter } from './leadGenRoutes.ts'
import { createApiRouter } from './routes.ts'
import {
  enforceAuthIfEnabled,
  resolveAuthMiddleware,
  securityHeadersMiddleware,
} from './security.ts'
import { initializeCleanWorkspace, seedDatabase } from './seed.ts'
import { createWebsiteIntakeRouter } from './websiteIntakeRoutes.ts'

export function createApp(dbPath?: string, options?: { seedDemo?: boolean }) {
  const db = createDatabase(dbPath)
  const shouldSeedDemo =
    options?.seedDemo !== undefined
      ? options.seedDemo
      : process.env.CRM_SEED_DEMO === 'true'
  if (shouldSeedDemo) {
    seedDatabase(db, false)
  } else {
    initializeCleanWorkspace(db, false)
  }

  const app = express()
  app.set('etag', false)
  app.use(securityHeadersMiddleware)
  app.use(cors({ origin: true, credentials: true }))
  app.use(express.json({ limit: '2mb' }))

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
    res.setHeader('Pragma', 'no-cache')
    next()
  })

  app.use('/api', resolveAuthMiddleware(db))
  app.use('/api', enforceAuthIfEnabled(db))
  app.use('/api', createSecurityAndIntegrationsRouter(db))
  app.use('/api', createLeadGenRouter(db))
  app.use('/api', createImportRouter(db))
  app.use('/api', createGrowthRouter(db))
  app.use('/api', createWebsiteIntakeRouter(db))
  app.use('/api', createApiRouter(db))

  // Serve built frontend bundle when running in production mode
  const distDir = path.resolve(process.cwd(), 'dist')
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir))
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'))
    })
  }

  return { app, db }
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectEntry) {
  const PORT = Number(process.env.PORT ?? 4000)
  const { app } = createApp(process.env.CRM_DB_PATH)
  app.listen(PORT, () => {
    console.log(`PulseCRM API server running at http://localhost:${PORT}`)
  })
}
