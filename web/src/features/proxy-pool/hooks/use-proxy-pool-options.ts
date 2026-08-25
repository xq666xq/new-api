/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { getProxyPools } from '../api'
import type { ProxyPoolEntry } from '../types'

/**
 * Proxies are an operator-managed address book, not user data — a deployment
 * has tens of them, not thousands. One page of 100 (the backend's cap) covers
 * every consumer without paging.
 */
const PROXY_POOL_OPTION_PAGE_SIZE = 100

/** Shared so the channel selector and the channels table hit one cache entry. */
const PROXY_POOL_OPTIONS_QUERY_KEY = ['proxy-pool-options'] as const

/**
 * Loads the proxy pool once per cache window for id-to-proxy lookups.
 *
 * Every consumer shares the query key, so a table rendering twenty rows still
 * issues a single request.
 */
export function useProxyPoolOptions() {
  const { data } = useQuery({
    queryKey: PROXY_POOL_OPTIONS_QUERY_KEY,
    queryFn: async () => {
      const result = await getProxyPools({
        p: 1,
        page_size: PROXY_POOL_OPTION_PAGE_SIZE,
      })
      if (!result.success) return []
      return result.data?.items || []
    },
    staleTime: 60_000,
  })

  const proxyById = useMemo(() => {
    const map = new Map<number, ProxyPoolEntry>()
    for (const proxy of data || []) {
      map.set(proxy.id, proxy)
    }
    return map
  }, [data])

  return { proxies: data || [], proxyById }
}
