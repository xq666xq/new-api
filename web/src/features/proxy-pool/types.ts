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
import { z } from 'zod'

// ============================================================================
// Proxy Pool Schema & Types
// ============================================================================

export const proxyPoolSchema = z.object({
  id: z.number(),
  name: z.string(),
  url: z.string(),
  status: z.number(), // 1: enabled, 2: disabled — display only, never affects routing
  tag: z.string().optional(),
  remark: z.string().optional(),
  created_time: z.number(),
  updated_time: z.number(),
  channel_count: z.number(),
})

export type ProxyPoolEntry = z.infer<typeof proxyPoolSchema>

/** Channel referencing a proxy, as returned by the usage endpoint. */
export interface ProxyPoolChannel {
  id: number
  name: string
  type: number
  status: number
}

// ============================================================================
// API Request/Response Types
// ============================================================================

export interface ApiResponse<T = unknown> {
  success: boolean
  message?: string
  data?: T
}

export interface GetProxyPoolsParams {
  p?: number
  page_size?: number
  keyword?: string
}

export interface GetProxyPoolsResponse {
  success: boolean
  message?: string
  data?: {
    items: ProxyPoolEntry[]
    total: number
    page: number
    page_size: number
  }
}

/**
 * Delete rejects while channels still reference the proxy; channel_count tells
 * the UI how many so it can point the admin at them instead of just failing.
 */
export interface DeleteProxyPoolResponse extends ApiResponse {
  channel_count?: number
}

export interface ProxyPoolFormData {
  id?: number
  name: string
  url: string
  status: number
  tag?: string
  remark?: string
}

// ============================================================================
// Dialog Types
// ============================================================================

export type ProxyPoolDialogType = 'create' | 'update' | 'delete' | 'channels'
