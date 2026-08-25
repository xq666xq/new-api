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
import { maskProxyURL } from '@/features/proxy-pool/lib/utils'
import type { ProxyPoolEntry } from '@/features/proxy-pool/types'

import type { Channel } from '../types'
import {
  isTagAggregateRow,
  parseChannelSettings,
  type TagRow,
} from './channel-utils'

/**
 * How a channel's outbound proxy should be presented in the channels list.
 *
 * A channel can reach the same egress two ways — a `proxy_id` reference into
 * the pool, or a literal address still sitting in `setting.proxy`. Telling them
 * apart is the whole point of the column: an operator migrating onto the pool
 * needs to spot which channels still hold a literal.
 */
export type ChannelProxyDisplay =
  /** No proxy at all, or a row where the question does not apply. */
  | { kind: 'none' }
  /** Bound to a pool entry that is present in the loaded pool. */
  | { kind: 'pooled'; name: string; maskedURL: string }
  /** Bound to a pool entry the client cannot resolve (deleted, or off-page). */
  | { kind: 'unresolved'; proxyId: number }
  /** Using a literal address that was never moved into the pool. */
  | { kind: 'literal'; maskedURL: string }

export function resolveChannelProxyDisplay(
  row: Channel | TagRow,
  proxyById: Map<number, ProxyPoolEntry>
): ChannelProxyDisplay {
  // A tag aggregate row is built by spreading its first child, so its proxy
  // fields describe that one channel. Rendering them would falsely imply the
  // whole tag shares an egress.
  if (isTagAggregateRow(row)) {
    return { kind: 'none' }
  }

  const proxyId = row.proxy_id || 0
  if (proxyId > 0) {
    const proxy = proxyById.get(proxyId)
    // The pool list is capped at one page and an entry can be deleted while the
    // channel list is open. Surface the id rather than an empty cell.
    if (!proxy) {
      return { kind: 'unresolved', proxyId }
    }
    return {
      kind: 'pooled',
      name: proxy.name,
      maskedURL: maskProxyURL(proxy.url),
    }
  }

  const literalProxy = parseChannelSettings(row.setting).proxy?.trim()
  if (!literalProxy) {
    return { kind: 'none' }
  }

  return { kind: 'literal', maskedURL: maskProxyURL(literalProxy) }
}
