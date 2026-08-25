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
import { api } from '@/lib/api'

import type {
  ApiResponse,
  DeleteProxyPoolResponse,
  GetProxyPoolsParams,
  GetProxyPoolsResponse,
  ProxyPoolChannel,
  ProxyPoolEntry,
  ProxyPoolFormData,
} from './types'

// ============================================================================
// Proxy Pool Management
// ============================================================================

// Get paginated proxy list, optionally filtered by keyword
export async function getProxyPools(
  params: GetProxyPoolsParams = {}
): Promise<GetProxyPoolsResponse> {
  const { p = 1, page_size = 20, keyword = '' } = params
  const queryParams = new URLSearchParams()
  queryParams.set('p', String(p))
  queryParams.set('page_size', String(page_size))
  if (keyword) queryParams.set('keyword', keyword)
  const res = await api.get(`/api/proxy_pool/?${queryParams.toString()}`)
  return res.data
}

// Get a single proxy by ID
export async function getProxyPool(
  id: number
): Promise<ApiResponse<ProxyPoolEntry>> {
  const res = await api.get(`/api/proxy_pool/${id}`)
  return res.data
}

// Get the channels referencing a proxy
export async function getProxyPoolChannels(
  id: number
): Promise<ApiResponse<ProxyPoolChannel[]>> {
  const res = await api.get(`/api/proxy_pool/${id}/channels`)
  return res.data
}

// Create a proxy
export async function createProxyPool(
  data: ProxyPoolFormData
): Promise<ApiResponse<ProxyPoolEntry>> {
  const res = await api.post('/api/proxy_pool/', data)
  return res.data
}

// Update a proxy
export async function updateProxyPool(
  data: ProxyPoolFormData & { id: number }
): Promise<ApiResponse<ProxyPoolEntry>> {
  const res = await api.put('/api/proxy_pool/', data)
  return res.data
}

/**
 * Delete a proxy. Rejected with channel_count > 0 while channels still
 * reference it, so the caller handles the business error rather than letting
 * the interceptor toast it.
 */
export async function deleteProxyPool(
  id: number
): Promise<DeleteProxyPoolResponse> {
  const res = await api.delete(`/api/proxy_pool/${id}`, {
    skipBusinessError: true,
  })
  return res.data
}
