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
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ProxyPoolEntry } from '@/features/proxy-pool/types'

import type { Channel } from '../../types'
import { resolveChannelProxyDisplay } from '../channel-proxy-display'
import type { TagRow } from '../channel-utils'

function pooledProxy(overrides: Partial<ProxyPoolEntry> = {}): ProxyPoolEntry {
  return {
    id: 7,
    name: 'hk-egress',
    url: 'socks5://alice:s3cret@10.0.0.1:1080',
    status: 1,
    created_time: 0,
    updated_time: 0,
    channel_count: 1,
    ...overrides,
  }
}

function proxyPool(...entries: ProxyPoolEntry[]) {
  return new Map(entries.map((entry) => [entry.id, entry]))
}

describe('channel proxy column display', () => {
  test('shows the pool entry name and a credential-free address when the channel references the pool', () => {
    const proxy = pooledProxy()
    const channel = { id: 1, proxy_id: proxy.id } as Channel

    const display = resolveChannelProxyDisplay(channel, proxyPool(proxy))

    assert.deepEqual(display, {
      kind: 'pooled',
      name: 'hk-egress',
      maskedURL: 'socks5://***:***@10.0.0.1:1080',
    })
  })

  test('prefers the pool reference over a literal address left behind in setting', () => {
    // Both are populated only in a half-migrated row; the backend resolves the
    // reference, so the column must agree with what actually egresses.
    const proxy = pooledProxy()
    const channel = {
      id: 2,
      proxy_id: proxy.id,
      setting: JSON.stringify({ proxy: 'http://stale.internal:8080' }),
    } as Channel

    const display = resolveChannelProxyDisplay(channel, proxyPool(proxy))

    assert.equal(display.kind, 'pooled')
  })

  test('keeps the referenced id visible when the proxy is missing from the loaded pool', () => {
    const channel = { id: 3, proxy_id: 42 } as Channel

    const display = resolveChannelProxyDisplay(channel, proxyPool())

    assert.deepEqual(display, { kind: 'unresolved', proxyId: 42 })
  })

  test('marks a channel still holding a literal address as not pooled', () => {
    const channel = {
      id: 4,
      proxy_id: 0,
      setting: JSON.stringify({ proxy: 'http://token@proxy.internal:8080' }),
    } as Channel

    const display = resolveChannelProxyDisplay(channel, proxyPool())

    assert.deepEqual(display, {
      kind: 'literal',
      maskedURL: 'http://***@proxy.internal:8080',
    })
  })

  test('reports no proxy when the channel has neither a reference nor a literal', () => {
    const channel = { id: 5, proxy_id: 0, setting: '{}' } as Channel

    assert.deepEqual(resolveChannelProxyDisplay(channel, proxyPool()), {
      kind: 'none',
    })
  })

  test('treats a whitespace-only literal address as no proxy', () => {
    const channel = {
      id: 6,
      proxy_id: 0,
      setting: JSON.stringify({ proxy: '   ' }),
    } as Channel

    assert.deepEqual(resolveChannelProxyDisplay(channel, proxyPool()), {
      kind: 'none',
    })
  })

  test('reports no proxy for a tag aggregate row so it never implies a shared egress', () => {
    // A tag row is built by spreading its first child, so it carries that
    // channel's proxy fields even though its siblings may differ.
    const proxy = pooledProxy()
    const tagRow = {
      id: 'hk' as unknown as number,
      tag: 'hk',
      proxy_id: proxy.id,
      children: [{ id: 7, proxy_id: proxy.id } as Channel],
    } as TagRow

    const display = resolveChannelProxyDisplay(tagRow, proxyPool(proxy))

    assert.deepEqual(display, { kind: 'none' })
  })

  test('falls back to no proxy when setting holds malformed JSON', () => {
    const channel = { id: 8, proxy_id: 0, setting: '{not json' } as Channel

    assert.deepEqual(resolveChannelProxyDisplay(channel, proxyPool()), {
      kind: 'none',
    })
  })
})
