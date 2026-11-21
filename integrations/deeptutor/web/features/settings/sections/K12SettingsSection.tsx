'use client'

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SettingsPageHeader } from '@/components/settings/shared'

type K12Entitlement = {
  source: 'user' | 'org' | 'none'
  quota: number | null
  used: number
  remaining: number | null
  periodEnd: string | null
}

type K12Status = {
  configured: boolean
  bound: boolean
  scope: 'c_end' | 'b_end' | 'unknown'
  orgType: string | null
  binding: { orgId?: string; userId?: string } | null
  entitlement: K12Entitlement | null
  cached: {
    syncedAt?: string
    snapshotVersion?: string
    counts?: Record<string, number>
    masteryRows?: number
  } | null
}

type SyncResult = {
  ok?: boolean
  notModified?: boolean
  counts?: Record<string, number>
  masteryRows?: number
  syncedAt?: string
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-3">
      <p className="text-xs text-[var(--muted-foreground)]">{label}</p>
      <p className="mt-1 text-sm font-medium">{value}</p>
    </div>
  )
}

export default function K12SettingsSection() {
  const { t, i18n } = useTranslation()
  const [status, setStatus] = useState<K12Status | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)

  const load = useCallback(async (signal?: AbortSignal): Promise<K12Status> => {
    const response = await fetch('/api/k12/status', {
      signal,
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(String(response.status))
    return (await response.json()) as K12Status
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal)
      .then(value => {
        if (!controller.signal.aborted) {
          setStatus(value)
          setError(null)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(t('Sync service unavailable'))
      })
    return () => controller.abort()
  }, [load, t])

  const refresh = async () => {
    setSyncing(true)
    setError(null)
    try {
      const response = await fetch('/api/k12/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (!response.ok) throw new Error(String(response.status))
      const result = (await response.json()) as SyncResult
      const next = await load()
      setStatus({
        ...next,
        cached: {
          ...(next.cached ?? {}),
          syncedAt: result.syncedAt ?? next.cached?.syncedAt,
          counts: result.counts ?? next.cached?.counts,
          masteryRows: result.masteryRows ?? next.cached?.masteryRows,
        },
      })
    } catch {
      setError(t('Sync failed'))
    } finally {
      setSyncing(false)
    }
  }

  const scopeLabel = (scope: K12Status['scope']) => {
    if (scope === 'c_end') return t('Personal (C-end)')
    if (scope === 'b_end') return t('Organization (B-end)')
    return t('Unknown')
  }

  const quotaLabel = (entitlement: K12Entitlement | null | undefined) => {
    if (!entitlement || entitlement.source === 'none') return t('No quota configured')
    if (entitlement.remaining === null) return t('Unlimited')
    return `${t('Remaining')} ${entitlement.remaining} / ${entitlement.quota ?? '∞'}`
  }

  const counts = status?.cached?.counts ?? {}

  return (
    <div>
      <SettingsPageHeader
        title={t('K12 learning space')}
        description={t('Curriculum, shared content and AI quota from the main app.')}
      />

      {error && (
        <div className="mb-5 rounded-xl border border-[var(--border)] bg-[var(--muted)]/40 px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {!status ? (
        <div className="min-h-40 animate-pulse rounded-xl bg-[var(--muted)]/30" aria-busy="true" />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <Card
              label={t('Connection')}
              value={status.bound ? t('Connected') : t('Not linked to the main app')}
            />
            <Card label={t('Space')} value={scopeLabel(status.scope)} />
            <Card label={t('AI quota')} value={quotaLabel(status.entitlement)} />
            <Card
              label={t('Last synced')}
              value={
                status.cached?.syncedAt
                  ? new Date(status.cached.syncedAt).toLocaleString(i18n.language)
                  : t('Not synced yet')
              }
            />
          </div>

          <section>
            <h2 className="mb-3 text-sm font-semibold">{t('Snapshot')}</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <Card
                label={t('Knowledge points')}
                value={String(counts.knowledgePoints ?? 0)}
              />
              <Card label={t('Questions')} value={String(counts.questions ?? 0)} />
              <Card
                label={t('Published content')}
                value={String(counts.publishedContent ?? 0)}
              />
            </div>
          </section>

          <button
            type="button"
            onClick={refresh}
            disabled={syncing || !status.configured || !status.bound}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--foreground)] px-4 py-2 text-sm font-medium text-[var(--background)] disabled:opacity-40"
          >
            <RefreshCw
              size={15}
              className={syncing ? 'animate-spin' : undefined}
              aria-hidden="true"
            />
            {syncing ? t('Syncing...') : t('Refresh sync')}
          </button>
        </div>
      )}
    </div>
  )
}
