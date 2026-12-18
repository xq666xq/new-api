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

import { requireServerSuccess } from '@/lib/server-error-message'

import { getAllModels, getPrefillGroups } from '../api'

// Load the catalog and derive related lists once for the entire editor.
export function useChannelModelPresets(enabled: boolean) {
  const catalog = useQuery({
    queryKey: ['channel_models'],
    queryFn: async () => requireServerSuccess(await getAllModels()),
    enabled,
  })
  const groups = useQuery({
    queryKey: ['prefill_groups', 'model'],
    queryFn: async () => requireServerSuccess(await getPrefillGroups('model')),
    enabled,
  })
  return useMemo(() => {
    const models = [
      ...new Set(catalog.data?.data?.map((model) => model.id).filter(Boolean)),
    ]
    return {
      models,
      openAIModels: models.filter(
        (model) => model.startsWith('gpt-') || model.startsWith('text-')
      ),
      groups: groups.data?.data ?? [],
    }
  }, [catalog.data, groups.data])
}
