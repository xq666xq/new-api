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
import React, { useState } from 'react'

import useDialogState from '@/hooks/use-dialog'

import type { ProxyPoolDialogType, ProxyPoolEntry } from '../types'

type ProxyPoolContextType = {
  open: ProxyPoolDialogType | null
  setOpen: (str: ProxyPoolDialogType | null) => void
  currentRow: ProxyPoolEntry | null
  setCurrentRow: React.Dispatch<React.SetStateAction<ProxyPoolEntry | null>>
  refreshTrigger: number
  triggerRefresh: () => void
}

const ProxyPoolContext = React.createContext<ProxyPoolContextType | null>(null)

export function ProxyPoolProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useDialogState<ProxyPoolDialogType>(null)
  const [currentRow, setCurrentRow] = useState<ProxyPoolEntry | null>(null)
  const [refreshTrigger, setRefreshTrigger] = useState(0)

  const triggerRefresh = () => setRefreshTrigger((prev) => prev + 1)

  return (
    <ProxyPoolContext
      value={{
        open,
        setOpen,
        currentRow,
        setCurrentRow,
        refreshTrigger,
        triggerRefresh,
      }}
    >
      {children}
    </ProxyPoolContext>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useProxyPool = () => {
  const proxyPoolContext = React.useContext(ProxyPoolContext)

  if (!proxyPoolContext) {
    throw new Error('useProxyPool has to be used within <ProxyPoolProvider>')
  }

  return proxyPoolContext
}
