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
import { test } from 'node:test'

import { isProxyPoolURL } from '../proxy-pool-form'
import { maskProxyURL } from '../utils'

test('maskProxyURL hides credentials so the table never renders a proxy password', () => {
  assert.equal(
    maskProxyURL('socks5://alice:s3cret@10.0.0.1:1080'),
    'socks5://***:***@10.0.0.1:1080'
  )
  assert.equal(
    maskProxyURL('http://token@proxy.internal:8080'),
    'http://***@proxy.internal:8080'
  )
})

test('maskProxyURL leaves credential-free addresses fully visible', () => {
  assert.equal(maskProxyURL('http://10.0.0.1:8080'), 'http://10.0.0.1:8080')
  assert.equal(
    maskProxyURL('socks5://proxy.internal:1080'),
    'socks5://proxy.internal:1080'
  )
})

test('maskProxyURL returns unparseable input unchanged so operators can still fix it', () => {
  // A malformed value must stay legible rather than collapse to an empty cell.
  assert.equal(maskProxyURL('not a url@@@'), 'not a url@@@')
  assert.equal(maskProxyURL(''), '')
  assert.equal(maskProxyURL('   '), '')
})

test('isProxyPoolURL accepts the four schemes the backend proxy parser allows', () => {
  // Mirrors common.ParseProxyURLStrict; a mismatch here would let the form
  // submit an address the backend then rejects.
  assert.equal(isProxyPoolURL('http://10.0.0.1:8080'), true)
  assert.equal(isProxyPoolURL('https://10.0.0.1:8443'), true)
  assert.equal(isProxyPoolURL('socks5://10.0.0.1:1080'), true)
  assert.equal(isProxyPoolURL('socks5h://10.0.0.1:1080'), true)
  assert.equal(isProxyPoolURL('socks5://10.0.0.1'), true)
})

test('isProxyPoolURL rejects unsupported schemes, missing hosts, and empty input', () => {
  assert.equal(isProxyPoolURL('ftp://10.0.0.1:21'), false)
  assert.equal(isProxyPoolURL('10.0.0.1:1080'), false)
  assert.equal(isProxyPoolURL('http://'), false)
  // Unlike the channel field, a pool entry has no reason to exist without an
  // address, so empty is invalid rather than "unset".
  assert.equal(isProxyPoolURL(''), false)
  assert.equal(isProxyPoolURL(undefined), false)
})

test('isProxyPoolURL rejects a path, query, or fragment but allows a bare trailing slash', () => {
  // The backend strips these at runtime and refuses them on save, so the form
  // must not let them through.
  assert.equal(isProxyPoolURL('http://10.0.0.1:8080/path'), false)
  assert.equal(isProxyPoolURL('http://10.0.0.1:8080?a=1'), false)
  assert.equal(isProxyPoolURL('http://10.0.0.1:8080#frag'), false)
  assert.equal(isProxyPoolURL('http://10.0.0.1:8080/'), true)
})
